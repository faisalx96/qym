"""Root cause analysis by a project's RCA runner (docs/rca-runner-protocol-v1.0.md).

qym keeps the queue, the leases and the results; a separate runner process (one
per project) claims the work over HTTPS and runs the RCA kit with OpenCode. qym
never calls the runner.

An investigation analyzes one run: every item at or under a pass-rate
threshold (``scope='run'``), or a few chosen items (``scope='items'``). Its
work is split into tasks:

1. ``prepare``: the runner builds the run report and lists the items in scope.
2. ``item``: one per item; one OpenCode session analyzes it.
3. ``review``: one session over all findings, which aligns categories across
   items and writes the report files.

When the review is done qym publishes the findings as the run's issues, through
the same save path as the built-in analyzer: an approved or human-written
analysis is never replaced, and every new one waits for review.

Leases: a claimed task belongs to one runner instance. The runner's heartbeat
renews it. A task whose runner was silent for ``STALE_SECONDS`` goes back to
the queue, at most ``MAX_ATTEMPTS`` times in all. A runner restart (a new
instance) gives its tasks back at once.

Every function takes the clock as ``now`` (naive UTC) where time matters and
leaves the commit to its caller, except :func:`publish`, which uses the
analyzer's save path and commits.
"""

from __future__ import annotations

import json
import zlib
from datetime import datetime, timedelta
from typing import Any, Iterable, Optional

from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from qym_platform.auth import Principal
from qym_platform.datetime_utils import to_api_timestamp, utc_now_naive
from qym_platform.db.models import (
    RCA_ACTIVE_STATUSES,
    RCA_FINAL_STATUSES,
    ApiKey,
    PlatformControl,
    Project,
    RcaArtifact,
    RcaInvestigation,
    RcaRunner,
    RcaSettings,
    RcaTask,
    Run,
    RunItem,
    User,
)
from qym_platform.log import get_logger
from qym_platform.security import generate_api_key

logger = get_logger(__name__)

STALE_SECONDS = 120
MAX_ATTEMPTS = 2
# A task may run this long past the session limit before qym gives up on it
# (the runner kills the session at the limit; this covers a runner that hangs).
OVERRUN_GRACE_MINUTES = 10
# Investigations of at most this many chosen items go ahead of batch work.
INTERACTIVE_MAX_ITEMS = 3
MAX_REQUESTED_ITEMS = 50
MAX_CLAIM_SLOTS = 20
REVIEW_ROUNDS_MAX = 1
RUNNER_KEY_KIND = "rca_runner"
RUNNER_KEY_SCOPES = ("rca:runner",)
RUNNER_KEY_NAME = "RCA runner"

DEFAULTS: dict[str, Any] = {
    "enabled": False,
    "max_sessions": 5,
    "session_minutes": 45,
    "max_items": 100,
    "threshold": 0.0,
    "score_metric": "accuracy",
    "instructions": "",
}
LIMITS = {
    "max_sessions": (1, 10),
    "session_minutes": (5, 120),
    "max_items": (1, 500),
}
INSTRUCTIONS_MAX_CHARS = 8000

# The files a task may upload, by task kind, and their content types.
ARTIFACTS: dict[str, dict[str, str]] = {
    "prepare": {"source_report.json": "application/json"},
    "review": {
        "report.json": "application/json",
        "report.md": "text/markdown; charset=utf-8",
        "report.xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "review_notes.md": "text/markdown; charset=utf-8",
    },
}
ARTIFACT_MAX_BYTES = 64 * 1024 * 1024
DRAIN_KEY = "drain"


class RcaError(Exception):
    """A refusal with a stable code, an HTTP status and one plain sentence."""

    def __init__(self, code: str, status: int, message: str) -> None:
        super().__init__(message)
        self.code = code
        self.status = status
        self.message = message


# --------------------------------------------------------------------------- settings


def get_settings(db: Session, project_id: str, *, lock: bool = False) -> RcaSettings:
    """The project's settings; a new (unsaved, unadded) row with the defaults when none exist."""
    query = select(RcaSettings).where(RcaSettings.project_id == project_id)
    if lock:
        query = query.with_for_update()
    row = db.scalars(query).first()
    if row is None:
        row = RcaSettings(project_id=project_id, version=0, runner_key_id=None, **DEFAULTS)
    return row


def settings_payload(row: RcaSettings) -> dict[str, Any]:
    return {
        "enabled": bool(row.enabled),
        "max_sessions": int(row.max_sessions),
        "session_minutes": int(row.session_minutes),
        "max_items": int(row.max_items),
        "threshold": float(row.threshold),
        "score_metric": row.score_metric,
        "instructions": row.instructions or "",
        "version": int(row.version or 0),
        "updated_at": to_api_timestamp(row.updated_at) if row.version else None,
    }


def update_settings(
    db: Session, project_id: str, values: dict[str, Any], *, user_id: Optional[str], now: datetime
) -> RcaSettings:
    """Save the fields given in ``values``; refuses numbers outside their limits."""
    row = get_settings(db, project_id, lock=True)
    for name, (low, high) in LIMITS.items():
        if name in values and not low <= int(values[name]) <= high:
            raise RcaError("invalid_setting", 422, f"{name} must be between {low} and {high}.")
    if "threshold" in values and not 0.0 <= float(values["threshold"]) <= 1.0:
        raise RcaError("invalid_setting", 422, "threshold must be between 0 and 1.")
    if "score_metric" in values and not str(values["score_metric"]).strip():
        raise RcaError("invalid_setting", 422, "score_metric must not be empty.")
    if "instructions" in values and len(str(values["instructions"])) > INSTRUCTIONS_MAX_CHARS:
        raise RcaError(
            "invalid_setting", 422, f"instructions must be at most {INSTRUCTIONS_MAX_CHARS} characters."
        )
    for name in DEFAULTS:
        if name in values:
            value = values[name]
            if name == "score_metric":
                value = str(value).strip()
            setattr(row, name, value)
    row.version = int(row.version or 0) + 1
    row.updated_at = now
    row.updated_by_user_id = user_id
    if row not in db:
        db.add(row)
    return row


def issue_runner_key(db: Session, project_id: str, user: User, *, now: datetime) -> tuple[ApiKey, str]:
    """A new runner key for the project; the previous one stops working at once.

    The raw token is returned once and never stored.
    """
    settings = get_settings(db, project_id, lock=True)
    if settings not in db:
        settings.version = 1
        settings.updated_at = now
        settings.updated_by_user_id = user.id
        db.add(settings)
    _revoke_key(db, settings.runner_key_id, now)
    token, prefix, key_hash = generate_api_key()
    row = ApiKey(
        user_id=user.id,
        project_id=project_id,
        name=RUNNER_KEY_NAME,
        prefix=prefix,
        key_hash=key_hash,
        scopes=list(RUNNER_KEY_SCOPES),
        kind=RUNNER_KEY_KIND,
        created_at=now,
    )
    db.add(row)
    db.flush()
    settings.runner_key_id = row.id
    return row, token


def revoke_runner_key(db: Session, project_id: str, *, now: datetime) -> bool:
    settings = get_settings(db, project_id, lock=True)
    if settings not in db or not settings.runner_key_id:
        return False
    _revoke_key(db, settings.runner_key_id, now)
    settings.runner_key_id = None
    return True


def _revoke_key(db: Session, key_id: Optional[str], now: datetime) -> None:
    if not key_id:
        return
    key = db.get(ApiKey, key_id)
    if key is not None and key.revoked_at is None:
        key.revoked_at = now


def runner_key_payload(db: Session, settings: RcaSettings) -> Optional[dict[str, Any]]:
    if not settings.runner_key_id:
        return None
    key = db.get(ApiKey, settings.runner_key_id)
    if key is None or key.revoked_at is not None:
        return None
    owner = db.get(User, key.user_id)
    return {
        "id": key.id,
        "prefix": key.prefix,
        "created_at": to_api_timestamp(key.created_at),
        "owner": owner.display_name or owner.email if owner else None,
    }


# --------------------------------------------------------------------------- drain


def drain_state(db: Session) -> dict[str, Any]:
    """``{"on": bool, "since": iso or None, "by": user id or None}``."""
    row = db.get(PlatformControl, DRAIN_KEY)
    on = bool(row is not None and isinstance(row.value, dict) and row.value.get("on"))
    return {
        "on": on,
        "since": to_api_timestamp(row.updated_at) if row is not None and on else None,
        "by": row.updated_by_user_id if row is not None and on else None,
    }


def is_draining(db: Session) -> bool:
    return drain_state(db)["on"]


def set_drain(db: Session, on: bool, *, user_id: Optional[str], now: datetime) -> None:
    row = db.get(PlatformControl, DRAIN_KEY)
    if row is None:
        row = PlatformControl(key=DRAIN_KEY, value={"on": on}, updated_at=now, updated_by_user_id=user_id)
        db.add(row)
    else:
        row.value = {"on": on}
        row.updated_at = now
        row.updated_by_user_id = user_id


# --------------------------------------------------------------------------- investigations


def _run_item_ids(db: Session, run_id: str, wanted: Optional[Iterable[str]] = None) -> list[str]:
    query = select(RunItem.item_id).where(RunItem.run_id == run_id)
    if wanted is not None:
        query = query.where(RunItem.item_id.in_(list(wanted)))
    return list(db.scalars(query).all())


def create_investigation(
    db: Session,
    *,
    project: Project,
    run: Run,
    user_id: Optional[str],
    item_ids: Optional[list[str]] = None,
    metric_name: Optional[str] = None,
    now: datetime,
) -> tuple[RcaInvestigation, bool]:
    """Queue an investigation; ``(investigation, created)``.

    Pressing the button twice does not start a second one: while an
    investigation of the same run and the same items is still going, it is
    returned instead.
    """
    if run.project_id != project.id:
        raise RcaError("run_not_found", 404, "Run not found")
    settings = get_settings(db, project.id)
    if not settings.enabled:
        raise RcaError(
            "rca_disabled",
            409,
            "Root cause analysis is off for this project. A project Manager turns it on in Project settings.",
        )
    metric = (metric_name or settings.score_metric or "").strip()
    metrics = [str(m) for m in (run.metrics or [])]
    if metrics and metric not in metrics:
        raise RcaError(
            "metric_not_in_run",
            422,
            f"This run has no metric named '{metric}'. Choose one of: {', '.join(metrics)}.",
        )
    scope = "run"
    requested: list[str] = []
    if item_ids:
        requested = sorted({str(i) for i in item_ids if str(i).strip()})
        if len(requested) > MAX_REQUESTED_ITEMS:
            raise RcaError(
                "too_many_items", 422, f"Choose at most {MAX_REQUESTED_ITEMS} items, or analyze the whole run."
            )
        found = set(_run_item_ids(db, run.id, requested))
        missing = [i for i in requested if i not in found]
        if missing:
            raise RcaError("item_not_found", 404, f"These items are not in the run: {', '.join(missing[:5])}")
        scope = "items"

    # Lock the run's active investigations, so two clicks cannot both create one.
    db.execute(select(Run.id).where(Run.id == run.id).with_for_update())
    for existing in db.scalars(
        select(RcaInvestigation).where(
            RcaInvestigation.run_id == run.id,
            RcaInvestigation.status.in_(RCA_ACTIVE_STATUSES),
        )
    ):
        if existing.scope == scope and sorted(existing.requested_items or []) == requested and existing.metric_name == metric:
            return existing, False

    investigation = RcaInvestigation(
        project_id=project.id,
        run_id=run.id,
        created_by_user_id=user_id,
        created_at=now,
        scope=scope,
        requested_items=requested,
        interactive=scope == "items" and len(requested) <= INTERACTIVE_MAX_ITEMS,
        metric_name=metric,
        threshold=1.0 if scope == "items" else float(settings.threshold),
        status="queued",
        status_message="Waiting for the runner",
        settings={
            "session_minutes": int(settings.session_minutes),
            "max_items": int(settings.max_items),
            "instructions": settings.instructions or "",
            "settings_version": int(settings.version or 0),
        },
        run_name=(run.external_run_id or run.task or "")[:400],
        items_total=len(requested),
        items_done=0,
        items_failed=0,
        items_skipped=0,
        review_round=0,
        published_items=0,
        protected_items=0,
    )
    db.add(investigation)
    db.flush()
    db.add(_new_task(investigation, "prepare", None, now))
    return investigation, True


def _new_task(investigation: RcaInvestigation, kind: str, item_id: Optional[str], now: datetime) -> RcaTask:
    return RcaTask(
        investigation_id=investigation.id,
        project_id=investigation.project_id,
        kind=kind,
        item_id=item_id,
        status="queued",
        attempt=0,
        message="",
        error="",
        created_at=now,
    )


def cancel_investigation(
    db: Session, investigation: RcaInvestigation, *, user_id: Optional[str], now: datetime
) -> bool:
    """Stop an investigation. Queued tasks are dropped; the runner stops the running ones
    at its next heartbeat. Returns False when it had already ended."""
    if investigation.status in RCA_FINAL_STATUSES:
        return False
    db.execute(
        update(RcaTask)
        .where(RcaTask.investigation_id == investigation.id, RcaTask.status.in_(("queued", "running")))
        .values(status="canceled", finished_at=now)
        .execution_options(synchronize_session=False)
    )
    investigation.status = "canceled"
    investigation.status_message = "Canceled"
    investigation.canceled_by_user_id = user_id
    investigation.finished_at = now
    return True


# --------------------------------------------------------------------------- runner


def register_runner(
    db: Session, *, project_id: str, key: str, instance: str, name: str, info: dict[str, Any], now: datetime
) -> tuple[RcaRunner, bool]:
    """Register a runner process; a new instance gives the old one's tasks back."""
    runner = db.scalars(
        select(RcaRunner).where(RcaRunner.project_id == project_id).with_for_update()
    ).first()
    first = runner is None
    if runner is None:
        runner = RcaRunner(project_id=project_id, key=key, name=name, info=info, created_at=now)
        db.add(runner)
    previous = runner.instance_id
    runner.key = key
    runner.name = name
    runner.info = info
    runner.instance_id = instance
    runner.registered_at = now
    runner.last_heartbeat_at = now
    db.flush()
    if previous and previous != instance:
        _release_instance(db, project_id, previous, now, reason="The runner restarted")
    return runner, first


def registered_runner(db: Session, project_id: str, instance: str, *, lock: bool = False) -> RcaRunner:
    query = select(RcaRunner).where(RcaRunner.project_id == project_id)
    if lock:
        query = query.with_for_update()
    runner = db.scalars(query).first()
    if runner is None or runner.registered_at is None:
        raise RcaError("runner_not_registered", 409, "Register the runner first")
    if runner.instance_id != instance:
        raise RcaError(
            "instance_mismatch", 409, "Another runner process registered after this one; stop this process"
        )
    return runner


def runner_payload(runner: Optional[RcaRunner], *, now: datetime) -> Optional[dict[str, Any]]:
    if runner is None:
        return None
    seen = runner.last_heartbeat_at
    online = bool(seen and now - seen < timedelta(seconds=STALE_SECONDS))
    return {
        "key": runner.key,
        "name": runner.name,
        "info": runner.info or {},
        "online": online,
        "registered_at": to_api_timestamp(runner.registered_at),
        "last_heartbeat_at": to_api_timestamp(seen),
    }


def _release_instance(db: Session, project_id: str, instance: str, now: datetime, *, reason: str) -> None:
    tasks = db.scalars(
        select(RcaTask)
        .where(
            RcaTask.project_id == project_id,
            RcaTask.status == "running",
            RcaTask.lease_instance == instance,
        )
        .with_for_update()
    ).all()
    for task in tasks:
        _give_back(db, task, now, reason=reason)


def _give_back(db: Session, task: RcaTask, now: datetime, *, reason: str) -> None:
    """Return a task whose runner was lost: to the queue, or failed after the last attempt."""
    task.lease_instance = None
    task.heartbeat_at = None
    if task.attempt < MAX_ATTEMPTS:
        task.status = "queued"
        task.message = f"{reason}; the task will run again"
    else:
        task.status = "failed"
        task.error = f"{reason}, and the task had no attempts left"
        task.finished_at = now
    investigation = db.get(RcaInvestigation, task.investigation_id)
    if investigation is not None:
        _advance(db, investigation, now)


def sweep(db: Session, project_id: str, *, now: datetime) -> int:
    """Give back tasks whose runner went silent or that ran far past the session limit."""
    stale_before = now - timedelta(seconds=STALE_SECONDS)
    count = 0
    rows = db.scalars(
        select(RcaTask)
        .where(RcaTask.project_id == project_id, RcaTask.status == "running")
        .with_for_update(skip_locked=True)
    ).all()
    for task in rows:
        investigation = db.get(RcaInvestigation, task.investigation_id)
        minutes = int((investigation.settings or {}).get("session_minutes") or 45) if investigation else 45
        if task.kind == "review":
            minutes = max(minutes, 60)
        limit = timedelta(minutes=minutes + OVERRUN_GRACE_MINUTES)
        if task.heartbeat_at is None or task.heartbeat_at < stale_before:
            _give_back(db, task, now, reason="The runner stopped answering")
            count += 1
        elif task.claimed_at is not None and now - task.claimed_at > limit:
            _give_back(db, task, now, reason=f"The session ran past {minutes} minutes")
            count += 1
    return count


def claim(
    db: Session, runner: RcaRunner, *, instance: str, slots: int, now: datetime
) -> list[RcaTask]:
    """Give the runner up to ``slots`` queued tasks.

    Order: interactive investigations (a few chosen items) first, then the
    short prepare steps, then a rotation between investigations: the one
    with the fewest running tasks goes next, the older one on a tie. Nothing
    is given while the platform drains or the project has RCA switched off.
    """
    slots = max(0, min(int(slots), MAX_CLAIM_SLOTS))
    sweep(db, runner.project_id, now=now)
    if slots == 0 or is_draining(db) or not get_settings(db, runner.project_id).enabled:
        return []
    queued = db.execute(
        select(RcaTask, RcaInvestigation)
        .join(RcaInvestigation, RcaInvestigation.id == RcaTask.investigation_id)
        .where(
            RcaTask.project_id == runner.project_id,
            RcaTask.status == "queued",
            RcaInvestigation.status.in_(RCA_ACTIVE_STATUSES),
        )
        .order_by(RcaTask.created_at, RcaTask.id)
        .limit(500)
    ).all()
    if not queued:
        return []
    running: dict[str, int] = dict(
        db.execute(
            select(RcaTask.investigation_id, func.count(RcaTask.id))
            .where(RcaTask.project_id == runner.project_id, RcaTask.status == "running")
            .group_by(RcaTask.investigation_id)
        ).all()
    )
    pending = list(queued)
    given: list[RcaTask] = []
    while pending and len(given) < slots:
        best = min(
            pending,
            key=lambda pair: (
                0 if pair[1].interactive else 1,
                0 if pair[0].kind == "prepare" else 1,
                running.get(pair[1].id, 0),
                pair[1].created_at,
                pair[0].created_at,
                pair[0].id,
            ),
        )
        pending.remove(best)
        task, investigation = best
        won = db.execute(
            update(RcaTask)
            .where(RcaTask.id == task.id, RcaTask.status == "queued")
            .values(
                status="running",
                attempt=RcaTask.attempt + 1,
                lease_instance=instance,
                claimed_at=now,
                heartbeat_at=now,
                message="Started",
                error="",
            )
            .execution_options(synchronize_session=False)
        )
        if won.rowcount != 1:
            continue
        db.refresh(task)
        running[investigation.id] = running.get(investigation.id, 0) + 1
        if investigation.started_at is None:
            investigation.started_at = now
        if investigation.status == "queued":
            investigation.status = "preparing"
            investigation.status_message = "Reading the run"
        given.append(task)
    return given


def task_payload(db: Session, task: RcaTask) -> dict[str, Any]:
    """What the runner needs to do a task."""
    investigation = db.get(RcaInvestigation, task.investigation_id)
    assert investigation is not None
    settings = investigation.settings or {}
    payload: dict[str, Any] = {
        "id": task.id,
        "kind": task.kind,
        "attempt": task.attempt,
        "item_id": task.item_id,
        "investigation": {
            "id": investigation.id,
            "run_id": investigation.run_id,
            "run_name": investigation.run_name,
            "metric_name": investigation.metric_name,
            "threshold": investigation.threshold,
            "scope": investigation.scope,
            "items": list(investigation.requested_items or []),
            "items_total": investigation.items_total,
            "review_round": investigation.review_round,
        },
        "session_minutes": int(settings.get("session_minutes") or 45),
        "instructions": settings.get("instructions") or "",
    }
    if task.kind == "item" and isinstance(task.result, dict) and task.result.get("rework_note"):
        payload["rework_note"] = task.result["rework_note"]
    return payload


def heartbeat(
    db: Session, runner: RcaRunner, *, instance: str, tasks: dict[str, str], now: datetime
) -> dict[str, Any]:
    """Renew the leases the runner holds; say which tasks it must stop.

    ``tasks`` maps a task id to the runner's latest progress line for it.
    """
    runner.last_heartbeat_at = now
    stop: list[str] = []
    if tasks:
        rows = {
            row.id: row
            for row in db.scalars(
                select(RcaTask).where(RcaTask.id.in_(list(tasks))).with_for_update()
            )
        }
        for task_id, message in tasks.items():
            row = rows.get(task_id)
            if (
                row is None
                or row.project_id != runner.project_id
                or row.status != "running"
                or row.lease_instance != instance
            ):
                stop.append(task_id)
                continue
            row.heartbeat_at = now
            if message:
                row.message = str(message)[:500]
    sweep(db, runner.project_id, now=now)
    return {"stop": stop, "drain": is_draining(db)}


def running_task(
    db: Session, project_id: str, task_id: str, instance: str, *, lock: bool = True
) -> RcaTask:
    """A task this runner instance holds; anything else is refused."""
    query = select(RcaTask).where(RcaTask.id == task_id, RcaTask.project_id == project_id)
    if lock:
        query = query.with_for_update()
    task = db.scalars(query).first()
    if task is None:
        raise RcaError("task_not_found", 404, "Task not found")
    if task.status != "running" or task.lease_instance != instance:
        raise RcaError("task_not_held", 409, "This runner does not hold the task any more; stop working on it")
    return task


# --------------------------------------------------------------------------- artifacts


def put_artifact(db: Session, task: RcaTask, name: str, data: bytes, *, now: datetime) -> None:
    allowed = ARTIFACTS.get(task.kind, {})
    if name not in allowed:
        raise RcaError("artifact_not_allowed", 422, f"A {task.kind} task cannot upload '{name}'")
    if len(data) > ARTIFACT_MAX_BYTES:
        raise RcaError("artifact_too_large", 413, "The file is too large")
    compressed = zlib.compress(data, 6)
    row = db.get(RcaArtifact, (task.investigation_id, name))
    if row is None:
        row = RcaArtifact(investigation_id=task.investigation_id, name=name)
        db.add(row)
    row.content_type = allowed[name]
    row.data = compressed
    row.size = len(data)
    row.created_at = now


def read_artifact(db: Session, investigation_id: str, name: str) -> Optional[tuple[bytes, str]]:
    row = db.get(RcaArtifact, (investigation_id, name))
    if row is None:
        return None
    return zlib.decompress(row.data), row.content_type


def artifact_names(db: Session, investigation_id: str) -> list[dict[str, Any]]:
    return [
        {"name": name, "size": size}
        for name, size in db.execute(
            select(RcaArtifact.name, RcaArtifact.size)
            .where(RcaArtifact.investigation_id == investigation_id)
            .order_by(RcaArtifact.name)
        )
    ]


# --------------------------------------------------------------------------- results


def complete_task(
    db: Session, task: RcaTask, result: dict[str, Any], *, principal: Principal, now: datetime
) -> None:
    """Record a finished task and move its investigation on."""
    investigation = db.get(RcaInvestigation, task.investigation_id, with_for_update=True)
    assert investigation is not None
    if task.kind == "prepare":
        _complete_prepare(db, investigation, task, result, now)
    elif task.kind == "item":
        _complete_item(task, result)
    elif task.kind == "review":
        _complete_review(db, investigation, task, result, principal=principal, now=now)
        return
    _finish(task, now)
    _advance(db, investigation, now)


def _finish(task: RcaTask, now: datetime) -> None:
    task.status = "done"
    task.finished_at = now
    task.lease_instance = None
    task.message = "Done"


def _complete_prepare(
    db: Session, investigation: RcaInvestigation, task: RcaTask, result: dict[str, Any], now: datetime
) -> None:
    in_scope = [str(i) for i in (result.get("in_scope") or []) if str(i).strip()]
    run_name = str(result.get("run_name") or "")[:400]
    if run_name:
        investigation.run_name = run_name
    if investigation.scope == "items":
        wanted = list(investigation.requested_items or [])
    else:
        known = set(_run_item_ids(db, investigation.run_id, in_scope)) if in_scope else set()
        wanted = [i for i in in_scope if i in known]
    limit = int((investigation.settings or {}).get("max_items") or DEFAULTS["max_items"])
    chosen = wanted[:limit]
    investigation.items_total = len(chosen)
    investigation.items_skipped = max(0, len(wanted) - len(chosen))
    task.result = {
        "run_name": run_name,
        "in_scope": len(in_scope),
        "chosen": len(chosen),
    }
    for item_id in chosen:
        db.add(_new_task(investigation, "item", item_id, now))
    db.flush()
    if not chosen:
        investigation.status = "done"
        investigation.status_message = (
            "No item is at or under the threshold, so there is nothing to analyze"
        )
        investigation.finished_at = now
        return
    investigation.status = "running"
    investigation.status_message = f"Analyzing {len(chosen)} items"
    if investigation.items_skipped:
        investigation.status_message += (
            f"; {investigation.items_skipped} more items are over the limit of {limit} and were left out"
        )


def _complete_item(task: RcaTask, result: dict[str, Any]) -> None:
    entry = result.get("item")
    if not isinstance(entry, dict):
        raise RcaError("invalid_result", 422, "An item result needs the item's JSON in 'item'")
    if str(entry.get("item_id") or "") != task.item_id:
        raise RcaError("invalid_result", 422, "The result is for another item")
    task.result = {"item": entry}


def _complete_review(
    db: Session,
    investigation: RcaInvestigation,
    task: RcaTask,
    result: dict[str, Any],
    *,
    principal: Principal,
    now: datetime,
) -> None:
    rework = {
        str(k): str(v)[:2000]
        for k, v in (result.get("rework") or {}).items()
        if str(k).strip()
    } if isinstance(result.get("rework"), dict) else {}
    if rework and investigation.review_round < REVIEW_ROUNDS_MAX:
        redo = db.scalars(
            select(RcaTask)
            .where(
                RcaTask.investigation_id == investigation.id,
                RcaTask.kind == "item",
                RcaTask.item_id.in_(list(rework)),
            )
            .with_for_update()
        ).all()
        if redo:
            for item_task in redo:
                item_task.status = "queued"
                item_task.attempt = 0
                item_task.finished_at = None
                item_task.lease_instance = None
                item_task.error = ""
                item_task.message = "The review asked for this item to be done again"
                item_task.result = {"rework_note": rework.get(item_task.item_id, "")}
            _finish(task, now)
            task.result = {"rework": sorted(rework)}
            investigation.review_round += 1
            investigation.items_done -= len(redo)
            investigation.status = "running"
            investigation.status_message = f"The review sent {len(redo)} items back for another look"
            return
    if read_artifact(db, investigation.id, "report.json") is None:
        raise RcaError("missing_report", 422, "Upload report.json before you finish the review")
    _finish(task, now)
    render_error = str(result.get("render_error") or "").strip()[:2000]
    task.result = {"rework": sorted(rework), "rework_ignored": bool(rework), "render_error": render_error}
    db.flush()
    publish(db, investigation, principal=principal, now=now, render_error=render_error)


def fail_task(
    db: Session, task: RcaTask, *, error: str, retry: bool, now: datetime, released: bool = False
) -> None:
    """Record a failed task: back to the queue while attempts are left and ``retry`` is set.

    ``released`` means the runner gave the task back unfinished because it is
    shutting down (a deploy or a restart): the task goes back to the queue and
    the attempt is not counted, so deploys never use up an item's attempts.
    """
    task.lease_instance = None
    task.heartbeat_at = None
    if released:
        task.status = "queued"
        task.attempt = max(0, task.attempt - 1)
        task.message = "Given back when the runner stopped; it will run again"
        investigation = db.get(RcaInvestigation, task.investigation_id, with_for_update=True)
        if investigation is not None:
            _advance(db, investigation, now)
        return
    task.error = (error or "The task failed")[:4000]
    if retry and task.attempt < MAX_ATTEMPTS:
        task.status = "queued"
        task.message = "Failed; it will run again"
    else:
        task.status = "failed"
        task.finished_at = now
        task.message = "Failed"
    investigation = db.get(RcaInvestigation, task.investigation_id, with_for_update=True)
    if investigation is not None:
        _advance(db, investigation, now)


def _advance(db: Session, investigation: RcaInvestigation, now: datetime) -> None:
    """Move an investigation to its next step once its current tasks have ended."""
    if investigation.status in RCA_FINAL_STATUSES:
        return
    db.flush()
    counts: dict[tuple[str, str], int] = {
        (kind, status): n
        for kind, status, n in db.execute(
            select(RcaTask.kind, RcaTask.status, func.count(RcaTask.id))
            .where(RcaTask.investigation_id == investigation.id)
            .group_by(RcaTask.kind, RcaTask.status)
        )
    }

    def n(kind: str, *statuses: str) -> int:
        return sum(counts.get((kind, s), 0) for s in statuses)

    if n("prepare", "failed"):
        prepare = db.scalars(
            select(RcaTask).where(RcaTask.investigation_id == investigation.id, RcaTask.kind == "prepare")
        ).first()
        _end(investigation, "failed", f"The runner could not read the run: {prepare.error if prepare else ''}".strip(), now)
        return
    if n("prepare", "queued", "running"):
        return
    investigation.items_done = n("item", "done")
    investigation.items_failed = n("item", "failed")
    if investigation.status == "running" and not n("item", "queued", "running"):
        if not investigation.items_done:
            _end(investigation, "failed", "Every item failed. Open an item to see why.", now)
            return
        review = db.scalars(
            select(RcaTask).where(RcaTask.investigation_id == investigation.id, RcaTask.kind == "review")
        ).first()
        if review is None:
            db.add(_new_task(investigation, "review", None, now))
        else:
            review.status = "queued"
            review.attempt = 0
            review.finished_at = None
            review.error = ""
            review.message = ""
        investigation.status = "reviewing"
        investigation.status_message = "Reviewing all findings together"
        return
    if investigation.status == "reviewing" and n("review", "failed"):
        review = db.scalars(
            select(RcaTask).where(RcaTask.investigation_id == investigation.id, RcaTask.kind == "review")
        ).first()
        _end(investigation, "failed", f"The review failed: {review.error if review else ''}".strip(), now)


def _end(investigation: RcaInvestigation, status: str, message: str, now: datetime) -> None:
    investigation.status = status
    investigation.status_message = message[:2000]
    investigation.finished_at = now


# --------------------------------------------------------------------------- publication


def _issue_finding(issue: dict[str, Any]) -> str:
    """One readable finding text from the kit's issue fields."""
    parts = [str(issue.get("summary") or "").strip()]
    for label, key in (("Where", "where"), ("Why", "why")):
        value = str(issue.get(key) or "").strip()
        if value:
            parts.append(f"{label}: {value}")
    for key in ("findings", "reasoning"):
        value = issue.get(key)
        if isinstance(value, list):
            # The kit writes text; a session may write a list of bullets.
            value = "\n".join(f"- {str(v).strip()}" for v in value if str(v).strip())
        value = str(value or "").strip()
        if value:
            parts.append(value)
    passes = issue.get("affected_passes")
    if isinstance(passes, list) and passes:
        parts.append("Affected passes: " + ", ".join(str(p) for p in passes))
    return "\n\n".join(p for p in parts if p)[:10_000]


def report_issues(document: dict[str, Any]) -> dict[str, list[dict[str, Any]]]:
    """``item_id -> issues`` (qym's issue shape) from a standard-mode report."""
    out: dict[str, list[dict[str, Any]]] = {}
    for question in document.get("questions") or []:
        if not isinstance(question, dict):
            continue
        item_id = str(question.get("item_id") or "").strip()
        issues = []
        for issue in question.get("issues") or []:
            if not isinstance(issue, dict) or not str(issue.get("category") or "").strip():
                continue
            issues.append(
                {
                    "category": str(issue.get("category")).strip(),
                    "subcategory": str(issue.get("sub_category") or issue.get("subcategory") or "").strip(),
                    "finding": _issue_finding(issue),
                    "solution": str(issue.get("fix") or "").strip(),
                    "category_reason": str(issue.get("why") or "").strip()[:2000],
                }
            )
        if item_id and issues:
            out[item_id] = issues
    return out


def publish(
    db: Session, investigation: RcaInvestigation, *, principal: Principal, now: datetime, render_error: str = ""
) -> None:
    """Write the reviewed findings as the run's issues, then end the investigation.

    Uses the analyzer's save path, so an approved or human-written analysis is
    kept, every new analysis becomes a review candidate, and the run is locked
    the same way. Commits.
    """
    from qym_platform.api.analysis import _save_analysis_results
    from qym_platform.services.llm_analyzer import AnalysisResult

    raw = read_artifact(db, investigation.id, "report.json")
    document: dict[str, Any] = {}
    if raw is not None:
        try:
            document = json.loads(raw[0].decode("utf-8"))
        except (UnicodeDecodeError, ValueError):
            document = {}
    issues_by_item = report_issues(document if isinstance(document, dict) else {})
    run = db.get(Run, investigation.run_id)
    if run is None:
        _end(investigation, "failed", "The run was deleted before the findings could be saved", now)
        db.commit()
        return
    items = (
        db.scalars(
            select(RunItem)
            .where(RunItem.run_id == run.id, RunItem.item_id.in_(sorted(issues_by_item)))
            .order_by(RunItem.item_id)
        ).all()
        if issues_by_item
        else []
    )
    runner = db.scalars(select(RcaRunner).where(RcaRunner.project_id == investigation.project_id)).first()
    model = str(((runner.info or {}) if runner else {}).get("model") or "").strip()
    analyzer = f"RCA runner{f' ({model})' if model else ''}"
    metric = investigation.metric_name
    results = []
    targets = []
    for item in items:
        issues = issues_by_item.get(item.item_id) or []
        first = issues[0]
        results.append(
            AnalysisResult(
                item_id=item.item_id,
                metric_name=metric,
                root_cause=first["category"],
                root_cause_detail=first["subcategory"],
                root_cause_reason=first["finding"].split("\n\n", 1)[0][:2000],
                root_cause_note="",
                confidence=0.0,
                solution=first.get("solution") or "",
                root_cause_issues=issues,
                analyzer_model=analyzer,
            )
        )
        targets.append((item, metric))
    owner = db.get(User, investigation.created_by_user_id) if investigation.created_by_user_id else None
    actor = Principal(user=owner, auth_type="session") if owner is not None else principal
    # The analyzer's save path ends the open transaction; finish ours first.
    investigation.status_message = "Saving the findings"
    db.flush()
    published = protected = 0
    if results:
        payloads, _errors = _save_analysis_results(db, run, targets, results, actor)
        for payload in payloads:
            status = str(payload.get("persistence_status") or "")
            if status == "persisted":
                published += 1
            elif status.startswith("skipped_"):
                protected += 1
    investigation = db.get(RcaInvestigation, investigation.id)
    assert investigation is not None
    investigation.published_items = published
    investigation.protected_items = protected
    message = f"Done. {published} items have new issues to review."
    if protected:
        message += f" {protected} items were kept as they are, because a person approved or wrote their issues."
    if render_error:
        message += " The Excel and Markdown reports could not be made; the issues and report.json are complete."
    _end(investigation, "done", message, now)
    db.commit()


# --------------------------------------------------------------------------- views


def investigation_payload(
    db: Session, investigation: RcaInvestigation, *, tasks: bool = False
) -> dict[str, Any]:
    creator = db.get(User, investigation.created_by_user_id) if investigation.created_by_user_id else None
    payload: dict[str, Any] = {
        "id": investigation.id,
        "run_id": investigation.run_id,
        "run_name": investigation.run_name,
        "scope": investigation.scope,
        "items": list(investigation.requested_items or []),
        "interactive": investigation.interactive,
        "metric_name": investigation.metric_name,
        "threshold": investigation.threshold,
        "status": investigation.status,
        "status_message": investigation.status_message,
        "items_total": investigation.items_total,
        "items_done": investigation.items_done,
        "items_failed": investigation.items_failed,
        "items_skipped": investigation.items_skipped,
        "published_items": investigation.published_items,
        "protected_items": investigation.protected_items,
        "created_at": to_api_timestamp(investigation.created_at),
        "started_at": to_api_timestamp(investigation.started_at),
        "finished_at": to_api_timestamp(investigation.finished_at),
        "created_by": (creator.display_name or creator.email) if creator else None,
        "created_by_user_id": investigation.created_by_user_id,
        "files": [a for a in artifact_names(db, investigation.id) if a["name"] != "source_report.json"],
    }
    if tasks:
        payload["tasks"] = [
            {
                "id": t.id,
                "kind": t.kind,
                "item_id": t.item_id,
                "status": t.status,
                "attempt": t.attempt,
                "message": t.message,
                "error": t.error,
                "claimed_at": to_api_timestamp(t.claimed_at),
                "finished_at": to_api_timestamp(t.finished_at),
                "summary": _task_summary(t),
            }
            for t in db.scalars(
                select(RcaTask)
                .where(RcaTask.investigation_id == investigation.id)
                .order_by(RcaTask.created_at, RcaTask.kind, RcaTask.item_id)
            )
        ]
    return payload


def _task_summary(task: RcaTask) -> Optional[str]:
    """For a finished item: its categories, for the progress list."""
    if task.kind != "item" or task.status != "done" or not isinstance(task.result, dict):
        return None
    entry = task.result.get("item")
    if not isinstance(entry, dict):
        return None
    labels = [
        f"{i.get('category')} > {i.get('sub_category')}"
        for i in entry.get("issues") or []
        if isinstance(i, dict) and i.get("category")
    ]
    return "; ".join(labels) or "No issue found"


def done_item_results(db: Session, investigation_id: str) -> list[dict[str, Any]]:
    """Every finished item's JSON, for the review."""
    return [
        task.result["item"]
        for task in db.scalars(
            select(RcaTask)
            .where(
                RcaTask.investigation_id == investigation_id,
                RcaTask.kind == "item",
                RcaTask.status == "done",
            )
            .order_by(RcaTask.item_id)
        )
        if isinstance(task.result, dict) and isinstance(task.result.get("item"), dict)
    ]


def active_tasks(db: Session, *, project_ids: Optional[list[str]] = None) -> list[tuple[RcaTask, RcaInvestigation]]:
    """Queued and running tasks of active investigations, for the admin Work page."""
    query = (
        select(RcaTask, RcaInvestigation)
        .join(RcaInvestigation, RcaInvestigation.id == RcaTask.investigation_id)
        .where(RcaTask.status.in_(("queued", "running")), RcaInvestigation.status.in_(RCA_ACTIVE_STATUSES))
    )
    if project_ids is not None:
        query = query.where(RcaTask.project_id.in_(project_ids))
    return list(db.execute(query.order_by(RcaTask.created_at)).all())


def utcnow() -> datetime:
    return utc_now_naive()
