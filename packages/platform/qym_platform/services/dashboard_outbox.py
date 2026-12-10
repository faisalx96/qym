"""Capture source changes transactionally as bounded numeric snapshots."""

from __future__ import annotations

import hashlib
import math
from datetime import datetime
from typing import Any
from uuid import uuid4

from sqlalchemy import case, event, insert, or_, select, update
from sqlalchemy.orm import Session

from qym_platform.services.run_means import is_item_edit, is_metric_error

_installed = False
# Rows read (and change events inserted) per statement by a bulk source
# UPDATE/DELETE; bounds memory and IN-list size for runs with many items.
BULK_SNAPSHOT_CHUNK = 1000
NUMERIC_FIELDS = (
    "observed",
    "terminal",
    "success",
    "error",
    "retry_count",
    "latency_ms",
    "score",
    "started_at_ms",
    "is_last",
)


def _number(value):
    try:
        number = float(value)
        return number if math.isfinite(number) else None
    except (ValueError, TypeError):
        return None


_metric_execution_error = is_metric_error


EXECUTION_EVENT_TYPES = {
    "item_failed",
    "item_completed",
    "item_attempt_started",
    "item_attempt_finished",
}


def execution_event_numbers(event_type, payload):
    """Reduce legacy event evidence to immutable, deduplicated numeric facts."""
    payload = payload if isinstance(payload, dict) else {}

    def integer(value, default):
        try:
            return max(default, int(value or default))
        except (TypeError, ValueError, OverflowError):
            return default

    return {
        "item_id": str(payload.get("item_id") or ""),
        "pass_number": integer(payload.get("pass_number"), 1),
        "error": int(event_type == "item_failed"),
        "retry_count": max(
            integer(payload.get("retry_count"), 0),
            integer(payload.get("attempt_number"), 1) - 1,
        ),
    }


def projects_execution_event(event_type, payload):
    """Whether an item event is attempt evidence: a failure or retries."""
    if event_type not in EXECUTION_EVENT_TYPES:
        return False
    numbers = execution_event_numbers(event_type, payload)
    return bool(numbers["item_id"] and (numbers["error"] or numbers["retry_count"]))


def enqueue_inserted_events(connection, rows):
    """Project run events written by a Core insert, which skips flush hooks.

    Live ingest bulk-inserts events. Without this, an item pass that failed
    only through item_failed (no failed final attempt) reached the summaries
    only after a backfill, so task errors and execution success missed it.
    """
    from qym_platform.db.models import RunEvent

    enqueue_snapshots(
        connection,
        [
            snapshot(
                RunEvent(
                    run_id=row["run_id"],
                    event_id=row["event_id"],
                    type=row["type"],
                    payload=row["payload"],
                )
            )
            for row in rows
            if projects_execution_event(row["type"], row["payload"])
        ],
    )


def execution_event_query():
    """Read event identity and counters without fetching task outputs."""
    from qym_platform.db.models import RunEvent

    return select(
        RunEvent.id,
        RunEvent.run_id,
        RunEvent.event_id,
        RunEvent.sequence,
        RunEvent.type,
        RunEvent.payload["item_id"].as_string().label("item_id"),
        RunEvent.payload["pass_number"].as_string().label("pass_number"),
        RunEvent.payload["retry_count"].as_string().label("retry_count"),
        RunEvent.payload["attempt_number"].as_string().label("attempt_number"),
    ).where(RunEvent.type.in_(EXECUTION_EVENT_TYPES))


def execution_event_object(row):
    from qym_platform.db.models import RunEvent

    return RunEvent(
        id=row.id,
        run_id=row.run_id,
        event_id=row.event_id,
        sequence=row.sequence,
        type=row.type,
        payload={
            key: getattr(row, key)
            for key in ("item_id", "pass_number", "retry_count", "attempt_number")
        },
    )


def source_snapshot_query(model):
    """Select only the source fields ``snapshot`` reads, never large payloads.

    RunItem input, expected and output, and event payloads beyond their
    counters, can be large: a projection of the fields the outbox reads keeps
    bulk mutations and backfill scans small.
    """
    from qym_platform.db.models import (
        Run,
        RunEvent,
        RunItem,
        RunItemAttempt,
        RunItemPassScore,
        RunItemScore,
    )

    if model is RunEvent:
        return execution_event_query()
    if model is Run:
        return select(Run.id, Run.project_id, Run.deleted_at)
    if model not in (RunItem, RunItemAttempt, RunItemScore, RunItemPassScore):
        # Run-level sources (metric specs, approvals) only name their run.
        return select(model.id, model.run_id)
    columns = [model.id, model.run_id, model.item_id]
    if model is RunItem:
        columns.extend(
            (
                model.output.isnot(None).label("has_output"),
                model.error.isnot(None).label("has_error"),
                model.latency_ms,
                model.retry_count,
                model.item_metadata,
            )
        )
    elif model is RunItemAttempt:
        columns.extend(
            (
                model.pass_number,
                model.attempt_number,
                model.status,
                model.latency_ms,
                model.task_started_at_ms,
                model.is_last_attempt,
            )
        )
    else:
        columns.extend((model.metric_name, model.score_numeric, model.meta))
        if model is RunItemPassScore:
            columns.append(model.pass_number)
    return select(*columns)


def source_snapshot_object(model, row):
    """A transient source object holding the fields of ``source_snapshot_query``."""
    from qym_platform.db.models import RunEvent, RunItem

    if model is RunEvent:
        return execution_event_object(row)
    values = dict(row._mapping)
    if model is RunItem:
        # Preserve SQL NULL versus JSON null without materializing the output.
        values["output"] = True if values.pop("has_output") else None
        values["error"] = "error" if values.pop("has_error") else None
    return model(**values)


def _causes(value: Any, *, pass_score=False):
    from qym_platform.services.root_cause_categories import analysis_root_causes

    if not isinstance(value, dict):
        return []
    if pass_score:
        values = analysis_root_causes(value.get("root_cause_analysis") or {})
    else:
        # Preserve the existing runs-list distinct-cause rules exactly.
        values = {str(value.get("root_cause") or "").strip()}
        analyses = value.get("metric_analyses")
        for entry in (analyses.values() if isinstance(analyses, dict) else []):
            if isinstance(entry, dict):
                values.add(str(entry.get("root_cause") or "").strip())
    return sorted({hashlib.sha256(v.encode("utf-8")).hexdigest() for v in values if v})


def snapshot(obj, deleted=False):
    from qym_platform.db.models import (
        Run,
        RunEvent,
        RunItem,
        RunItemAttempt,
        RunItemPassScore,
        RunItemScore,
    )

    run_id = obj.id if isinstance(obj, Run) else obj.run_id
    data = {
        "partition_key": run_id,
        "record_key": run_id + ":run",
        "metric_key": "",
        "pass_number": 0,
        "record_kind": "run",
        "operation": "DELETE" if deleted else "UPSERT",
        "observed": 0,
        "terminal": 0,
        "success": 0,
        "error": 0,
        "retry_count": 0,
        "latency_ms": None,
        "score": None,
        "started_at_ms": None,
        "is_last": False,
    }
    causes = []
    if isinstance(obj, Run):
        data["project_key"] = obj.project_id
        if obj.deleted_at is not None:
            data["operation"] = "DELETE"
    elif isinstance(obj, RunEvent):
        numbers = execution_event_numbers(obj.type, obj.payload)
        data.update(
            # Keep the existing attempt record format. Non-final, latency-free
            # evidence cannot alter attempt timing or completion totals.
            record_kind="attempt",
            record_key=run_id + ":" + numbers["item_id"],
            metric_key="legacy_event:" + obj.event_id,
            pass_number=numbers["pass_number"],
            error=numbers["error"],
            retry_count=numbers["retry_count"],
        )
    elif isinstance(obj, (RunItem, RunItemScore, RunItemPassScore, RunItemAttempt)):
        data["record_key"] = run_id + ":" + obj.item_id
        if isinstance(obj, RunItem):
            data["_item_pk"] = obj.id
            data.update(
                record_kind="item",
                observed=1,
                error=int(obj.error is not None),
                terminal=int(obj.output is not None or obj.error is not None),
                success=int(obj.error is None),
                retry_count=int(obj.retry_count or 0),
                latency_ms=_number(obj.latency_ms),
            )
            causes = _causes(obj.item_metadata)
        elif isinstance(obj, RunItemAttempt):
            data.update(
                record_kind="attempt",
                metric_key=str(obj.attempt_number),
                pass_number=int(obj.pass_number),
                observed=1,
                error=int(
                    str(obj.status or "").strip().lower()
                    in {"error", "failed", "timeout"}
                ),
                terminal=int(bool(obj.is_last_attempt)),
                is_last=bool(obj.is_last_attempt),
                retry_count=max(0, int(obj.attempt_number or 1) - 1),
                latency_ms=_number(obj.latency_ms),
                started_at_ms=_number(obj.task_started_at_ms),
            )
        else:
            data.update(
                record_kind=(
                    "pass_score" if isinstance(obj, RunItemPassScore) else "score"
                ),
                metric_key=obj.metric_name,
                error=int(_metric_execution_error(obj.meta)),
                score=_number(obj.score_numeric),
                # A reviewer's score: it stands even on a pass whose task
                # failed (services/run_means.py, lower-is-better means).
                success=int(
                    isinstance(obj.meta, dict)
                    and str(obj.meta.get("modified") or "").lower() == "true"
                ),
                # A repeat item's reviewer value (update_metric without a
                # pass): means keep it instead of re-reducing its passes.
                terminal=int(isinstance(obj, RunItemScore) and is_item_edit(obj.meta)),
            )
            if isinstance(obj, RunItemPassScore):
                data["pass_number"] = int(obj.pass_number)
                causes = _causes(obj.meta, pass_score=True)
    if data["record_kind"] == "run" and not isinstance(obj, Run):
        data["operation"] = "UPSERT"
    return data, ([] if deleted else causes)


def _identity(data):
    """The projection identity of a snapshot (dashboard_record_state's unique key)."""
    return (
        data.get("record_key"),
        data.get("metric_key", ""),
        data.get("record_kind"),
        data.get("pass_number", 0),
    )


def _with_left_identities(before, after):
    """An update's new snapshots, preceded by a DELETE of each identity it left.

    A pass number is part of a record's identity: renumbering passes (a pass
    deletion) moves rows to other identities. Without the DELETE the old
    identity stayed present, so the summaries kept the deleted pass's numbers
    under a pass that no longer has data (fake pass rows in the runs list).
    """
    current = {_identity(data) for data, _ in after}
    left = [(data, causes) for data, causes in before if _identity(data) not in current]
    return left + after


def _left_identity(obj):
    """The DELETE snapshot of the identity a modified source row moves away from."""
    from sqlalchemy import inspect

    from qym_platform.db.models import RunEvent, RunItemAttempt, RunItemPassScore

    attrs = inspect(obj).attrs
    if isinstance(obj, RunEvent):
        old = attrs.payload.history.deleted
        if not old or not projects_execution_event(obj.type, old[0]):
            return None
        before, _ = snapshot(
            RunEvent(
                id=obj.id,
                run_id=obj.run_id,
                event_id=obj.event_id,
                sequence=obj.sequence,
                type=obj.type,
                payload=old[0],
            ),
            deleted=True,
        )
    elif isinstance(obj, (RunItemAttempt, RunItemPassScore)):
        old = attrs.pass_number.history.deleted
        if not old or old[0] is None:
            return None
        before, _ = snapshot(obj, deleted=True)
        before["pass_number"] = int(old[0])
    else:
        return None
    if _identity(before) == _identity(snapshot(obj)[0]):
        return None
    return before, []


def _upsert_partition(connection, run_id, project_id, version, now, *, fresh=False):
    from qym_platform.db.dashboard_models import DashboardPartitionState
    from sqlalchemy.dialects.postgresql import insert as pg_insert
    from sqlalchemy.dialects.sqlite import insert as sqlite_insert

    table = DashboardPartitionState.__table__
    factory = pg_insert if connection.dialect.name == "postgresql" else sqlite_insert
    statement = factory(table).values(
        partition_key=run_id,
        project_key=project_id,
        last_enqueued_version=version,
        last_applied_version=0,
        oldest_pending_event=now,
        queue_state="pending",
        backfill_complete=fresh,
        backfill_kind="item",
        backfill_cursor=0,
        retry_count=0,
        updated_at=now,
    )
    connection.execute(
        statement.on_conflict_do_update(
            index_elements=[table.c.partition_key],
            set_={
                "last_enqueued_version": case(
                    (table.c.last_enqueued_version < version, version),
                    else_=table.c.last_enqueued_version,
                ),
                "oldest_pending_event": case(
                    (table.c.oldest_pending_event.is_(None), now),
                    else_=table.c.oldest_pending_event,
                ),
                "queue_state": case(
                    # A deleted run stays parked across source changes. The
                    # worker detects restoration from the current Run row.
                    (table.c.queue_state == "deleted", "deleted"),
                    (table.c.queue_state == "repair_required", "repair_required"),
                    else_="pending",
                ),
                "updated_at": now,
            },
        )
    )


def enqueue_snapshots(connection, snapshots, *, fresh_runs=()):
    from qym_platform.db.dashboard_models import (
        DashboardChangeEvent,
        DashboardEventCause,
    )
    from qym_platform.db.models import Run, RunItem

    if not snapshots:
        return
    run_ids = {
        data["partition_key"] for data, _ in snapshots if not data.get("project_key")
    }
    projects = (
        dict(
            connection.execute(
                select(Run.id, Run.project_id).where(Run.id.in_(run_ids))
            ).all()
        )
        if run_ids
        else {}
    )
    item_ids = [
        data["_item_pk"] for data, _ in snapshots if data.get("_item_pk") is not None
    ]
    # SQL JSON null and SQL NULL have different completion semantics in the
    # legacy endpoint. Read only the scalar predicate after the source flush.
    terminal = (
        dict(
            connection.execute(
                select(
                    RunItem.id,
                    or_(RunItem.output.isnot(None), RunItem.error.isnot(None)),
                ).where(RunItem.id.in_(item_ids))
            ).all()
        )
        if item_ids
        else {}
    )
    now = datetime.utcnow()
    rows, cause_lists = [], []
    for data, causes in snapshots:
        data = {
            "metric_key": "",
            "pass_number": 0,
            "operation": "UPSERT",
            **dict.fromkeys(
                ("observed", "terminal", "success", "error", "retry_count"), 0
            ),
            "latency_ms": None,
            "score": None,
            "started_at_ms": None,
            "is_last": False,
            **data,
        }
        item_pk = data.pop("_item_pk", None)
        if item_pk in terminal:
            data["terminal"] = int(terminal[item_pk])
        project = data.get("project_key") or projects.get(data["partition_key"])
        if not project:
            continue
        data.update(project_key=project, created_at=now, event_id=str(uuid4()))
        rows.append(data)
        cause_lists.append(causes)
    if not rows:
        return
    versions_by_id = dict(
        connection.execute(
            insert(DashboardChangeEvent).returning(
                DashboardChangeEvent.event_id, DashboardChangeEvent.source_version
            ),
            rows,
        ).all()
    )
    versions = [versions_by_id[row["event_id"]] for row in rows]
    cause_rows = [
        {"source_version": version, "cause_key": key}
        for version, keys in zip(versions, cause_lists)
        for key in keys
    ]
    if cause_rows:
        connection.execute(insert(DashboardEventCause), cause_rows)
    latest = {}
    for row, version in zip(rows, versions):
        prior = latest.get(row["partition_key"])
        if prior is None or version > prior[1]:
            latest[row["partition_key"]] = (row["project_key"], version)
    for run_id, (project, version) in sorted(latest.items()):
        _upsert_partition(
            connection, run_id, project, version, now, fresh=run_id in fresh_runs
        )


def _source_types():
    from qym_platform.db.models import (
        Approval,
        Run,
        RunEvent,
        RunItem,
        RunItemAttempt,
        RunItemPassScore,
        RunItemScore,
        RunMetricSpec,
    )

    return (
        Run,
        RunEvent,
        RunItem,
        RunItemScore,
        RunItemPassScore,
        RunItemAttempt,
        RunMetricSpec,
        Approval,
    )


def _before_flush(session, flush_context, instances):
    if session.info.get("dashboard_projection_worker"):
        return
    source = _source_types()
    pending = []
    # Session.new/deleted build IdentitySets on each access. Cache them once;
    # membership checks inside a large flush must stay linear overall.
    new, deleted = session.new, session.deleted
    changed = new.union(session.dirty).union(deleted)
    from qym_platform.db.models import RunEvent

    from qym_platform.db.models import (
        DatasetAlias,
        DatasetVersion,
        EvalExperimentJob,
        Run,
        User,
    )
    from sqlalchemy import inspect

    status_changes = set()
    left = []
    for obj in changed:
        if isinstance(obj, source) and obj not in new and obj not in deleted:
            moved = _left_identity(obj)
            if moved is not None:
                left.append(moved)
        if isinstance(obj, RunEvent):
            # Events project only as attempt evidence (as at ingest): a
            # rewritten run_started or a clean item event has no record.
            if not projects_execution_event(obj.type, obj.payload):
                continue
        if isinstance(obj, source) and (
            obj in new
            or obj in deleted
            or session.is_modified(obj, include_collections=False)
        ):
            pending.append((obj, obj in deleted, obj in new))
            if isinstance(obj, Run) and obj not in new and obj not in deleted:
                attrs = inspect(obj).attrs
                if (
                    attrs.status.history.has_changes()
                    or attrs.status_reason.history.has_changes()
                ):
                    status_changes.add(obj.id)
    session.info["dashboard_source_changes"] = pending
    session.info["dashboard_left_identities"] = left
    session.info["dashboard_run_status_changes"] = status_changes

    users, versions, jobs = set(), set(), set()
    for obj in changed:
        if (
            obj not in new
            and obj not in deleted
            and not session.is_modified(obj, include_collections=False)
        ):
            continue
        if isinstance(obj, User) and obj not in new:
            users.add(obj.id)
        elif isinstance(obj, DatasetVersion):
            versions.add(obj.id)
        elif isinstance(obj, DatasetAlias):
            versions.add(obj.dataset_version_id)
            versions.update(inspect(obj).attrs.dataset_version_id.history.deleted)
        elif isinstance(obj, EvalExperimentJob) and obj not in new:
            # The service reports versioning when the job finishes, usually
            # after its run was published; republish the run's descriptor.
            attrs = inspect(obj).attrs
            if (
                attrs.remote_versioning.history.has_changes()
                or attrs.remote_result.history.has_changes()
                or _enters_or_leaves_cancelling(attrs.status.history)
            ):
                jobs.add(obj.id)
    session.info["dashboard_dimension_changes"] = (users, versions, jobs)


def _enters_or_leaves_cancelling(history):
    """A job status change into or out of ``CANCELLING`` ("Stopping…" runs)."""
    from qym_platform.db.models import EvalJobStatus

    return any(
        value == EvalJobStatus.CANCELLING
        for value in (*(history.added or ()), *(history.deleted or ()))
    )


def _run_descriptor_snapshots(rows):
    """Run-level UPSERTs that republish each run's descriptor (no numbers)."""
    return [
        (
            dict(
                partition_key=run_id,
                project_key=project,
                record_key=run_id + ":run",
                record_kind="run",
                operation="UPSERT",
            ),
            [],
        )
        for run_id, project in rows
    ]


def enqueue_job_run_refresh(session, job_ids):
    """Republish the runs of evaluation jobs changed by a bulk ``UPDATE``.

    Guarded job updates (``eval_experiments.cancel_job``) bypass the flush
    hooks; without this a run whose job a user is cancelling would not show
    "Stopping…" in the runs list until something else touched the run.
    """
    from qym_platform.db.models import Run

    ids = sorted({job_id for job_id in job_ids if job_id})
    if not ids or session.info.get("dashboard_projection_worker"):
        return
    connection = session.connection()
    rows = connection.execute(
        select(Run.id, Run.project_id).where(Run.experiment_job_id.in_(ids))
    ).all()
    if rows:
        enqueue_snapshots(connection, _run_descriptor_snapshots(rows))


def _after_flush(session, flush_context):
    if session.info.get("dashboard_projection_worker"):
        return
    from qym_platform.db.models import Approval, Run, RunDataset

    pending = session.info.pop("dashboard_source_changes", [])
    left = session.info.pop("dashboard_left_identities", [])
    users, versions, jobs = session.info.pop(
        "dashboard_dimension_changes", (set(), set(), set())
    )
    dimensions = []
    if users or versions or jobs:
        query = select(Run.id, Run.project_id).where(
            or_(
                Run.owner_user_id.in_(users),
                Run.id.in_(
                    select(Approval.run_id).where(
                        Approval.decision_by_user_id.in_(users)
                    )
                ),
                Run.dataset_version_id.in_(versions),
                # Union runs: any entry whose version's aliases moved.
                Run.id.in_(
                    select(RunDataset.run_id).where(
                        RunDataset.dataset_version_id.in_(versions)
                    )
                ),
                Run.experiment_job_id.in_(jobs),
            )
        )
        dimensions = _run_descriptor_snapshots(session.connection().execute(query))
    if pending or dimensions or left:
        enqueue_snapshots(
            session.connection(),
            _with_left_identities(
                left, [snapshot(obj, deleted) for obj, deleted, _ in pending]
            )
            + dimensions,
            fresh_runs={
                obj.id for obj, _, fresh in pending if fresh and isinstance(obj, Run)
            },
        )
    new_live = {
        obj.id
        for obj, deleted, fresh in pending
        if fresh and not deleted and _is_live_run(obj)
    }
    if new_live:
        session.info.setdefault(NEW_LIVE_RUNS, set()).update(new_live)
    publish_run_status(
        session.connection(), session.info.pop("dashboard_run_status_changes", ())
    )


LIVE_RUN_STATUSES = ("RUNNING", "PENDING")
# session.info key: live runs inserted by this transaction, listed at commit.
NEW_LIVE_RUNS = "dashboard_new_live_runs"


def _is_live_run(obj):
    from qym_platform.db.models import Run

    return (
        isinstance(obj, Run)
        and str(getattr(obj.status, "value", obj.status) or "") in LIVE_RUN_STATUSES
    )


def _before_commit(session):
    """List the live runs this transaction inserted before it commits.

    See ``dashboard_summaries.publish_new_live_runs``. A live run added since
    the last flush is flushed first (the flush ``commit`` runs next anyway);
    other commits are left as they were. An id left by a rolled-back insert is
    a no-op: its run does not exist.
    """
    if session.info.get("dashboard_projection_worker"):
        return
    if any(_is_live_run(obj) for obj in session.new):
        session.flush()
    run_ids = session.info.pop(NEW_LIVE_RUNS, None)
    if run_ids:
        from qym_platform.services.dashboard_summaries import publish_new_live_runs

        publish_new_live_runs(session, run_ids)


def publish_run_status(connection, run_ids):
    """Mirror a run's workflow status into its published list row at once.

    ``Run.status`` moves synchronously (final event, lease timeout, force
    stop, a cancelled job), but the runs list and overview read the published
    dimension row, which the summary worker republishes later, after every
    pending event of the run (and, for a terminal run, its whole backfill).
    Until then the list said RUNNING while the run page said COMPLETED. Like
    a review decision (``api.runs._publish_dashboard_review_state``), the
    status is written to the row here, in the source transaction, after
    ``enqueue_snapshots`` locked the partition row the worker serializes on;
    the worker publishes the same value later. The status is a cheap, exact
    dimension: the numbers keep their last publication.
    """
    from qym_platform.db.dashboard_models import DashboardRunDimension as Dimension
    from qym_platform.db.models import EvalExperimentJob, EvalJobStatus, Run

    ids = sorted(set(run_ids))
    if not ids:
        return
    runs = {
        run_id: (str(getattr(status, "value", status) or ""), reason, job_id)
        for run_id, status, reason, job_id in connection.execute(
            select(Run.id, Run.status, Run.status_reason, Run.experiment_job_id).where(
                Run.id.in_(ids)
            )
        )
    }
    rows = connection.execute(
        select(Dimension.run_key, Dimension.status, Dimension.descriptor)
        .where(Dimension.run_key.in_(list(runs)))
        .with_for_update()
    ).all()
    if not rows:
        return
    # A user cancelled the run's job; it stops once the Evaluation Service
    # confirms (the runs list shows "Stopping…" meanwhile).
    live_jobs = {
        job_id
        for status, _, job_id in runs.values()
        if job_id and status in LIVE_RUN_STATUSES
    }
    cancelling = (
        set(
            connection.execute(
                select(EvalExperimentJob.id).where(
                    EvalExperimentJob.id.in_(live_jobs),
                    EvalExperimentJob.status == EvalJobStatus.CANCELLING,
                )
            ).scalars()
        )
        if live_jobs
        else set()
    )
    for run_key, published, descriptor in rows:
        status, reason, job_id = runs[run_key]
        fields = {
            "status": status,
            "status_reason": reason,
            "stop_requested": bool(
                status in LIVE_RUN_STATUSES and job_id and job_id in cancelling
            ),
        }
        descriptor = descriptor or {}
        if published == status and all(
            descriptor.get(key) == value for key, value in fields.items()
        ):
            continue
        connection.execute(
            update(Dimension.__table__)
            .where(Dimension.run_key == run_key)
            .values(status=status, descriptor={**descriptor, **fields})
        )


def _bulk_source_mutation(state):
    if not (state.is_update or state.is_delete) or state.session.info.get(
        "dashboard_projection_worker"
    ):
        return
    mapper = state.bind_mapper
    if mapper is None or mapper.class_ not in _source_types():
        return
    from qym_platform.db.models import Run, RunEvent

    model = mapper.class_
    session = state.session
    where = state.statement.whereclause
    fields = source_snapshot_query(model)
    matched = fields.with_only_columns(model.id)
    if where is not None:
        matched = matched.where(where)
    # Lock the affected rows by primary key only, then read the snapshot
    # fields in bounded chunks: a run's bulk delete or retention never loads
    # every row's input/output JSON (or ORM identity) into memory.
    ids = list(session.execute(matched.with_for_update()).scalars())
    if not ids:
        return

    def snapshots(deleted):
        found = []
        for start in range(0, len(ids), BULK_SNAPSHOT_CHUNK):
            chunk = ids[start : start + BULK_SNAPSHOT_CHUNK]
            for row in session.execute(fields.where(model.id.in_(chunk))):
                obj = source_snapshot_object(model, row)
                # Events project only as attempt evidence (as at ingest).
                if model is RunEvent and not projects_execution_event(
                    obj.type, obj.payload
                ):
                    continue
                found.append(snapshot(obj, deleted))
        return found

    changes = snapshots(True)
    result = state.invoke_statement()
    if state.is_update:
        session.expire_all()
        changes = _with_left_identities(changes, snapshots(False))
    connection = session.connection()
    for start in range(0, len(changes), BULK_SNAPSHOT_CHUNK):
        enqueue_snapshots(connection, changes[start : start + BULK_SNAPSHOT_CHUNK])
    if state.is_update and model is Run:
        # A guarded bulk stop (eval_experiments.stop_linked_run): publish the
        # new status now, like the ORM path does.
        for start in range(0, len(ids), BULK_SNAPSHOT_CHUNK):
            publish_run_status(connection, ids[start : start + BULK_SNAPSHOT_CHUNK])
    return result


def install_dashboard_outbox_hooks():
    global _installed
    if _installed:
        return
    event.listen(Session, "before_flush", _before_flush)
    event.listen(Session, "after_flush_postexec", _after_flush)
    event.listen(Session, "do_orm_execute", _bulk_source_mutation, retval=True)
    event.listen(Session, "before_commit", _before_commit)
    _installed = True
