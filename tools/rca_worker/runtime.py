"""Run unprivileged offline sandboxes under a fixed resource and tool budget."""

import json
import os
import re
import subprocess
import threading
import time
import uuid

from .broker import dump, model
from .scope import setting


class Failure(Exception):
    pass


def parse(text):
    s = re.sub(r"<think>.*?</think>", "", text, flags=re.S).strip()
    try:
        obj = json.loads(s[s.index("{") : s.rindex("}") + 1])
        if isinstance(obj, dict):
            return obj
    except (ValueError, TypeError):
        pass
    raise Failure("Agent returned invalid JSON")


def run(files, prompt, evidence, notify, stopped, code=False):
    name = "qym-rca-" + uuid.uuid4().hex
    timeout = int(setting("RCA_TIMEOUT", "300"))
    cmd = [
        "docker",
        "run",
        "--pull",
        "never",
        "-i",
        "--rm",
        "--name",
        name,
        "--network",
        "none",
        "--cap-drop",
        "ALL",
        "--security-opt",
        "no-new-privileges",
        "--read-only",
        "--tmpfs",
        "/tmp:rw,nosuid,nodev,size=500m",
        "--memory",
        "1300m",
        "--memory-swap",
        "1300m",
        "--cpus",
        "1.5",
        "--pids-limit",
        "128",
        "--user",
        "10001:10001",
        os.getenv("RCA_AGENT_IMAGE", "qym-rca-agent:1.18.31"),
    ]
    # Another pod (a Job or a standing agent pod) instead of a local container.
    remote = os.getenv("RCA_TRANSPORT") in ("kubernetes", "pod")
    done = threading.Event()
    deadline = time.monotonic() + timeout

    def watchdog():
        while not done.wait(1):
            if stopped.is_set() or time.monotonic() >= deadline:
                if remote:
                    proc.kill()
                    return
                subprocess.run(
                    ["docker", "kill", name], capture_output=True, timeout=12
                )
                return

    def write(data):
        proc.stdin.write((dump(data) + "\n").encode())
        proc.stdin.flush()

    final = None
    calls = 0
    seen = {}
    repeated = {}
    if remote:
        from .cluster import session

        client = session(name, timeout, stopped)
    else:
        client = subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE)
    with client as proc:
        deadline = time.monotonic() + timeout
        threading.Thread(target=watchdog, daemon=True).start()
        try:
            write(
                dict(
                    files=files,
                    tools=evidence.tools,
                    code=code,
                    prompt=prompt,
                    context=int(setting("RCA_CONTEXT", "65536")),
                    output=int(setting("RCA_OUTPUT", "4096")),
                )
            )
            while True:
                line = proc.stdout.readline(16000000)
                if not line:
                    break
                if len(line) >= 16000000:
                    raise Failure("Request exceeded the context limit")
                ev = json.loads(line)
                if stopped.is_set():
                    raise Failure("Cancelled")
                if ev.get("rpc") == "model":
                    calls += 1
                    if calls > int(setting("RCA_TURNS", "22")):
                        raise Failure("Agent exhausted its model turn budget")
                    notify({"event": "model", "text": "Model call " + str(calls)})
                    try:
                        payload = ev["body"]
                        if (
                            max(repeated.values(), default=0) >= 3
                            or calls >= int(setting("RCA_TURNS", "22")) - 1
                            or (
                                setting("RCA_SHORT") == "1"
                                and "cases/0/draft.json" in files
                                and calls > 2
                            )
                        ):
                            payload.pop("tools", None)
                            payload.pop("tool_choice", None)
                            payload["messages"].append(
                                {
                                    "role": "user",
                                    "content": "Return your final JSON now based on the evidence provided. No more tools. Include every required field.",
                                }
                            )
                        answer = model(payload)
                        msg = answer["choices"][0]["message"]
                        if not msg.get("content") and not msg.get("tool_calls"):
                            raise Failure(
                                "Model response was empty. Check reasoning and output limits."
                            )
                    except ValueError as exc:
                        raise Failure("Model gateway " + str(exc)[:90]) from exc
                    write(answer)
                elif ev.get("rpc") == "tool":
                    sig = dump(ev["body"])
                    seen[sig] = seen.get(sig, 0) + 1
                    if seen[sig] > 3:
                        raise Failure("Repeated identical tool call")
                    try:
                        result = evidence.call(ev["body"])
                    except Exception as e:
                        result = {
                            "error": (
                                str(e)[:180]
                                if type(e) is ValueError
                                else "Probe failed: " + type(e).__name__
                            )
                        }
                    write(result)
                elif "event" in ev:
                    if ev["event"] in (
                        "read",
                        "glob",
                        "grep",
                        "qym_inspect",
                        "qym_probe",
                    ):
                        sig = (ev["event"], str(ev.get("args", ""))[:1200])
                        repeated[sig] = repeated.get(sig, 0) + 1
                    notify(ev)
                elif "error" in ev:
                    raise Failure("OpenCode: " + ev["error"][:250])
                elif "final" in ev:
                    final = ev
            if proc.wait(timeout=6) != 0 or not final:
                raise Failure(
                    "Agent stopped without a finding. Check time, memory and image availability."
                )
            notify({"event": "session", "text": final["session"]})
            return parse(final["final"])
        finally:
            done.set()
            if not remote and proc.poll() is None:
                proc.stdin.close()
                subprocess.run(
                    ["docker", "rm", "-f", name], capture_output=True, timeout=12
                )
                if proc.poll() is None:
                    proc.kill()
