"""The offline OpenCode container. Only the parent can reach private services."""

import collections
import hmac
import json
import os
import secrets
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.request import Request, urlopen


def stdio():
    # OpenCode launches this bridge as a local MCP server.
    for line in sys.stdin:
        msg = json.loads(line)
        if "id" not in msg:
            continue
        response = {"jsonrpc": "2.0", "id": msg["id"]}
        method = msg["method"]
        if method == "initialize":
            value = {
                "protocolVersion": msg["params"]["protocolVersion"],
                "serverInfo": {"name": "qym", "version": "1"},
                "capabilities": {"tools": {}},
            }
        elif method == "tools/list":
            value = {"tools": json.loads(Path("tools.json").read_text())}
        elif method == "tools/call":
            # Written by run() into this session's private directory.
            bridge = json.loads(Path("bridge.json").read_text())
            req = Request(
                "http://127.0.0.1:" + str(bridge["port"]) + "/evidence",
                data=json.dumps(msg["params"]).encode(),
                headers={"Authorization": "Bearer " + bridge["key"]},
            )
            with urlopen(req, timeout=100) as f:
                result = json.load(f)
            value = {
                "isError": "error" in result,
                "content": [
                    {"type": "text", "text": json.dumps(result, ensure_ascii=False)}
                ],
            }
        elif method == "ping":
            value = {}
        else:
            response["error"] = {"code": -32601, "message": "Method not found"}
            print(json.dumps(response), flush=True)
            continue
        print(json.dumps(dict(response, result=value)), flush=True)


lock = threading.Lock()
# Sessions of one pod share the loopback interface. Only the holder of this
# session's key may use its bridge.
KEY = secrets.token_hex(24)


def send(obj):
    print(json.dumps(obj, ensure_ascii=True, separators=(",", ":")), flush=True)


class Bridge(BaseHTTPRequestHandler):
    def log_message(self, *args):
        return

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        if not 0 < length <= 8_000_000 or self.path not in (
            "/v1/chat/completions",
            "/evidence",
        ):
            return self.send_error(400)
        if not hmac.compare_digest(
            self.headers.get("Authorization", "").encode(), ("Bearer " + KEY).encode()
        ):
            return self.send_error(403)
        body = json.loads(self.rfile.read(length))
        model = self.path != "/evidence"
        with lock:
            send({"rpc": "model" if model else "tool", "body": body})
            result = json.loads(sys.stdin.readline())
        if model and "error" in result:
            return self.send_error(400, "Model request failed")
        self.send_response(200)
        if not model or not body.get("stream"):
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            self.wfile.write(json.dumps(result).encode())
            return
        self.send_header("Content-Type", "text/event-stream")
        self.end_headers()
        choice = result["choices"][0]
        delta = dict(choice["message"])
        for i, call in enumerate(delta.get("tool_calls") or []):
            call["index"] = i
        for d, reason in [(delta, None), ({}, choice.get("finish_reason") or "stop")]:
            chunk = dict(
                id=result.get("id") or "qym",
                model="investigator",
                object="chat.completion.chunk",
                choices=[dict(index=0, delta=d, finish_reason=reason)],
            )
            self.wfile.write(("data: " + json.dumps(chunk) + "\n\n").encode())
        self.wfile.write(b"data: [DONE]\n\n")


def run():
    request = json.loads(sys.stdin.readline())
    # A standing pod gives every session its own directory and user.
    home = Path(os.getenv("RCA_HOME", "/tmp"))
    root = home / "case"
    root.mkdir()
    os.chdir(root)
    for name, content in request["files"].items():
        if Path(name).is_absolute() or ".." in Path(name).parts:
            raise ValueError("File path")
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    Path("tools.json").write_text(json.dumps(request["tools"]))
    srv = ThreadingHTTPServer(("127.0.0.1", 0), Bridge)
    port = srv.server_address[1]
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    bridge = os.open("bridge.json", os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(bridge, "w") as f:
        json.dump({"port": port, "key": KEY}, f)
    model = "qym_local/investigator"
    permission = {
        "*": "deny",
        "read": "allow",
        "glob": "allow",
        "grep": "allow",
        "qym_*": "allow",
    }
    if request["code"]:
        permission.update(
            edit={"*": "deny", "*check.py": "allow"},
            bash={"*": "deny", "python3 check.py": "allow"},
        )
    cfg = {
        "model": model,
        "small_model": model,
        "enabled_providers": ["qym_local"],
        "autoupdate": False,
        "share": "disabled",
        "provider": {
            "qym_local": {
                "npm": "@ai-sdk/openai-compatible",
                "name": "Qym",
                "options": {
                    "baseURL": "http://127.0.0.1:" + str(port) + "/v1",
                    "apiKey": KEY,
                },
                "models": {
                    "investigator": {
                        "name": "investigator",
                        "tool_call": True,
                        "limit": {
                            "context": request["context"],
                            "output": request["output"],
                        },
                    }
                },
            }
        },
        "permission": permission,
        "mcp": {
            "qym": {"type": "local", "command": ["python3", "/opt/sandbox.py", "mcp"]}
        },
    }
    Path("opencode.json").write_text(json.dumps(cfg))
    env = {
        "HOME": str(home),
        "PATH": "/usr/local/bin:/usr/bin:/bin",
        "NO_COLOR": "1",
        "OPENCODE_DISABLE_AUTOUPDATE": "1",
        "OPENCODE_DISABLE_MODELS_FETCH": "1",
        "OPENCODE_DISABLE_DEFAULT_PLUGINS": "1",
        "OPENCODE_DISABLE_LSP_DOWNLOAD": "1",
        "OPENCODE_DISABLE_SHARE": "1",
    }
    cmd = [
        "/opt/opencode",
        "run",
        "--format",
        "json",
        "--model",
        model,
        "--dir",
        str(root),
        "--title",
        "Qym investigation",
    ]
    # The worker names files under /tmp/case, the layout of a one-session pod.
    prompt = request["prompt"].replace("/tmp/case", str(root))
    # A command line is readable by every process of the pod. RCA_AGENT_PROMPT=stdin
    # pipes the prompt instead, for OpenCode builds that read it from there.
    piped = os.getenv("RCA_AGENT_PROMPT") == "stdin"
    debug = os.getenv("RCA_AGENT_DEBUG") == "1"
    tail = collections.deque(maxlen=4)
    with subprocess.Popen(
        cmd if piped else cmd + [prompt],
        stdout=subprocess.PIPE,
        # OpenCode's own output can quote case data. It reaches the pod log
        # only when an operator asks for it.
        stderr=None if debug else subprocess.PIPE,
        text=True,
        env=env,
        stdin=subprocess.PIPE if piped else subprocess.DEVNULL,
    ) as proc:
        if piped:

            def feed():
                try:
                    proc.stdin.write(prompt)
                    proc.stdin.close()
                except OSError:
                    pass

            threading.Thread(target=feed, daemon=True).start()
        if not debug:
            threading.Thread(
                target=lambda: tail.extend(line.strip() for line in proc.stderr),
                daemon=True,
            ).start()
        final = ""
        sid = None
        for line in proc.stdout:
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            sid = ev.get("sessionID", sid)
            part = ev.get("part") or {}
            if ev["type"] == "tool_use":
                state = part["state"]
                send(
                    dict(
                        event=part["tool"],
                        status=state["status"],
                        session=sid,
                        args=str(state.get("input", ""))[:1200],
                        text=str(state.get("output", state.get("error", "")))[:2500],
                    )
                )
            elif ev["type"] == "text":
                final = part.get("text", "")
            elif ev["type"] == "error":
                send(dict(error=str(ev.get("error"))[:600]))
        if proc.wait() != 0 or not final:
            raise RuntimeError(
                "Agent did not produce a draft. " + " ".join(tail)[-300:]
            )
    send(dict(final=final, session=sid))


def guarded():
    """Report a failure to the worker, the only reader, not to the pod log."""
    try:
        run()
    except Exception as exc:
        send(dict(error=(str(exc) or type(exc).__name__)[:600]))
        raise SystemExit(1) from None


def sign(token, *parts):
    import hashlib

    return hmac.new(token, "|".join(parts).encode(), hashlib.sha256).hexdigest()


def scrub():
    """One-session pod: leave no process and no file for the next session."""
    import shutil
    import signal

    if os.getpid() != 1:
        # Outside a container these are the machine's own processes and files.
        return
    # As the pod's init this reaches every other process, including one that
    # left its session group. Init itself is never signalled.
    try:
        os.kill(-1, signal.SIGKILL)
    except ProcessLookupError:
        pass
    while True:
        try:
            os.waitpid(-1, 0)
        except ChildProcessError:
            break
    for directory in ("/tmp", "/dev/shm"):
        try:
            entries = list(os.scandir(directory))
        except OSError:
            continue
        for entry in entries:
            if entry.is_dir(follow_symlinks=False):
                shutil.rmtree(entry.path, ignore_errors=True)
            else:
                try:
                    os.unlink(entry.path)
                except OSError:
                    pass


def purge(uid):
    """Kill every process of one session user. False when some survive."""
    import signal
    import time

    for _ in range(300):
        alive = False
        for name in os.listdir("/proc"):
            if not name.isdigit():
                continue
            try:
                # The owner of /proc/<pid> is root for a process that made
                # itself undumpable. The status file always names the user.
                status = Path("/proc/" + name + "/status").read_text()
                owner = status.split("\nUid:", 1)[1].split()[0]
                state = status.split("\nState:", 1)[1].split()[0]
                if int(owner) == uid and state != "Z":
                    os.kill(int(name), signal.SIGKILL)
                    alive = True
            except (OSError, IndexError, ValueError):
                continue
        if not alive:
            return True
        time.sleep(0.02)
    return False


def clean(directory):
    """Empty one session directory. Runs as that session's user."""
    import shutil

    def force(function, path, _):
        try:
            os.chmod(os.path.dirname(path), 0o700)
            if not os.path.islink(path):
                os.chmod(path, 0o700)
            function(path)
        except OSError:
            pass

    os.chmod(directory, 0o700)
    for entry in os.scandir(directory):
        if entry.is_dir(follow_symlinks=False):
            shutil.rmtree(entry.path, onerror=force)
        else:
            os.unlink(entry.path)


def egress():
    """True when this pod can open an outbound connection: nothing isolates it."""
    import socket

    try:
        lines = Path("/etc/resolv.conf").read_text().splitlines()
    except OSError:
        return False
    servers = [line.split()[1] for line in lines if line.startswith("nameserver ")]
    for server in servers[:2]:
        try:
            socket.create_connection((server, 53), 2).close()
            return True
        except OSError:
            continue
    return False


def serve():
    """Standing agent pod. The worker dials in; RCA_AGENT_SESSIONS run at once.

    The pod opens no connection of its own. The worker is the TLS server on the
    connection it opens, and both sides prove they hold RCA_AGENT_TOKEN with an
    HMAC over fresh nonces and the certificate the pod saw, so a relay in the
    middle fails the check.

    Run as root (with only SETUID, SETGID, CHOWN and KILL) every session gets
    its own user and its own directory /tmp/s<slot>, closed to the other
    sessions, and the image stays read-only. After a session every process of
    that user is killed and the directory is removed. Run as any other user the
    pod serves one session at a time and clears the whole pod after it.
    """
    import ctypes
    import hashlib
    import queue
    import signal
    import socket
    import ssl
    import time

    token = os.environ.pop("RCA_AGENT_TOKEN", "").encode()
    if len(token) < 32:
        raise SystemExit("RCA_AGENT_TOKEN needs at least 32 characters")
    init = os.getpid() == 1
    if not init and os.getenv("RCA_AGENT_NOT_INIT") != "test":
        # Clearing a session depends on being the pod's first process. A shared
        # process namespace or an injected wrapper would silently skip it.
        raise SystemExit("The sandbox must be the container's first process")
    slots = int(os.getenv("RCA_AGENT_SESSIONS", "1"))
    isolated = os.geteuid() == 0
    if not 1 <= slots <= 16:
        raise SystemExit("RCA_AGENT_SESSIONS must be between 1 and 16")
    if slots > 1 and not isolated:
        raise SystemExit(
            "More than one session per pod needs a root container with the "
            "SETUID, SETGID, CHOWN and KILL capabilities"
        )
    base = int(os.getenv("RCA_AGENT_UID", "20000"))
    # A session never runs as this user, so it cannot read the token from
    # /proc/1/environ or attach to this process. This covers the one-session pod.
    if ctypes.CDLL(None, use_errno=True).prctl(4, 0, 0, 0, 0) != 0:
        raise SystemExit("Could not protect the agent token")
    signal.signal(signal.SIGTERM, lambda *args: os._exit(0))
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.check_hostname = False
    context.verify_mode = ssl.CERT_NONE
    free = queue.Queue()
    spawn = threading.Lock()
    children = set()
    script = os.path.abspath(__file__)

    def start(args, **kw):
        # The reaper must never collect a child this process waits for.
        with spawn:
            child = subprocess.Popen(args, **kw)
            children.add(child.pid)
        return child

    def finish(child):
        child.wait()
        with spawn:
            children.discard(child.pid)

    def reap():
        # As init this process inherits the orphans of every session.
        while True:
            time.sleep(1)
            for name in os.listdir("/proc"):
                if not name.isdigit():
                    continue
                try:
                    text = Path("/proc/" + name + "/stat").read_text()
                    fields = text.rsplit(")", 1)[1].split()
                except (OSError, IndexError):
                    continue
                if fields[0] == "Z" and fields[1] == "1":
                    with spawn:
                        if int(name) not in children:
                            try:
                                os.waitpid(int(name), os.WNOHANG)
                            except OSError:
                                pass

    def reset(slot):
        """Leave nothing of a session in its slot: no process, no file."""
        uid = base + slot
        path = "/tmp/s" + str(slot)
        try:
            if not purge(uid):
                return False
            if os.path.lexists(path):
                finish(
                    start(
                        [sys.executable, script, "clean", path],
                        user=uid,
                        group=uid,
                        extra_groups=[],
                        cwd="/",
                        env={},
                        stderr=subprocess.DEVNULL,
                    )
                )
                purge(uid)
                os.rmdir(path)
            os.mkdir(path, 0o700)
            os.chown(path, uid, uid)
            return True
        except OSError:
            return False

    def release(slot, used):
        if not isolated:
            scrub()
            free.put(slot)
        elif not used or reset(slot):
            free.put(slot)
        else:
            # Something of the session survived. Never reuse its slot.
            print("Session slot retired after an incomplete cleanup", flush=True)
            with spawn:
                retired.append(slot)
                if len(retired) == slots:
                    os._exit(1)

    def session(raw, slot):
        conn = child = None
        try:
            raw.settimeout(8)
            conn = context.wrap_socket(raw)
            seen = hashlib.sha256(conn.getpeercert(binary_form=True)).hexdigest()
            mine = secrets.token_hex(32)
            reader = conn.makefile("rb")
            conn.sendall(("hello " + mine + "\n").encode())
            theirs, proof = reader.readline(300).decode().split()
            if not hmac.compare_digest(proof, sign(token, "worker", mine, seen)):
                return
            conn.sendall((sign(token, "agent", theirs, mine, seen) + "\n").encode())
            conn.settimeout(30)
            first = reader.readline()
            if first.strip() == b'{"probe":"egress"}':
                answer = {"egress": egress(), "sessions": slots}
                conn.sendall((json.dumps(answer) + "\n").encode())
                return
            # Longer than the longest session the settings allow (900 s).
            conn.settimeout(1000)
            directory = "/tmp/s" + str(slot) if isolated else "/tmp"
            env = {
                "HOME": directory,
                "RCA_HOME": directory,
                "PATH": "/usr/local/bin:/usr/bin:/bin",
                "PYTHONDONTWRITEBYTECODE": "1",
            }
            for name in ("RCA_AGENT_DEBUG", "RCA_AGENT_PROMPT"):
                if os.getenv(name):
                    env[name] = os.environ[name]
            identity = (
                dict(user=base + slot, group=base + slot, extra_groups=[])
                if isolated
                else {}
            )
            child = start(
                [sys.executable, "-u", script],
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=None if "RCA_AGENT_DEBUG" in env else subprocess.DEVNULL,
                cwd=directory,
                env=env,
                start_new_session=True,
                **identity,
            )

            def stop():
                if child.poll() is None:
                    try:
                        os.killpg(child.pid, signal.SIGKILL)
                    except OSError:
                        pass

            def inbound():
                try:
                    child.stdin.write(first)
                    child.stdin.flush()
                    for line in reader:
                        child.stdin.write(line)
                        child.stdin.flush()
                except (OSError, ValueError):
                    pass
                stop()

            threading.Thread(target=inbound, daemon=True).start()
            timer = threading.Timer(1000, stop)
            timer.daemon = True
            timer.start()
            try:
                for line in child.stdout:
                    conn.sendall(line)
            finally:
                timer.cancel()
                stop()
                finish(child)
        except (OSError, ValueError):
            pass
        finally:
            # close() alone keeps the socket open while the reader holds it.
            for closing in (conn, raw):
                try:
                    if closing:
                        closing.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                try:
                    if closing:
                        closing.close()
                except OSError:
                    pass
            release(slot, child is not None)

    retired = []
    if isolated:
        # Sessions share nothing writable: /tmp holds only their closed
        # directories, and the root filesystem is read-only.
        os.chmod("/tmp", 0o711)
        try:
            os.chmod("/dev/shm", 0o700)
        except OSError:
            pass
        for slot in range(slots):
            if reset(slot):
                free.put(slot)
        if free.empty():
            raise SystemExit("Could not prepare a session directory under /tmp")
    else:
        scrub()
        free.put(0)
    if init:
        threading.Thread(target=reap, daemon=True).start()
    port = int(os.getenv("RCA_AGENT_PORT", "9443"))
    server = socket.create_server(("0.0.0.0", port), backlog=32)
    while True:
        raw, _ = server.accept()
        try:
            slot = free.get_nowait()
        except queue.Empty:
            # Closing before the TLS handshake tells the worker to try another pod.
            raw.close()
            continue
        threading.Thread(target=session, args=(raw, slot), daemon=True).start()


if __name__ == "__main__":
    if sys.argv[1:] == ["serve"]:
        serve()
    elif sys.argv[1:2] == ["clean"]:
        clean(sys.argv[2])
    elif len(sys.argv) > 1:
        stdio()
    elif os.getenv("QYM_BROKER"):
        import ctypes
        import hashlib
        import socket
        import ssl

        # Keep the callback address and ticket of this process out of reach of
        # the OpenCode session it starts (/proc/<pid>/environ).
        ctypes.CDLL(None, use_errno=True).prctl(4, 0, 0, 0, 0)
        context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
        context.check_hostname = False
        context.verify_mode = ssl.CERT_NONE
        raw = socket.create_connection((os.environ["QYM_BROKER"], 9443), timeout=15)
        conn = context.wrap_socket(raw)
        if (
            hashlib.sha256(conn.getpeercert(binary_form=True)).hexdigest()
            != os.environ["QYM_CERT_SHA256"]
        ):
            raise RuntimeError("Broker certificate mismatch")
        conn.settimeout(350)
        conn.sendall((os.environ["QYM_TICKET"] + "\n").encode())
        sys.stdin = conn.makefile("r", encoding="utf8")
        sys.stdout = conn.makefile("w", encoding="utf8")
        try:
            guarded()
        finally:
            sys.stdout.flush()
            conn.close()
    else:
        guarded()
