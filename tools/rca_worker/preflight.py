"""Readiness and explicit, non-mutating internal service checks."""

import os
import socket
import sys
from pathlib import Path


def ready():
    import time

    if time.time() - Path("/tmp/qym-rca-poll").stat().st_mtime > 75:
        raise SystemExit(1)
    # Only the Job transport has agents call back here.
    if os.getenv("RCA_TRANSPORT") == "kubernetes":
        with socket.create_connection(("127.0.0.1", 9443), timeout=4):
            pass


def verify():
    from qym_platform.db.session import SessionLocal
    from qym_platform.investigations.store import project
    from sqlalchemy import text

    from .broker import model, probe, remote, restrict, secret
    from .workflow import PROFILE, kit

    if not project():
        with SessionLocal() as db:
            db.execute(text("select id from rca_investigations where false"))
            db.execute(text("select project_id from rca_agent_settings where false"))
        print(
            "PASS RCA queue and settings. Test project connections from Project settings in Qym."
        )
        return
    if not os.getenv("RCA_MODEL"):
        raise ValueError("Missing project or model")
    with SessionLocal() as db:
        db.execute(text("select id from rca_investigations where false"))
        if not db.scalar(
            text("select count(*) from projects where id=:id and is_active=true"),
            {"id": project()},
        ):
            raise ValueError("Unknown project ID")
    print("PASS Qym project and migration")
    assert kit().CURRENT_TAXONOMY == 2
    print("PASS profile " + (PROFILE / "version").read_text()[:12])
    if os.getenv("RCA_TRANSPORT") == "kubernetes":
        import uuid

        from .cluster import api, manifest

        name = "qym-preflight-" + uuid.uuid4().hex
        api("POST", "?dryRun=All", manifest(name, "dry-run", 100))
        print("PASS Job admission dry run")
    elif os.getenv("RCA_TRANSPORT") == "pod":
        from . import cluster

        cluster.certificate()
        text, reach = cluster.agents()
        print("PASS", text)
        if reach:
            print("WARN", cluster.OPEN)
    reply = model(
        {
            "messages": [
                {
                    "role": "user",
                    "content": "Call check with no parameters. This is a tool compatibility test.",
                }
            ],
            "tools": [
                {
                    "type": "function",
                    "function": {
                        "name": "check",
                        "description": "Test tool",
                        "parameters": {"type": "object", "properties": {}},
                    },
                }
            ],
        }
    )
    calls = reply["choices"][0]["message"].get("tool_calls")
    if not calls or calls[0]["function"]["name"] != "check":
        raise RuntimeError("Model did not call the test tool")
    print("PASS model tool call")
    if os.getenv("LANGFUSE_HOST"):
        if not os.getenv("LANGFUSE_PROJECT_ID") or not all(
            secret(k) for k in ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY"]
        ):
            raise ValueError("Configure Langfuse project and keys")
        if len(sys.argv) > 2:
            import re

            if not re.fullmatch("[a-zA-Z0-9_-]{1,160}", sys.argv[2]):
                raise ValueError("Expected a trace ID")
            trace = remote(sys.argv[2])
            if not trace["observations"]:
                raise ValueError("No observations")
            print("PASS Langfuse observations", len(trace["observations"]))
        else:
            print("SKIP Langfuse access (provide one trace ID)")
    else:
        print("SKIP no Langfuse configured")
    tables = os.getenv("RCA_VIEWS", "")
    if tables:
        query = restrict(
            "SELECT 1 FROM " + tables.split(",")[0].strip() + " LIMIT 1", tables
        )
        probe(query)
        print("PASS first approved view")
    else:
        print("SKIP no SQL views configured")


if __name__ == "__main__":
    if sys.argv[1:] == ["ready"]:
        ready()
    else:
        try:
            verify()
        except Exception as e:
            print(
                "FAILED after the last successful check",
                type(e).__name__,
                file=sys.stderr,
            )
            sys.exit(1)
