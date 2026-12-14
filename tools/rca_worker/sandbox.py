"""The offline OpenCode container. Only the parent can reach private services."""

import json
import os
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
            req = Request(
                "http://127.0.0.1:9050/evidence",
                data=json.dumps(msg["params"]).encode(),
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
    root = Path("/tmp/case")
    root.mkdir()
    os.chdir(root)
    for name, content in request["files"].items():
        if Path(name).is_absolute() or ".." in Path(name).parts:
            raise ValueError("File path")
        path = root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
    Path("tools.json").write_text(json.dumps(request["tools"]))
    srv = ThreadingHTTPServer(("127.0.0.1", 9050), Bridge)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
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
                    "baseURL": "http://127.0.0.1:9050/v1",
                    "apiKey": "loopback",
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
        "HOME": "/tmp",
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
        request["prompt"],
    ]
    with subprocess.Popen(
        cmd, stdout=subprocess.PIPE, text=True, env=env, stdin=subprocess.DEVNULL
    ) as proc:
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
            raise RuntimeError("Agent did not produce a draft")
    send(dict(final=final, session=sid))


if __name__ == "__main__":
    if len(sys.argv) > 1:
        stdio()
    elif os.getenv("QYM_BROKER"):
        import hashlib
        import socket
        import ssl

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
        run()
        conn.close()
    else:
        run()
