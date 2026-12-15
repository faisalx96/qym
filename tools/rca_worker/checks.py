"""Run connection checks from the worker's actual network, including MCP discovery."""

import logging
import os
import threading
import time
import uuid
from dataclasses import replace

from qym_platform.db.models import Project
from qym_platform.db.session import SessionLocal
from qym_platform.investigations.store import AgentSettings, project

from . import broker, cluster, connectors, runtime
from .scope import bound, resolve


def model_check():
    data = broker.model(
        {
            "messages": [{"role": "user", "content": "Call check with no arguments."}],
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
    if data["choices"][0]["message"]["tool_calls"][0]["function"]["name"] != "check":
        raise ValueError("Model lacks tool support")
    return "Tool call accepted"


def agent_check(ctx):
    # No production cases or remote tools in the smoke test.
    marker = uuid.uuid4().hex[:10]
    files = {"health.txt": marker}
    config = ctx.config.model_copy(update={"turns": 4, "timeout": 90})
    with bound(replace(ctx, config=config)):
        result = runtime.run(
            files,
            'Read health.txt using qym_inspect or read. Return only the JSON object {"marker":"<file contents>"} with the actual value.',
            broker.Evidence(files, local_only=True),
            lambda event: None,
            threading.Event(),
        )
    if result.get("marker") != marker:
        raise ValueError("Agent did not return the workspace marker")
    return "Read a temporary workspace and verified its contents"


def verify(ctx, check):
    results = []
    tools = {}

    def attempt(label, fn):
        try:
            text = fn()
            results.append(dict(name=label, ok=True, detail=text))
        except Exception as exc:
            results.append(
                dict(
                    name=label,
                    ok=False,
                    detail=type(exc).__name__
                    + " · Check the connection, permissions and response format.",
                )
            )

    def job():
        cluster.api(
            "POST",
            "?dryRun=All",
            cluster.manifest("qym-test-" + uuid.uuid4().hex, "dry-run", 100),
        )
        return "Job admission accepted"

    def traces(tid, fn):
        if not tid:
            raise ValueError("Missing trace")
        count = len(fn(tid)["observations"])
        if not count:
            raise ValueError("No observations")
        return f"{count} observations"

    def lookup(server):
        available = connectors.discover(server)
        tools[server.name] = sorted(available)[:200]
        if set(server.tools) - available.keys():
            raise ValueError("Missing tools")
        return (
            str(len(available))
            + (" tool found, " if len(available) == 1 else " tools found, ")
            + str(len(server.tools))
            + " approved"
        )

    def database():
        views = ctx.config.dataiku.views.split(",")
        broker.probe(
            broker.restrict("SELECT 1 FROM " + views[0] + " LIMIT 1", views[0])
        )
        return "First view accessible"

    if os.getenv("RCA_TRANSPORT") == "kubernetes":
        attempt("Kubernetes", job)
    for name in ("investigator", "reviewer"):
        with bound(ctx, name):
            if name in ctx.models:
                attempt(name.capitalize() + " · " + ctx.models[name][0], model_check)
            else:
                results.append(
                    dict(
                        name=name.capitalize(),
                        ok=False,
                        detail="Choose a model in Agents.",
                    )
                )
    if check.get("smoke") and "investigator" in ctx.models:
        attempt("OpenCode workspace", lambda: agent_check(ctx))
    cfg = ctx.config
    with bound(ctx):
        if cfg.langfuse.enabled and not check["langfuse_id"]:
            results.append(
                dict(
                    name="Langfuse",
                    ok=False,
                    detail="Enter a sample trace ID in Tools to verify access.",
                )
            )
        elif cfg.langfuse.enabled:
            attempt("Langfuse", lambda: traces(check["langfuse_id"], broker.remote))
        if cfg.datadog.enabled and not check["datadog_id"]:
            results.append(
                dict(
                    name="Datadog",
                    ok=False,
                    detail="Enter a sample trace ID in Tools to verify access.",
                )
            )
        elif cfg.datadog.enabled:
            attempt(
                "Datadog",
                lambda: traces(
                    check["datadog_id"],
                    lambda tid: connectors.spans(tid, broker.request),
                ),
            )
        if cfg.dataiku.enabled:
            attempt("Dataiku", database)
        for server in cfg.mcp:
            if server.enabled:
                attempt(server.name, lambda: lookup(server))
    return dict(
        status="Passed" if all(r["ok"] for r in results) else "Failed",
        results=results,
        tools=tools,
    )


def process():
    now = time.time()
    with SessionLocal.begin() as db:
        query = (
            db.query(AgentSettings)
            .join(Project)
            .filter(
                Project.is_active.is_(True),
                Project.archived_at.is_(None),
                AgentSettings.check_due <= now,
            )
        )
        if project():
            query = query.filter(AgentSettings.project_id == project())
        row = (
            query.order_by(AgentSettings.check_due)
            .with_for_update(skip_locked=True)
            .first()
        )
        if not row:
            return
        pid = row.project_id
        check = dict(row.check, status="Running")
        row.check = check
        row.check_due = now + 600
    try:
        with SessionLocal() as db:
            row = db.get(AgentSettings, pid)
            if not row or row.check.get("id") != check["id"]:
                return
            ctx = resolve(db, row)
        result = verify(ctx, check)
    except Exception:
        result = dict(
            status="Failed",
            results=[
                dict(
                    name="Agent settings",
                    ok=False,
                    detail="Check model connections and worker encryption settings.",
                )
            ],
        )
    with SessionLocal.begin() as db:
        row = db.get(AgentSettings, pid, with_for_update=True)
        if row and row.check.get("id") == check["id"]:
            row.check = result
            row.check_due = None


def loop():
    while True:
        try:
            process()
        except Exception as exc:
            logging.getLogger("rca").warning(
                "Connection checks unavailable (%s)", type(exc).__name__
            )
        time.sleep(2)
