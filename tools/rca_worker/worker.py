"""Independent Qym worker. One reserved interactive lane plus bounded batch fan-out."""

import gzip
import json
import logging
import os
import tempfile
import threading
import time
import uuid
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from pathlib import Path

from qym_platform.db.models import Project, Run
from qym_platform.db.session import SessionLocal
from qym_platform.investigations.api import access, finish, requester
from qym_platform.investigations.store import (
    ACTIVE,
    AgentSettings,
    jobs,
    limit,
    project,
)
from qym_platform.services.repeat_passes import pass_revision
from sqlalchemy import delete, or_, select, update

from . import checks
from .broker import read_traces
from .scope import bound, resolve, setting
from .workflow import PROFILE, Failure, investigate, report, review

log = logging.getLogger("rca")


def claim(single):
    now = time.time()
    with SessionLocal.begin() as db:
        scope = jobs.c.scope != "" if single else jobs.c.scope == ""
        condition = (
            (
                (jobs.c.project == project())
                if project()
                else jobs.c.project.is_not(None)
            )
            & scope
            & or_(
                jobs.c.status == "Queued",
                (jobs.c.status.in_(ACTIVE)) & (jobs.c.heartbeat < now - 120),
            )
        )
        row = (
            db.execute(
                select(jobs)
                .where(condition)
                .order_by(jobs.c.created)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            .mappings()
            .first()
        )
        if not row:
            return None
        if row["attempt"] >= 2:
            db.execute(
                update(jobs)
                .where(jobs.c.id == row["id"])
                .values(
                    status="Failed",
                    lease=None,
                    inputs=[],
                    progress={"items": {}, "error": "Worker lease expired twice"},
                )
            )
            return None
        lease = uuid.uuid4().hex
        changed = db.execute(
            update(jobs)
            .where(condition, jobs.c.id == row["id"])
            .values(
                status="Running", heartbeat=now, lease=lease, attempt=row["attempt"] + 1
            )
        )
        if changed.rowcount == 1:
            return dict(row, lease=lease)


def execute(j):
    try:
        with SessionLocal() as db:
            row = db.get(AgentSettings, j["project"])
            if (row.version if row else 0) != j["params"].get("settings_version", 0):
                raise Failure("Settings changed. Start a new investigation.")
            if row:
                if not row.config["enabled"]:
                    raise Failure("Project disabled")
                ctx = resolve(db, row)
            elif j["project"] == project() and os.getenv("RCA_MODEL"):
                ctx = None
            else:
                raise Failure("Configure project settings")
        with bound(ctx):
            work_job(j, ctx)
    except Exception as exc:
        with SessionLocal.begin() as db:
            db.execute(
                update(jobs)
                .where(jobs.c.id == j["id"], jobs.c.lease == j["lease"])
                .values(
                    status="Failed",
                    lease=None,
                    inputs=[],
                    progress={
                        "items": {},
                        "error": (
                            str(exc)
                            if isinstance(exc, Failure)
                            else "Check project models and worker encryption."
                        ),
                    },
                )
            )


def work_job(j, ctx):
    lock = threading.RLock()
    stop = threading.Event()
    directory = tempfile.TemporaryDirectory()
    paths = {
        c["item_id"]: Path(directory.name) / str(i) for i, c in enumerate(j["inputs"])
    }
    state = {
        "items": {
            c["item_id"]: dict(failed=c["failed"], status="Queued", events=[])
            for c in j["inputs"]
        },
        "model": setting("RCA_MODEL"),
        "reviewer_model": ctx.models["reviewer"][0] if ctx else setting("RCA_MODEL"),
        "profile": (
            ("Project v" + str(ctx.version))
            if ctx
            else (PROFILE / "version").read_text()[:12]
        ),
        "started": time.time(),
        "review": [],
        "sources": (
            ", ".join(
                name
                for name, enabled in (
                    ("Qym", ctx.config.native),
                    ("Langfuse", ctx.config.langfuse.enabled),
                    ("Datadog", ctx.config.datadog.enabled),
                    ("Dataiku", ctx.config.dataiku.enabled),
                )
                if enabled
            )
            if ctx
            else os.getenv("RCA_SOURCE_LABEL", "Internal evidence")
        ),
    }

    def save(**kw):
        with lock, SessionLocal.begin() as db:
            changed = db.execute(
                update(jobs)
                .where(jobs.c.id == j["id"], jobs.c.lease == j["lease"])
                .values(progress=state, heartbeat=time.time(), **kw)
            )
            if not changed.rowcount:
                stop.set()
                raise Failure("Investigation cancelled")

    def valid():
        with SessionLocal() as db:
            if (
                ctx
                and db.scalar(
                    select(AgentSettings.version).where(
                        AgentSettings.project_id == j["project"]
                    )
                )
                != ctx.version
            ):
                return False
            run = (
                Run.active(db)
                .filter_by(id=j["run_id"], project_id=j["project"])
                .first()
            )
            return (
                run
                and pass_revision(run) == j["params"]["revision"]
                and db.query(Project)
                .filter_by(id=j["project"], is_active=True, archived_at=None)
                .first()
                is not None
            )

    def heartbeat():
        while not stop.wait(3):
            try:
                if not valid():
                    save(status="Cancelled", lease=None, inputs=[])
                    stop.set()
                else:
                    if os.name != "nt":
                        Path("/tmp/qym-rca-poll").touch()
                    save()
            except Exception:
                stop.set()

    def event(target, e):
        with lock:
            target.append(dict(e, elapsed=round(time.time() - state["started"], 2)))
            if len(target) > 100:
                target.pop(0)
            save()

    def one(c, feedback=""):
        if stop.is_set():
            raise Failure("Cancelled")
        item = state["items"][c["item_id"]]
        with lock:
            item.update(status="Collecting evidence" if not feedback else "Reworking")
            save()
        path = paths[c["item_id"]]
        if feedback:
            traces = json.loads(gzip.decompress(path.read_bytes()))
        else:
            traces = read_traces(c)
            path.write_bytes(
                gzip.compress(json.dumps(traces, default=str).encode(), compresslevel=1)
            )
        with lock:
            item.update(
                status="Investigating",
                traces={
                    h: (v.get("error") or len(v.get("observations", [])))
                    for h, v in traces.items()
                },
            )
            save()
        q, brief, probes, _ = investigate(
            c, lambda e: event(item["events"], e), stop, feedback, prepared=traces
        )
        with lock:
            item.update(
                result=q, brief=brief[:35000], probes=probes, status="Validated"
            )
            save()

    try:
        if not valid():
            raise Failure("Run changed or unavailable")
        with SessionLocal() as db:
            access(db, requester(db, j), j["run_id"], True)
        save()
        threading.Thread(target=heartbeat, daemon=True).start()
        with ThreadPoolExecutor(
            min(ctx.config.parallel if ctx else limit(), j["params"]["parallel"])
        ) as pool:
            work = [pool.submit(copy_context().run, one, c) for c in j["inputs"]]
            for f in work:
                try:
                    f.result()
                except Exception:
                    stop.set()
                    for remainder in work:
                        remainder.cancel()
                    raise
        save(status="Reviewing")
        # Review only after every draft passes. Keep the context bounded and batch coverage exact.
        size = max(1, min(5, int(setting("RCA_REVIEW_GROUP", "3"))))
        for start in range(0, len(j["inputs"]), size):
            group = j["inputs"][start : start + size]
            for turn in range(2):
                packets = []
                for c in group:
                    record = state["items"][c["item_id"]]
                    packets.append(
                        (
                            record["result"],
                            record["brief"],
                            record["probes"],
                            json.loads(
                                gzip.decompress(paths[c["item_id"]].read_bytes())
                            ),
                        )
                    )
                with bound(ctx, "reviewer"):
                    decisions = review(
                        packets, lambda e: event(state["review"], e), stop
                    )
                pending = []
                for c in group:
                    key = c["item_id"]
                    d = decisions[key]
                    state["items"][key]["decision"] = d
                    if d["decision"] == "accept":
                        state["items"][key]["status"] = "Reviewed"
                    else:
                        pending.append(c)
                save()
                if not pending:
                    break
                if turn:
                    raise Failure(
                        "Reviewer requested further work. Inspect the feedback."
                    )
                for c in pending:
                    one(c, decisions[c["item_id"]]["reason"])
                group = pending
        if stop.is_set() or not valid():
            raise Failure("Investigation interrupted")
        content = report([v["result"] for v in state["items"].values()], j["params"])
        state["seconds"] = round(time.time() - state["started"], 1)
        stop.set()
        with lock, SessionLocal.begin() as db:
            finish(db, j, state, content)
    except Exception as e:
        log.error("Investigation %s failed (%s)", j["id"], type(e).__name__)
        state["error"] = (
            str(e)[:420]
            if isinstance(e, Failure)
            else "Worker failure ("
            + type(e).__name__
            + "). Check worker configuration."
        )
        try:
            save(status="Failed", lease=None, inputs=[])
        except Failure:
            pass
        if os.getenv("RCA_DEBUG") == "1":
            log.exception("Local debug")
    finally:
        stop.set()
        directory.cleanup()


def loop(single):
    last = 0
    while True:
        try:
            if single:
                Path(
                    "/tmp/qym-rca-poll"
                    if os.name != "nt"
                    else os.path.join(tempfile.gettempdir(), "qym-rca-poll")
                ).touch()
            if single and time.time() - last > 3600:
                with SessionLocal.begin() as db:
                    rows = db.query(
                        AgentSettings.project_id,
                        AgentSettings.config["retention"].as_integer(),
                    )
                    if project():
                        rows = rows.filter(AgentSettings.project_id == project())
                    days = dict(rows.all())
                    if project():
                        days.setdefault(
                            project(), int(os.getenv("RCA_RETAIN_DAYS", "14"))
                        )
                    for pid, retention in days.items():
                        db.execute(
                            delete(jobs).where(
                                jobs.c.project == pid,
                                ~jobs.c.status.in_(ACTIVE),
                                jobs.c.created
                                < time.time() - 86400 * max(1, retention),
                            )
                        )
                last = time.time()
            job = claim(single)
            if job:
                execute(job)
            else:
                time.sleep(0.8)
        except Exception as e:
            log.error("Queue unavailable (%s)", type(e).__name__)
            time.sleep(5)


def main():
    if os.getenv("RCA_TRANSPORT") == "kubernetes":
        from .cluster import serve

        serve()
    log.warning("Qym investigation worker started")
    threading.Thread(target=checks.loop, daemon=True).start()
    threading.Thread(target=loop, args=(True,), daemon=True).start()
    loop(False)


if __name__ == "__main__":
    main()
