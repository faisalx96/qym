"""Incremental numeric dashboard projection, repair and resumable backfill."""

from __future__ import annotations

import bisect
import hashlib
import json
import time
import math
import threading
from collections import OrderedDict, defaultdict
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from sqlalchemy.exc import OperationalError

from qym_platform.db.dashboard_models import DashboardBucketRollup as Bucket
from qym_platform.db.dashboard_models import DashboardChangeEvent as Change
from qym_platform.db.dashboard_models import DashboardDeadLetter as DeadLetter
from qym_platform.db.dashboard_models import DashboardEventCause as EventCause
from qym_platform.db.dashboard_models import DashboardHistogram as Histogram
from qym_platform.db.dashboard_models import DashboardPartitionState as Partition
from qym_platform.db.dashboard_models import DashboardRecordCause as RecordCause
from qym_platform.db.dashboard_models import DashboardRecordState as Record
from qym_platform.db.dashboard_models import DashboardRunDimension as Dimension
from qym_platform.db.dashboard_models import DashboardRunSummary as Summary
from qym_platform.services.dashboard_outbox import (
    NUMERIC_FIELDS,
    _upsert_partition,
    enqueue_snapshots,
    snapshot,
    execution_event_numbers,
    source_snapshot_object,
    source_snapshot_query,
)
from qym_platform.services.ingest_completeness import runs_list_ingest_flag
from qym_platform.services.run_lifecycle import is_run_stop_requested
from qym_platform.services.run_datasets import entries_by_run
from qym_platform.services.metric_semantics import declared_direction, primary_metric
from qym_platform.services.run_means import (
    MetricTotals,
    apply_repeat_pass_errors,
    errors_left_out,
    execution_outcomes,
    mean_task_errors,
    metric_mean_fields,
    run_metric_mean,
)
from sqlalchemy import and_, case, delete, func, insert, or_, select, tuple_, update
from sqlalchemy.orm import Session, aliased
from qym_platform.log import get_logger

logger = get_logger(__name__)

MAX_LATE_EVENT_AGE = timedelta(days=30)
MAX_EVENT_ATTEMPTS = 5
HISTOGRAM_VERSION = 1
LATENCY_EDGES = (0.0, 1.0, 10.0, 100.0, 1000.0, 10000.0, 60000.0)
SCORE_EDGES = tuple(i / 10 for i in range(11))


def _finite_positive(value):
    try:
        return float(value or 0) > 0
    except (TypeError, ValueError):
        return False


def _config_group_key(config):
    def normalize(value):
        if isinstance(value, float):
            return (
                int(value)
                if math.isfinite(value) and value.is_integer()
                else value if math.isfinite(value) else None
            )
        if isinstance(value, list):
            return [normalize(child) for child in value]
        if isinstance(value, dict):
            return {key: normalize(child) for key, child in value.items()}
        return value

    entries = sorted(
        (key, normalize(value))
        for key, value in config.items()
        if key not in {"run_name", "resume_from", "cli_invocation"}
    )
    if not entries:
        return None
    return hashlib.sha256(
        json.dumps(
            entries, separators=(",", ":"), ensure_ascii=False, default=str
        ).encode()
    ).hexdigest()


def _upsert_ignore(db, model, values, keys):
    from sqlalchemy.dialects.postgresql import insert as pg_insert
    from sqlalchemy.dialects.sqlite import insert as sqlite_insert

    factory = pg_insert if db.bind.dialect.name == "postgresql" else sqlite_insert
    db.execute(
        factory(model).values(**values).on_conflict_do_nothing(index_elements=keys)
    )


def _zero_numbers():
    return {
        name: 0
        for name in (
            "count",
            "terminal_count",
            "success_count",
            "error_count",
            "retry_sum",
            "latency_count",
            "latency_sum",
            "latency_sum_squares",
            "score_count",
            "score_sum",
            "score_sum_squares",
        )
    }


def _contribution(record, present=None):
    values = _zero_numbers()
    if record is None or not (record.present if present is None else present):
        return values
    if record.record_kind == "item":
        values.update(
            count=record.observed,
            terminal_count=record.terminal,
            success_count=record.success,
            error_count=record.error,
            retry_sum=record.retry_count,
        )
        if record.latency_ms is not None:
            values.update(
                latency_count=1,
                latency_sum=record.latency_ms,
                latency_sum_squares=record.latency_ms**2,
            )
    elif record.record_kind == "score" and record.score is not None:
        values.update(
            score_count=1, score_sum=record.score, score_sum_squares=record.score**2
        )
    return values


def _hour(value):
    value = value or datetime.utcnow()
    return int(value.replace(tzinfo=timezone.utc).timestamp()) // 3600 * 3600


def _bucket_keys(project, hour):
    return sorted(
        [(project, "all", hour, "hour"), (project, "all", hour // 86400 * 86400, "day")]
    )


# PostgreSQL: a row lock that was not free (55P03, also the ``lock_timeout``
# cancel) or a deadlock the server resolved against us (40P01).
_LOCK_BUSY_CODES = frozenset({"55P03", "40P01"})


class RowBusy(Exception):
    """A row the live rebuild needs is held by another transaction.

    Raised when ``FOR UPDATE SKIP LOCKED`` returns no row. Unlike ``NOWAIT``,
    a skipped row is not a server error, so PostgreSQL writes nothing to its log.
    """


def is_lock_busy(exc: BaseException) -> bool:
    """Whether ``exc`` means a row we wanted was held by another transaction.

    Such a failure is not an error of ours: the work is retried on a later
    tick. psycopg2 exposes the SQLSTATE as ``pgcode``, psycopg 3 as ``sqlstate``.
    """
    if isinstance(exc, RowBusy):
        return True
    if not isinstance(exc, OperationalError):
        return False
    orig = getattr(exc, "orig", None)
    code = getattr(orig, "pgcode", None) or getattr(orig, "sqlstate", None)
    return code in _LOCK_BUSY_CODES


def _lock_buckets(db, project, hours, *, skip_locked=False):
    """Take shared bucket locks in one order, including timestamp corrections.

    ``skip_locked`` (PostgreSQL) raises ``RowBusy`` at once instead of waiting
    up to ``lock_timeout`` when another transaction holds a bucket. It uses
    ``SKIP LOCKED``, not ``NOWAIT``, so a busy bucket puts no ERROR in the
    server log. SQLite ignores row locks.
    """
    for key in sorted({key for hour in hours for key in _bucket_keys(project, hour)}):
        identity = dict(
            zip(("project_key", "slice_key", "bucket_key", "granularity"), key)
        )
        _upsert_ignore(db, Bucket, identity, list(identity))
        locked = db.scalar(
            select(Bucket)
            .where(*(getattr(Bucket, k) == v for k, v in identity.items()))
            .with_for_update(skip_locked=skip_locked)
        )
        if skip_locked and locked is None:
            raise RowBusy(f"dashboard bucket {key} is held by another transaction")


def _apply_numbers(db, model, identity, delta, version):
    batch = db.info.get("dashboard_numeric_batch")
    if batch is not None:
        key = (model, tuple(sorted(identity.items())))
        entry = batch["deltas"].setdefault(
            key, {"numbers": _zero_numbers(), "version": 0}
        )
        for name, value in delta.items():
            entry["numbers"][name] += value
        entry["version"] = max(entry["version"], version)
        return
    table = model.__table__
    filters = [getattr(model, key) == value for key, value in identity.items()]
    _upsert_ignore(db, model, identity, [column.name for column in table.primary_key])
    changes = {name: getattr(model, name) + value for name, value in delta.items()}
    changes.update(
        applied_source_version=case(
            (model.applied_source_version < version, version),
            else_=model.applied_source_version,
        ),
        updated_at=datetime.utcnow(),
    )
    db.execute(update(model).where(*filters).values(**changes))


def _histogram_delta(db, identity, kind, value, delta):
    if value is None or not delta:
        return
    edges = LATENCY_EDGES if kind == "latency" else SCORE_EDGES
    values = {
        **identity,
        "definition_version": HISTOGRAM_VERSION,
        "value_kind": kind,
        "bucket_index": bisect.bisect_right(edges, value) - 1,
    }
    batch = db.info.get("dashboard_numeric_batch")
    if batch is not None:
        batch["histograms"][tuple(sorted(values.items()))] += delta
        return
    _upsert_ignore(db, Histogram, values, list(values))
    db.execute(
        update(Histogram)
        .where(*(getattr(Histogram, k) == v for k, v in values.items()))
        .values(count=Histogram.count + delta)
    )


def _apply_bucket_record(db, record, contribution, sign, version):
    for project, slice_key, bucket_key, granularity in _bucket_keys(
        record.project_key, record.bucket_key
    ):
        identity = dict(
            project_key=project,
            slice_key=slice_key,
            bucket_key=bucket_key,
            granularity=granularity,
        )
        _apply_numbers(
            db,
            Bucket,
            identity,
            {key: sign * value for key, value in contribution.items()},
            version,
        )
        kind = (
            "latency"
            if record.record_kind == "item"
            else "score" if record.record_kind == "score" else None
        )
        if kind:
            value = record.latency_ms if kind == "latency" else record.score
            _histogram_delta(db, identity, kind, value, sign)
            if sign < 0 and value is not None:
                batch = db.info.get("dashboard_numeric_batch")
                if batch is not None:
                    batch["invalidated"][tuple(sorted(identity.items()))][kind].add(
                        value
                    )
                    continue
                lo, hi = getattr(Bucket, kind + "_min"), getattr(Bucket, kind + "_max")
                db.execute(
                    update(Bucket)
                    .where(
                        *(getattr(Bucket, k) == v for k, v in identity.items()),
                        or_(lo == value, hi == value),
                    )
                    .values(extrema_state="dirty_known", dirty_since_version=version)
                )


def _publish_event(db, event, now):
    batch = db.info.get("dashboard_numeric_batch")
    if batch is not None:
        batch["published_versions"].add(event.source_version)
    else:
        event.published_at = now


def apply_event(db: Session, event: Change, *, now=None):
    """Apply one versioned numeric snapshot transactionally; return whether new."""
    db.info["dashboard_projection_worker"] = True
    now = now or datetime.utcnow()
    if event.operation not in {"UPSERT", "DELETE"} or event.record_kind not in {
        "run",
        "item",
        "score",
        "pass_score",
        "attempt",
    }:
        raise ValueError("Unknown dashboard event operation or record kind")
    for name in ("latency_ms", "score", "started_at_ms"):
        value = getattr(event, name)
        if value is not None and not math.isfinite(value):
            raise ValueError("Non-finite dashboard event " + name)
    for name in ("observed", "terminal", "success", "error", "retry_count"):
        if getattr(event, name) < 0:
            raise ValueError("Negative dashboard event " + name)
    if event.created_at and event.created_at < now - MAX_LATE_EVENT_AGE:
        _upsert_ignore(
            db,
            DeadLetter,
            dict(
                event_id=event.event_id,
                project_key=event.project_key,
                partition_key=event.partition_key,
                source_version=event.source_version,
                error="Event exceeds MAX_LATE_EVENT_AGE; explicit backfill required",
            ),
            ["event_id"],
        )
        _publish_event(db, event, now)
        partition = db.get(Partition, event.partition_key)
        if partition:
            partition.queue_state = "repair_required"
            partition.last_error = "Late event requires explicit backfill"
        return False
    identity = dict(
        project_key=event.project_key,
        record_key=event.record_key,
        metric_key=event.metric_key,
        record_kind=event.record_kind,
        pass_number=event.pass_number,
    )
    batch = db.info.get("dashboard_numeric_batch")
    record_identity = (
        event.record_key,
        event.metric_key,
        event.record_kind,
        event.pass_number,
    )
    record = (
        batch["records"].get(record_identity)
        if batch is not None
        else db.scalar(
            select(Record)
            .where(*(getattr(Record, k) == v for k, v in identity.items()))
            .with_for_update()
        )
    )
    if record and event.source_version <= record.applied_source_version:
        _publish_event(db, event, now)
        return False
    dimension = (
        batch["dimension"]
        if batch is not None
        else db.get(Dimension, event.partition_key)
    )
    summary = (
        batch["summary"] if batch is not None else db.get(Summary, event.partition_key)
    )
    if not summary:
        _upsert_ignore(
            db,
            Summary,
            dict(run_key=event.partition_key, project_key=event.project_key),
            ["run_key"],
        )
    old = _contribution(record)
    visible = dimension is not None and dimension.present
    if record and record.present and visible:
        _apply_bucket_record(db, record, old, -1, event.source_version)
    if record is None:
        record = Record(
            **identity,
            run_key=event.partition_key,
            bucket_key=(
                batch["bucket_hour"]
                if batch is not None
                else _hour(dimension.timestamp if dimension else None)
            ),
        )
        db.add(record)
        if batch is not None:
            batch["records"][record_identity] = record
    record.present = event.operation != "DELETE"
    for name in NUMERIC_FIELDS:
        setattr(record, name, getattr(event, name))
    record.applied_source_version = event.source_version
    record.updated_at = now
    new = _contribution(record)
    _apply_numbers(
        db,
        Summary,
        dict(run_key=event.partition_key, project_key=event.project_key),
        {key: new[key] - old[key] for key in new},
        event.source_version,
    )
    if record.present and visible:
        _apply_bucket_record(db, record, new, 1, event.source_version)
    if batch is not None:
        batch["causes"][record_identity] = (record, event.source_version)
    else:
        db.flush()
        db.execute(delete(RecordCause).where(RecordCause.record_state_id == record.id))
        if record.present:
            causes = list(
                db.scalars(
                    select(EventCause.cause_key).where(
                        EventCause.source_version == event.source_version
                    )
                )
            )
            if causes:
                db.execute(
                    insert(RecordCause),
                    [
                        dict(
                            record_state_id=record.id,
                            cause_key=key,
                            run_key=record.run_key,
                            pass_number=record.pass_number,
                        )
                        for key in causes
                    ],
                )
    _publish_event(db, event, now)
    return True


def apply_events(db, events):
    """Batch the normal path while preserving the per-record version contract.

    Memory is bounded by the worker's event limit. Numeric deltas are accumulated
    within the same transaction, then sent as constant-size bucket updates and
    batched bookkeeping. Failed batches fall back to isolated event retries.
    """
    if not events:
        return
    run_id = events[0].partition_key
    if any(event.partition_key != run_id for event in events):
        raise ValueError("A dashboard batch must contain one partition")
    identities = {
        (event.record_key, event.metric_key, event.record_kind, event.pass_number)
        for event in events
    }
    records = list(
        db.scalars(
            select(Record)
            .where(
                Record.run_key == run_id,
                tuple_(
                    Record.record_key,
                    Record.metric_key,
                    Record.record_kind,
                    Record.pass_number,
                ).in_(identities),
            )
            .with_for_update()
        )
    )
    summary = db.get(Summary, run_id)
    if summary is None:
        _upsert_ignore(
            db,
            Summary,
            dict(run_key=run_id, project_key=events[0].project_key),
            ["run_key"],
        )
        summary = db.get(Summary, run_id)
    from qym_platform.db.models import Run

    dimension = db.get(Dimension, run_id)
    source = db.get(Run, run_id) if dimension is None else None
    now = datetime.utcnow()
    batch = {
        "records": {
            (row.record_key, row.metric_key, row.record_kind, row.pass_number): row
            for row in records
        },
        "summary": summary,
        "dimension": dimension,
        "bucket_hour": _hour(
            dimension.timestamp
            if dimension
            else (source.started_at or source.created_at) if source else None
        ),
        "published_versions": set(),
        "deltas": {},
        "histograms": defaultdict(int),
        "invalidated": defaultdict(lambda: defaultdict(set)),
        "causes": {},
    }
    db.info["dashboard_numeric_batch"] = batch
    try:
        with db.no_autoflush:
            for change in events:
                apply_event(db, change, now=now)
    finally:
        db.info.pop("dashboard_numeric_batch", None)
    if batch["published_versions"]:
        # A batch shares one publication boundary. Avoid a round trip per event
        # through ORM executemany; the surrounding savepoint remains atomic.
        with db.no_autoflush:
            db.execute(
                update(Change)
                .where(Change.source_version.in_(batch["published_versions"]))
                .values(published_at=now)
            )
    # ORM-generated integer IDs force one INSERT per record on SQLite when an
    # ordered RETURNING is requested. Identity-bearing RETURNING lets both
    # databases insert the bounded record batch in one statement instead.
    new_records = [record for record in batch["records"].values() if record in db.new]
    if new_records:
        for record in new_records:
            db.expunge(record)
        columns = [
            column.name for column in Record.__table__.columns if column.name != "id"
        ]
        inserted = db.execute(
            insert(Record).returning(
                Record.id,
                Record.record_key,
                Record.metric_key,
                Record.record_kind,
                Record.pass_number,
            ),
            [
                {name: getattr(record, name) for name in columns}
                for record in new_records
            ],
        ).all()
        for ident, record_key, metric_key, kind, pass_number in inserted:
            batch["records"][(record_key, metric_key, kind, pass_number)].id = ident
    db.flush()
    _flush_numeric_batch(db, batch, max(event.source_version for event in events))
    affected = list(batch["causes"].values())
    if affected:
        db.execute(
            delete(RecordCause).where(
                RecordCause.record_state_id.in_([record.id for record, _ in affected])
            )
        )
        records_by_version = {
            version: record for record, version in affected if record.present
        }
        causes = list(
            db.execute(
                select(EventCause.source_version, EventCause.cause_key).where(
                    EventCause.source_version.in_(records_by_version)
                )
            )
        )
        if causes:
            db.execute(
                insert(RecordCause),
                [
                    dict(
                        record_state_id=records_by_version[version].id,
                        cause_key=key,
                        run_key=run_id,
                        pass_number=records_by_version[version].pass_number,
                    )
                    for version, key in causes
                ],
            )


def _flush_numeric_batch(db, batch, version):
    for (model, identity), value in batch["deltas"].items():
        _apply_numbers(db, model, dict(identity), value["numbers"], value["version"])
    for identity, delta in batch["histograms"].items():
        if delta:
            values = dict(identity)
            _upsert_ignore(db, Histogram, values, list(values))
            db.execute(
                update(Histogram)
                .where(*(getattr(Histogram, k) == v for k, v in values.items()))
                .values(count=Histogram.count + delta)
            )
    for identity, kinds in batch["invalidated"].items():
        invalid = []
        for kind, values in kinds.items():
            invalid.extend(
                (
                    getattr(Bucket, kind + "_min").in_(values),
                    getattr(Bucket, kind + "_max").in_(values),
                )
            )
        db.execute(
            update(Bucket)
            .where(*(getattr(Bucket, k) == v for k, v in identity), or_(*invalid))
            .values(extrema_state="dirty_known", dirty_since_version=version)
        )


def _move_numeric_records(
    db, run_id, project, old_visible, new_visible, new_hour, version, *, tombstone=False
):
    """Move visibility/time buckets with bounded numeric memory and SQL batches."""
    query = (
        select(Record)
        .where(Record.run_key == run_id, Record.present)
        .order_by(Record.id)
    )
    cursor = 0
    while True:
        records = list(db.scalars(query.where(Record.id > cursor).limit(500)))
        if not records:
            break
        batch = {
            "deltas": {},
            "histograms": defaultdict(int),
            "invalidated": defaultdict(lambda: defaultdict(set)),
        }
        db.info["dashboard_numeric_batch"] = batch
        try:
            for record in records:
                contribution = _contribution(record)
                if old_visible:
                    _apply_bucket_record(db, record, contribution, -1, version)
                if new_hour is not None:
                    record.bucket_key = new_hour
                if new_visible:
                    _apply_bucket_record(db, record, contribution, 1, version)
                if tombstone:
                    _apply_numbers(
                        db,
                        Summary,
                        dict(run_key=run_id, project_key=project),
                        {key: -value for key, value in contribution.items()},
                        version,
                    )
                    record.present = False
                    record.applied_source_version = max(
                        record.applied_source_version, version
                    )
        finally:
            db.info.pop("dashboard_numeric_batch", None)
        db.flush()
        _flush_numeric_batch(db, batch, version)
        if tombstone:
            db.execute(
                delete(RecordCause).where(
                    RecordCause.record_state_id.in_([record.id for record in records])
                )
            )
        cursor = records[-1].id


def _median(db, query, column):
    """The median of ``column`` over ``query`` (mean of the middle two)."""
    if db.get_bind().dialect.name == "postgresql":
        # One aggregate pass instead of a COUNT plus an OFFSET scan. The lower
        # and upper middle values (the same one for an odd count) are averaged
        # in Python, so the result is bit-identical to the fallback below
        # (percentile_cont interpolates as a + (b - a) * 0.5 instead).
        lower, upper = db.execute(
            query.order_by(None).with_only_columns(
                func.percentile_disc(0.5).within_group(column),
                func.percentile_disc(0.5).within_group(column.desc()),
            )
        ).one()
        if lower is None:
            return 0.0
        return sum((lower, upper)) / 2
    count = (
        db.scalar(select(func.count()).select_from(query.order_by(None).subquery()))
        or 0
    )
    if not count:
        return 0.0
    values = list(
        db.scalars(
            query.order_by(column)
            .offset((count - 1) // 2)
            .limit(2 if count % 2 == 0 else 1)
        )
    )
    return sum(values) / len(values)


def _execution_error_counts(db, run_id, samples):
    """Count each failed item/pass once across task, metric and legacy evidence."""
    error_scope = or_(
        and_(
            Record.record_kind == "attempt",
            or_(
                Record.is_last.is_(True), Record.metric_key.startswith("legacy_event:")
            ),
        ),
        (
            Record.record_kind == "pass_score"
            if int(samples or 1) > 1
            else Record.record_kind.in_(("item", "score", "pass_score"))
        ),
    )
    pass_number = case((Record.pass_number < 1, 1), else_=Record.pass_number)
    pairs = (
        select(Record.record_key, pass_number.label("pass_number"))
        .where(
            Record.run_key == run_id,
            Record.present,
            Record.error > 0,
            error_scope,
        )
        .group_by(Record.record_key, pass_number)
        .subquery()
    )
    by_pass = dict(
        db.execute(
            select(pairs.c.pass_number, func.count()).group_by(pairs.c.pass_number)
        ).all()
    )
    return sum(by_pass.values()), by_pass


def _execution_error_breakdown(db, run_id, samples):
    """Split numeric projection evidence without reading source payloads."""
    from qym_platform.services.execution_errors import error_breakdown

    number = case((Record.pass_number < 1, 1), else_=Record.pass_number)
    task_scope = or_(
        and_(
            Record.record_kind == "attempt",
            or_(
                Record.is_last.is_(True), Record.metric_key.startswith("legacy_event:")
            ),
        ),
        and_(Record.record_kind == "item", int(samples or 1) <= 1),
    )
    tasks = (
        select(Record.record_key, number.label("pass_number"))
        .where(
            Record.run_key == run_id,
            Record.present,
            Record.error > 0,
            task_scope,
        )
        .group_by(Record.record_key, number)
        .subquery()
    )
    task_counts = dict(
        db.execute(
            select(tasks.c.pass_number, func.count()).group_by(tasks.c.pass_number)
        ).all()
    )
    metric_scope = (
        Record.record_kind == "pass_score"
        if int(samples or 1) > 1
        else Record.record_kind.in_(("score", "pass_score"))
    )
    checks = (
        select(number.label("pass_number"), Record.metric_key, Record.record_key)
        .outerjoin(
            tasks,
            and_(
                tasks.c.record_key == Record.record_key,
                tasks.c.pass_number == number,
            ),
        )
        .where(
            Record.run_key == run_id,
            Record.present,
            Record.error > 0,
            metric_scope,
            tasks.c.record_key.is_(None),
        )
        .group_by(number, Record.metric_key, Record.record_key)
        .subquery()
    )
    metric_counts = defaultdict(dict)
    for number, metric, count in db.execute(
        select(checks.c.pass_number, checks.c.metric_key, func.count()).group_by(
            checks.c.pass_number, checks.c.metric_key
        )
    ):
        metric_counts[number][metric] = count
    return error_breakdown(task_counts, metric_counts)


def _repeat_execution_counts(db, run_id):
    """Execution success units of a repeat run: ``(item passes, failed)``.

    Each item pass with attempt records (attempt rows, or legacy item events
    with a failure or retries) counts once. It failed when it has a task
    error: its last attempt failed, or the SDK reported item_failed for it (the
    executions task_error_count counts), so a retried pass is judged by its
    last attempt. ``execution_errors.repeat_execution_counts`` is the same rule
    over source rows.
    """
    number = case((Record.pass_number < 1, 1), else_=Record.pass_number)
    task_error = and_(
        Record.error > 0,
        or_(Record.is_last.is_(True), Record.metric_key.startswith("legacy_event:")),
    )
    passes = (
        select(
            Record.record_key,
            number.label("pass_number"),
            func.max(case((task_error, 1), else_=0)).label("failed"),
        )
        .where(
            Record.run_key == run_id,
            Record.record_kind == "attempt",
            Record.present,
        )
        .group_by(Record.record_key, number)
        .subquery()
    )
    total, failed = db.execute(
        select(func.count(), func.coalesce(func.sum(passes.c.failed), 0)).select_from(
            passes
        )
    ).one()
    return int(total or 0), int(failed or 0)


def _repeat_retry_counts(db, run_id):
    """Deduplicate retries across retained attempts and legacy SDK events."""
    executions = (
        select(
            Record.record_key,
            Record.pass_number,
            func.max(Record.retry_count).label("retries"),
        )
        .where(
            Record.run_key == run_id,
            Record.record_kind == "attempt",
            Record.present,
        )
        .group_by(Record.record_key, Record.pass_number)
        .subquery()
    )
    by_pass = dict(
        db.execute(
            select(executions.c.pass_number, func.sum(executions.c.retries)).group_by(
                executions.c.pass_number
            )
        ).all()
    )
    return sum(by_pass.values()), by_pass, bool(by_pass)


def repair_extrema(db, project_key, bucket_key, granularity="hour"):
    """Repair only one dirty numeric bucket, never source payload history."""
    bucket = db.get(
        Bucket, (project_key, "all", bucket_key, granularity), with_for_update=True
    )
    if bucket is None:
        return
    bucket.extrema_state = "rebuilding"
    if granularity == "day":
        # A day is the union of its hours: repair any stale hour bucket (each a
        # one-hour index range) and fold their extrema instead of scanning every
        # record of the project-day.
        hours = list(
            db.scalars(
                select(Bucket).where(
                    Bucket.project_key == project_key,
                    Bucket.slice_key == "all",
                    Bucket.granularity == "hour",
                    Bucket.bucket_key >= bucket_key,
                    Bucket.bucket_key < bucket_key + 86400,
                )
            )
        )
        for hour in hours:
            if hour.extrema_state != "valid":
                repair_extrema(db, project_key, hour.bucket_key, "hour")

        def _fold(attr, pick):
            values = [getattr(h, attr) for h in hours if getattr(h, attr) is not None]
            return pick(values) if values else None

        bucket.latency_min, bucket.latency_max = _fold("latency_min", min), _fold(
            "latency_max", max
        )
        bucket.score_min, bucket.score_max = _fold("score_min", min), _fold(
            "score_max", max
        )
    else:
        # Soft deletion preserves records for restore. Only records whose run
        # is currently visible may contribute to the bucket's extrema.
        def _extremes(kind, column):
            return db.execute(
                select(func.min(column), func.max(column))
                .join(Dimension, Dimension.run_key == Record.run_key)
                .where(
                    Dimension.present.is_(True),
                    Record.project_key == project_key,
                    Record.bucket_key >= bucket_key,
                    Record.bucket_key < bucket_key + 3600,
                    Record.present,
                    Record.record_kind == kind,
                    column.isnot(None),
                )
            ).one()

        bucket.latency_min, bucket.latency_max = _extremes("item", Record.latency_ms)
        bucket.score_min, bucket.score_max = _extremes("score", Record.score)
    bucket.extrema_state = "valid"
    bucket.extrema_verified_version = bucket.applied_source_version
    bucket.dirty_since_version = None


def extrema_payload(bucket):
    valid = bucket.extrema_state == "valid"
    return {
        "state": bucket.extrema_state,
        "revision": bucket.extrema_verified_version,
        **{
            name: getattr(bucket, name) if valid else None
            for name in ("latency_min", "latency_max", "score_min", "score_max")
        },
    }


def dashboard_approval_info(db, approval):
    """The review decision a runs-list row shows (None without an approval)."""
    from qym_platform.api.runs import _iso
    from qym_platform.db.models import User

    if not approval:
        return None
    decider = (
        db.get(User, approval.decision_by_user_id)
        if approval.decision_by_user_id
        else None
    )
    return {
        "decision": getattr(approval.decision, "value", approval.decision),
        "decision_at": _iso(approval.decision_at) if approval.decision_at else None,
        "decision_by": (
            {
                "id": decider.id,
                "email": decider.email,
                "display_name": decider.display_name or decider.email.split("@")[0],
            }
            if decider
            else None
        ),
        "comment": approval.comment or "",
    }


def _sync_dimension(db, run_id, version):
    from qym_platform.api.dashboard import run_search_text
    from qym_platform.api.runs import (
        _dataset_version_fields,
        _dataset_version_info_map,
        _iso,
        _metric_specs_for_runs,
        _strip_model_provider,
    )
    from qym_platform.db.models import Approval, Run, User
    from qym_platform.services.run_origin import (
        experiment_refs_for_jobs,
        run_origin_fields,
    )
    from qym_platform.services.run_versioning import run_versioning, sync_run_versions

    run = db.get(Run, run_id)
    dimension = db.get(Dimension, run_id)
    if not run:
        if dimension:
            if dimension.present:
                _lock_buckets(db, dimension.project_key, {_hour(dimension.timestamp)})
                _move_numeric_records(
                    db, run_id, dimension.project_key, True, False, None, version
                )
            dimension.present = False
            db.flush()
        return dimension, None
    # Previous visibility comes from the numeric records themselves: the delete
    # and restore endpoints flip ``Dimension.present`` synchronously so the list
    # reacts instantly, and the records must still be moved out of (or back into)
    # the buckets here.
    old_visible = dimension.present if dimension else False
    old_hour = (
        _hour(dimension.timestamp)
        if dimension
        else _hour(run.started_at or run.created_at)
    )
    created = dimension is None
    if created:
        dimension = Dimension(run_key=run.id, project_key=run.project_id)
    config = run.run_config if isinstance(run.run_config, dict) else {}
    metadata = run.run_metadata if isinstance(run.run_metadata, dict) else {}
    owner = db.get(User, run.owner_user_id)
    owner_info = (
        {
            "id": owner.id,
            "email": owner.email,
            "display_name": owner.display_name or owner.email.split("@")[0],
        }
        if owner
        else None
    )
    approval_info = dashboard_approval_info(
        db, db.scalar(select(Approval).where(Approval.run_id == run.id))
    )
    dataset = _dataset_version_fields(run, _dataset_version_info_map(db, [run]))
    raw_model = _strip_model_provider(run.model or "")
    trace = metadata.get("trace_stats")
    has_reasoning = bool(
        isinstance(trace, dict)
        and (
            trace.get("has_reasoning")
            or trace.get("has_reasoning_tokens")
            or _finite_positive(trace.get("reasoning_tokens"))
            or _finite_positive(trace.get("avg_reasoning_tokens"))
        )
    )
    dimension.task, dimension.model = run.task, (raw_model or "nomodel") + "|||" + (
        "reasoning" if has_reasoning else "plain"
    )
    dataset_version = str(dataset.get("dataset_version") or "").strip()
    # A union run (several dataset versions) is its own combo, keyed by its label:
    # it never mixes into the first dataset's trend or charts (QC-77).
    dataset_count = int(run.dataset_count or 1)
    union_entries = (
        [
            {"dataset": row.dataset, "version": row.version}
            for row in entries_by_run(db, [run.id]).get(run.id, [])
        ]
        if dataset_count > 1
        else []
    )
    dimension.dataset = run.dataset + (
        "\u241f" + dataset_version if dataset_version and dataset_count <= 1 else ""
    )
    branch, commit = (
        str(config.get("git_branch") or "").strip(),
        str(config.get("git_commit") or "").strip(),
    )
    dimension.version = branch + "/" + commit if branch and commit else branch or commit
    dimension.owner, dimension.status = run.owner_user_id, str(
        getattr(run.status, "value", run.status)
    )
    dimension.timestamp, dimension.created_at = (
        run.started_at or run.created_at,
        run.created_at,
    )
    dimension.present = run.deleted_at is None
    dimension.hidden_at = dimension.hidden_at if run.deleted_at is not None else None
    versioning = run_versioning(db, run.experiment_job_id)
    dimension.descriptor = {
        "run_id": run.id,
        "run_name": config.get("run_name") or run.external_run_id or "",
        "external_run_id": run.external_run_id or "",
        "task_name": run.task,
        "model_name": raw_model,
        "dataset_name": run.dataset,
        "timestamp": _iso(dimension.timestamp),
        "file_path": run.id,
        "config_group_key": _config_group_key(config),
        "started_at": _iso(run.started_at) if run.started_at else None,
        "last_event_at": _iso(run.last_event_at or run.updated_at or run.created_at),
        "_activity_sort_at": _iso(run.last_event_at) if run.last_event_at else None,
        "metrics": list(run.metrics or []),
        "metric_specs": _metric_specs_for_runs(db, [run.id]).get(run.id, {}),
        "run_config": {},
        "samples": int(run.samples or 1),
        "pass_revision": int(metadata.get("pass_revision") or 0),
        "has_repeat_pass_context": bool(metadata.get("has_repeat_pass_context")),
        "report_k": config.get("report_k"),
        "last_completed_pass": metadata.get("last_completed_pass"),
        "git_branch": config.get("git_branch"),
        "git_commit": config.get("git_commit"),
        "owner": owner_info,
        "approval": approval_info,
        "status": dimension.status,
        "status_reason": run.status_reason,
        # A user cancelled the run's job; it stops once the Evaluation
        # Service confirms (the runs list shows "Stopping…" meanwhile).
        "stop_requested": is_run_stop_requested(db, run),
        "trace_stats": trace,
        "product_eval": metadata.get("product_eval"),
        "langfuse_url": metadata.get("langfuse_url"),
        "langfuse_dataset_id": metadata.get("langfuse_dataset_id"),
        "langfuse_run_id": metadata.get("langfuse_run_id"),
        "ingest_incomplete": runs_list_ingest_flag(metadata),
        **run_origin_fields(run, experiment_refs_for_jobs(db, [run.experiment_job_id])),
        "versioning": versioning,
        "versioning_details": dict(run.versioning_details or {}),
        **dataset,
        "dataset_count": dataset_count,
        **({"datasets": union_entries} if union_entries else {}),
    }
    # Unchanged unless a name changes, so the search index over it keeps
    # this row's descriptor-only updates HOT.
    dimension.search_text = run_search_text(
        dimension.descriptor["external_run_id"], dimension.descriptor["run_name"]
    )
    if created:
        db.add(dimension)
    sync_run_versions(db, run.id, run.project_id, versioning)
    db.flush()
    new_hour = _hour(dimension.timestamp)
    moved = old_visible != dimension.present or old_hour != new_hour or created
    if (
        moved
        and created
        and db.scalar(
            select(Record.id).where(Record.run_key == run_id, Record.present).limit(1)
        )
        is None
    ):
        # A new row (old and new hour are the same) with no numeric records:
        # nothing to move, so no bucket locks. The source transaction that
        # inserts a live run lists it this way (publish_new_live_runs) and
        # never waits on a bucket the worker holds.
        moved = False
    if moved:
        _lock_buckets(db, run.project_id, {old_hour, new_hour})
        _move_numeric_records(
            db,
            run_id,
            run.project_id,
            old_visible,
            dimension.present,
            new_hour,
            version,
        )
        db.flush()
        # refresh_run_summary repairs the current buckets after publication.
        # Only a timestamp move needs an additional repair of the old buckets.
        if old_hour != new_hour:
            for _, _, bucket, granularity in _bucket_keys(run.project_id, old_hour):
                repair_extrema(db, run.project_id, bucket, granularity)
    return dimension, run


def ensure_pending_summary(db, run_id, version):
    """List a run before its numbers are consistent.

    The dimension row (task/model/dataset/owner/status) is cheap and exact from
    the start; the summary stays at projection_revision 0 so readers render it
    as ``summary_state="pending"`` instead of hiding the run for the whole
    backfill (which is what made history disappear after migrations 0049/0050).
    """
    if db.get(Dimension, run_id) is not None:
        return
    dimension, run = _sync_dimension(db, run_id, version)
    if run is None or dimension is None:
        return
    if db.get(Summary, run_id) is None:
        db.add(
            Summary(
                run_key=run_id,
                project_key=run.project_id,
                data={},
                projection_revision=0,
            )
        )
        db.flush()
        _store_overview_inputs(db, run_id)


def publish_new_live_runs(db, run_ids):
    """List new live runs in the source transaction that inserts them.

    The worker lists a run (``ensure_pending_summary``) only under the run's
    partition row, which it takes with ``SKIP LOCKED``; every ingest write
    holds that row until it commits. With overlapping ingest batches a busy
    run's row was never free, and the run stayed out of the runs list and the
    dashboard until its writes paused (the end of pass 1 of a repeat run).

    The dashboard outbox calls this before the commit of a transaction that
    inserted a RUNNING or PENDING run; that transaction holds the run's new
    partition row, and no other transaction can see the run yet. The same
    builder as the worker's writes the dimension row and the revision-0
    (``summary_state="pending"``) summary; a new run has no numeric records,
    so no bucket lock is taken. Each run is a savepoint: a failure is logged
    and leaves the listing to the worker, never failing the run's creation.
    """
    for run_id in sorted(run_ids):
        try:
            with db.begin_nested():
                ensure_pending_summary(db, run_id, 0)
        except Exception:  # noqa: BLE001 - the worker lists the run later
            logger.warning(
                "Could not list new run %s at once; the summary worker lists it",
                run_id,
                exc_info=True,
            )


def _store_overview_inputs(db, run_id):
    """C037: keep the run's overview inputs next to what was just written."""
    from qym_platform.services.dashboard_overview import refresh_run_overview

    refresh_run_overview(db, run_id)


# Bump when published summary fields change; older summaries are refreshed
# from numeric projection records by reconcile_summary_shapes (2: run means
# count scorer errors as 0; 3: repeat runs publish the mean without scorer
# errors, and pass summaries name the declared primary metric; 4:
# lower-is-better metrics leave task and scorer errors out of their means, and
# execution success counts repeat-run item passes; 5: repeat-run means judge
# task errors per pass, not by the pass that arrived last, and a completed
# run's items never received are counted apart and left out of Execution
# success and the means; 6: a finished repeat run carries its pass rows and the
# group set of each metric, so the runs list opens it with no request, C023).
SUMMARY_SHAPE = 6

# Run statuses whose passes no longer change: their pass rows and group sets are
# stored with the summary (C023).
_SETTLED_STATUSES = {"COMPLETED", "FAILED", "STOPPED"}


def _outdated_shape(data):
    data = data or {}
    shape = int(data.get("summary_shape") or 0)
    return "task_error_count" not in data or shape < SUMMARY_SHAPE


def _task_failed_passes(run_id):
    """``(record_key, pass_number)`` of the passes whose task failed.

    The same task evidence ``_execution_error_breakdown`` counts: final
    attempts that failed, and item_failed events of older SDKs.
    """
    number = case((Record.pass_number < 1, 1), else_=Record.pass_number)
    return (
        select(Record.record_key.label("record_key"), number.label("pass_number"))
        .where(
            Record.run_key == run_id,
            Record.present,
            Record.error > 0,
            Record.record_kind == "attempt",
            or_(
                Record.is_last.is_(True), Record.metric_key.startswith("legacy_event:")
            ),
        )
        .group_by(Record.record_key, number)
        .subquery()
    )


def _item_not_received(record, run, outcome):
    """``run_means.item_not_received`` over item records: a classic item of a
    completed run with no error, no output and no latency. None when the run
    has no such items to find (repeat, or ``outcome``, how it ran, is not
    completed)."""
    status = str(getattr(outcome, "value", outcome) or "").upper()
    if int(run.samples or 1) > 1 or status != "COMPLETED":
        return None
    return and_(
        record.record_kind == "item",
        record.error == 0,
        record.terminal == 0,
        record.latency_ms.is_(None),
    )


def _repeat_pass_errors(db, run_id, left_out=()):
    """``apply_repeat_pass_errors`` input from numeric projection records.

    Repeat runs keep scorer errors on pass records; items with one are read,
    and for the metrics in ``left_out`` (lower-is-better) also items with a
    pass whose task failed, whichever pass arrived last.
    """
    item_alias = aliased(Record)
    item_ok = and_(
        # run_key first: record_key alone has no index of its own, and without
        # it the join scans every project's item records.
        item_alias.run_key == run_id,
        item_alias.record_key == Record.record_key,
        item_alias.record_kind == "item",
        item_alias.present,
    )
    affected = set(
        db.execute(
            select(Record.record_key, Record.metric_key)
            .join(item_alias, item_ok)
            .where(
                Record.run_key == run_id,
                Record.record_kind == "pass_score",
                Record.present,
                Record.error > 0,
            )
            .distinct()
        ).all()
    )
    failed_passes = set()
    if left_out:
        failed = _task_failed_passes(run_id)
        failed_passes = set(
            db.execute(select(failed.c.record_key, failed.c.pass_number)).all()
        )
        affected.update(
            db.execute(
                select(Record.record_key, Record.metric_key)
                .join(item_alias, item_ok)
                .join(
                    failed,
                    and_(
                        failed.c.record_key == Record.record_key,
                        failed.c.pass_number == Record.pass_number,
                    ),
                )
                .where(
                    Record.run_key == run_id,
                    Record.record_kind == "pass_score",
                    Record.present,
                    Record.metric_key.in_(sorted(left_out)),
                )
                .distinct()
            ).all()
        )
    if not affected:
        return []
    keys = sorted({key for key, _ in affected})
    passes, values, item_edits = {}, {}, set()
    for start in range(0, len(keys), 400):
        for key, metric, kind, number, score, error, edited, item_edit in db.execute(
            select(
                Record.record_key,
                Record.metric_key,
                Record.record_kind,
                Record.pass_number,
                Record.score,
                Record.error,
                Record.success,
                # On an item score: a reviewer's item-level value (dashboard_outbox).
                Record.terminal,
            ).where(
                Record.run_key == run_id,
                Record.present,
                Record.record_kind.in_(("score", "pass_score")),
                Record.record_key.in_(keys[start : start + 400]),
            )
        ):
            if (key, metric) not in affected:
                continue
            if kind == "pass_score":
                passes.setdefault((key, metric), []).append(
                    (
                        score,
                        error > 0,
                        # A reviewer's score (success) stands on a failed task.
                        (key, number) in failed_passes and error == 0 and not edited,
                    )
                )
            else:
                values[(key, metric)] = score
                if item_edit:
                    item_edits.add((key, metric))
    return [
        (
            metric,
            values.get((key, metric)),
            passes.get((key, metric), []),
            (key, metric) in item_edits,
        )
        for key, metric in sorted(affected)
    ]


def _metric_totals_statement(run_id, run, *, exclude_not_received=False, outcome=None):
    """Per-metric score sums of one run's counted items.

    Bounded by the run, never by project history: the item lookup is a
    semi-join on the same ``run_key`` (ix_dashboard_record_latency), so a live
    refresh costs O(run) however many records other runs hold. ``present`` is
    tested as a plain column, since ``present IS true`` does not match the
    partial indexes' ``WHERE present AND ...`` predicate. ``outcome`` is how
    the run ran, needed with ``exclude_not_received``.
    """
    item = aliased(Record)
    errored = Record.error > 0
    counted_item = [
        item.run_key == Record.run_key,
        item.record_key == Record.record_key,
        item.record_kind == "item",
        item.present,
    ]
    if int(run.samples or 1) <= 1:
        # A classic item's task error counts through task_errors; a repeat
        # item's value already holds its failed passes (its item record only
        # carries the pass that arrived last).
        counted_item.append(item.error == 0)
    if exclude_not_received:
        counted_item.append(~_item_not_received(item, run, outcome))
    return (
        select(
            Record.metric_key,
            func.sum(Record.score),
            func.count(Record.score),
            func.sum(case((errored, Record.score))),
            func.count(case((and_(errored, Record.score.isnot(None)), 1))),
            func.count(case((and_(errored, Record.score.is_(None)), 1))),
        )
        .where(
            Record.run_key == run_id,
            Record.record_kind == "score",
            Record.present,
            select(item.id).where(*counted_item).exists(),
        )
        .group_by(Record.metric_key)
    )


def _latency_stats(values):
    """avg, median and p95 of ``values``, by the rule of the /passes route."""
    if not values:
        return None, None, None
    ordered = sorted(values)
    n = len(ordered)
    median = ordered[n // 2] if n % 2 else (ordered[n // 2 - 1] + ordered[n // 2]) / 2.0
    p95 = ordered[min(n - 1, max(0, int(round(0.95 * n)) - 1))]
    return sum(ordered) / n, median, p95


def _api_time(ms):
    from qym_platform.api.runs import to_api_timestamp

    return to_api_timestamp(datetime.fromtimestamp(ms / 1000.0, timezone.utc))


def _settled_pass_detail(db, run_id, run, metric_specs, directions, expected):
    """The pass rows and group sets of a finished repeat run (C023).

    Read from projection records alone, by the rules of the /passes and
    /group-metrics routes: every metric's mean per pass (the run-mean rule),
    the item counts, latency and timing per pass, and each metric's Pass@k,
    Pass^k, Avg@k, Consistency and Reliability at its default threshold (the
    declared pass threshold, else 0.8, or 0.2 when lower is better). The runs
    list then opens the run with no request. Per-pass trace stats are not in
    the projection, so ``trace_stats`` stays None.
    """
    from qym.core.reducers import group_stats

    samples = int(run.samples or 1)
    metrics = list(run.metrics or [])
    errored = Record.error > 0
    scores = select(Record).where(
        Record.run_key == run_id, Record.record_kind == "pass_score", Record.present
    )
    totals = {}
    for number, metric, total, count, error_total, error_count, unscored in db.execute(
        scores.with_only_columns(
            Record.pass_number,
            Record.metric_key,
            func.sum(Record.score),
            func.count(Record.score),
            func.sum(case((errored, Record.score))),
            func.count(case((and_(errored, Record.score.isnot(None)), 1))),
            func.count(case((and_(errored, Record.score.is_(None)), 1))),
        )
        .where(or_(Record.score.isnot(None), errored))
        .group_by(Record.pass_number, Record.metric_key)
    ).all():
        totals[(number, metric)] = MetricTotals(
            score_sum=float(total or 0.0),
            score_count=int(count or 0),
            error_score_sum=float(error_total or 0.0),
            error_score_count=int(error_count or 0),
            unscored_errors=int(unscored or 0),
            direction=directions.get(metric),
        )
    left_out = [m for m in metrics if errors_left_out(directions.get(m))]
    failed = _task_failed_passes(run_id)
    if left_out:
        for number, metric, total, count in db.execute(
            scores.with_only_columns(
                Record.pass_number,
                Record.metric_key,
                func.sum(Record.score),
                func.count(Record.score),
            )
            .join(
                failed,
                and_(
                    failed.c.record_key == Record.record_key,
                    failed.c.pass_number == Record.pass_number,
                ),
            )
            .where(
                Record.metric_key.in_(left_out),
                Record.error == 0,
                Record.success == 0,
            )
            .group_by(Record.pass_number, Record.metric_key)
        ).all():
            if (number, metric) in totals:
                totals[(number, metric)].task_error_score_sum = float(total or 0.0)
                totals[(number, metric)].task_error_score_count = int(count or 0)
    means, scored = defaultdict(dict), {}
    for (number, metric), metric_totals in totals.items():
        means[number][metric] = run_metric_mean(metric_totals, 0)
        scored[number] = max(
            scored.get(number, 0),
            metric_totals.score_count + metric_totals.unscored_errors,
        )
    attempts = select(Record).where(
        Record.run_key == run_id,
        Record.record_kind == "attempt",
        Record.present,
        Record.is_last.is_(True),
    )
    # An item counts in its pass once it has an attempt or an outcome there,
    # as /passes counts it (last attempts, outcome events and scores).
    completed = dict(
        db.execute(
            select(Record.pass_number, func.count(func.distinct(Record.record_key)))
            .where(
                Record.run_key == run_id,
                Record.record_kind.in_(("attempt", "pass_score")),
                Record.present,
                Record.pass_number > 0,
            )
            .group_by(Record.pass_number)
        ).all()
    )
    latencies = defaultdict(list)
    for number, latency in db.execute(
        attempts.with_only_columns(Record.pass_number, Record.latency_ms).where(
            Record.latency_ms.isnot(None)
        )
    ):
        latencies[number].append(float(latency))
    bounds = {
        number: (start, end)
        for number, start, end in db.execute(
            attempts.with_only_columns(
                Record.pass_number,
                func.min(Record.started_at_ms),
                func.max(Record.started_at_ms + Record.latency_ms),
            )
            .where(Record.started_at_ms.isnot(None), Record.latency_ms.isnot(None))
            .group_by(Record.pass_number)
        )
    }
    detail = {}
    for number in range(1, samples + 1):
        avg, median, p95 = _latency_stats(latencies.get(number))
        start, end = bounds.get(number, (None, None))
        detail[number] = {
            "metric_means": means.get(number, {}),
            "items_scored": scored.get(number, 0),
            "items_total": int(expected or 0),
            "completed_count": int(completed.get(number, 0)),
            "avg_latency_ms": avg,
            "median_latency_ms": median,
            "p95_latency_ms": p95,
            "started_at": _api_time(start) if start is not None else None,
            "ended_at": _api_time(end) if end is not None else None,
            "duration_ms": (
                float(end - start) if start is not None and end is not None else None
            ),
            "trace_stats": None,
        }
    run_config = run.run_config if isinstance(run.run_config, dict) else {}
    raw_report_k = run_config.get("report_k")
    report_k = (
        int(raw_report_k)
        if isinstance(raw_report_k, (int, float)) and 1 <= int(raw_report_k) <= samples
        else None
    )
    failed_pairs = None
    groups = {}
    for metric in metrics:
        spec = metric_specs.get(metric) if isinstance(metric_specs, dict) else None
        direction = directions.get(metric)
        declared = spec.get("pass_threshold") if isinstance(spec, dict) else None
        threshold = (
            float(declared)
            if declared is not None
            else (0.2 if direction == "minimize" else 0.8)
        )
        metric_left_out = errors_left_out(direction)
        read_errors = metric_left_out or threshold <= 0
        if read_errors and failed_pairs is None:
            failed_pairs = set(
                db.execute(select(failed.c.record_key, failed.c.pass_number)).all()
            )
        items_scores, eligible, values = {}, {}, []
        for key, number, score, error in db.execute(
            scores.with_only_columns(
                Record.record_key, Record.pass_number, Record.score, Record.error
            )
            .where(Record.metric_key == metric)
            .order_by(Record.record_key, Record.pass_number)
        ):
            is_error = False
            if read_errors:
                is_error = (error or 0) > 0 or (key, number) in failed_pairs
                if is_error:
                    numeric = (
                        None
                        if metric_left_out
                        else float(score) if score is not None else 0.0
                    )
                elif score is None:
                    continue
                else:
                    numeric = float(score)
            else:
                numeric = float(score) if score is not None else 0.0
            items_scores.setdefault(key, []).append(numeric)
            eligible.setdefault(key, []).append(not is_error)
            values.append(numeric)
        stats = group_stats(
            items_scores,
            threshold=threshold,
            k=samples,
            report_k=report_k,
            direction=direction or "maximize",
            eligible=eligible,
        )
        if metric_left_out and all(value is None for value in values):
            stats["avg_at_k"] = stats["max_at_k"] = None
        groups[metric] = {"threshold": threshold, "group": stats}
    return detail, groups


def refresh_run_summary(db, run_id, version):
    """Build display numbers from numeric state and current small dimensions."""
    dimension, run = _sync_dimension(db, run_id, version)
    summary = db.get(Summary, run_id)
    if summary is None:
        return
    if not run:
        summary.projection_revision += 1
        summary.applied_source_version = max(summary.applied_source_version, version)
        summary.updated_at = datetime.utcnow()
        return
    db.flush()
    db.refresh(summary)
    items = select(Record).where(
        Record.run_key == run_id, Record.record_kind == "item", Record.present
    )
    latency = items.with_only_columns(Record.latency_ms).where(
        Record.latency_ms.isnot(None)
    )
    avg_latency = (
        summary.latency_sum / summary.latency_count if summary.latency_count else 0.0
    )
    median_latency = _median(db, latency, Record.latency_ms)
    errored = Record.error > 0
    repeat = int(run.samples or 1) > 1
    # Items never received are counted apart: neither successes nor executions,
    # and left out of the means (services/run_means.py).
    # How the run ran: a failed run in review is still a failed run.
    outcome = execution_outcomes(db, [run])[run.id]
    not_received_rule = _item_not_received(Record, run, outcome)
    not_received = (
        int(
            db.scalar(
                select(func.count()).where(
                    Record.run_key == run_id,
                    Record.present,
                    not_received_rule,
                )
            )
            or 0
        )
        if not_received_rule is not None
        else 0
    )
    metric_rows = db.execute(
        _metric_totals_statement(
            run_id, run, exclude_not_received=bool(not_received), outcome=outcome
        )
    ).all()
    metric_specs = (dimension.descriptor or {}).get("metric_specs") or {}
    directions = {
        metric: declared_direction(spec) for metric, spec in metric_specs.items()
    }
    metric_totals = {
        metric: MetricTotals(
            score_sum=float(total or 0.0),
            score_count=int(count or 0),
            error_score_sum=float(error_total or 0.0),
            error_score_count=int(error_count or 0),
            unscored_errors=int(unscored or 0),
            direction=directions.get(metric),
        )
        for metric, total, count, error_total, error_count, unscored in metric_rows
    }
    if repeat:
        left_out = sorted(
            metric
            for metric in run.metrics or []
            if errors_left_out(directions.get(metric))
        )
        apply_repeat_pass_errors(
            metric_totals, _repeat_pass_errors(db, run_id, left_out)
        )
    metric_means = metric_mean_fields(
        run.metrics or [],
        metric_totals,
        mean_task_errors(run.samples, summary.error_count),
        directions,
    )
    execution_error_count, execution_errors_by_pass = _execution_error_counts(
        db, run_id, run.samples
    )
    error_details = _execution_error_breakdown(db, run_id, run.samples)
    md = run.run_metadata if isinstance(run.run_metadata, dict) else {}
    try:
        expected = int(md["total_items"]) if md.get("total_items") is not None else None
    except (TypeError, ValueError):
        expected = None
    duration = (
        (run.ended_at - (run.started_at or run.created_at)).total_seconds() * 1000
        if run.ended_at and run.ended_at >= (run.started_at or run.created_at)
        else None
    )
    causes = (
        db.scalar(
            select(func.count(func.distinct(RecordCause.cause_key))).where(
                RecordCause.run_key == run_id, RecordCause.pass_number == 0
            )
        )
        or 0
    )
    passes = None
    pass_details = pass_groups = None
    pass_items_completed = pass_items_total = None
    total_retries = summary.retry_sum
    if int(run.samples or 1) > 1:
        from qym_platform.api.runs import _repeat_pass_status
        from qym_platform.services.repeat_passes import (
            completed_pass_numbers,
            leading_completed_passes,
        )

        attempts = select(Record).where(
            Record.run_key == run_id,
            Record.record_kind == "attempt",
            Record.present,
            Record.is_last.is_(True),
        )
        # The runs list draws a live repeat run as a single-pass one (17 Nov
        # R3): a bar of the item passes done out of items x passes.
        # progress_* stay per item (Overview and admin read them).
        pass_items_completed = db.scalar(
            select(func.count()).select_from(
                attempts.with_only_columns(Record.record_key, Record.pass_number)
                .where(Record.pass_number >= 1)
                .group_by(Record.record_key, Record.pass_number)
                .subquery()
            )
        )
        if expected is not None:
            pass_items_total = expected * int(run.samples)
        attempt_latencies = attempts.with_only_columns(Record.latency_ms).where(
            Record.latency_ms.isnot(None)
        )
        attempt_average = db.scalar(
            attempts.with_only_columns(func.avg(Record.latency_ms))
        )
        if attempt_average is not None:
            avg_latency, median_latency = float(attempt_average), _median(
                db, attempt_latencies, Record.latency_ms
            )
        bounds = db.execute(
            attempts.with_only_columns(
                Record.pass_number,
                func.min(Record.started_at_ms),
                func.max(Record.started_at_ms + Record.latency_ms),
            )
            .where(Record.started_at_ms.isnot(None), Record.latency_ms.isnot(None))
            .group_by(Record.pass_number)
        ).all()
        if bounds:
            duration = sum(max(0.0, end - start) for _, start, end in bounds)
        attempt_counts = {
            p: (count, errors or 0)
            for p, count, errors in db.execute(
                attempts.with_only_columns(
                    Record.pass_number, func.count(), func.sum(Record.error)
                ).group_by(Record.pass_number)
            )
        }
        primary = primary_metric(run.metrics, metric_specs)
        # Same rule as run means (services/run_means.py): a pass whose scorer
        # or task failed counts as 0, or is left out when lower is better.
        errored = Record.error > 0
        pass_totals = {
            number: MetricTotals(
                score_sum=float(total or 0.0),
                score_count=int(count or 0),
                error_score_sum=float(error_total or 0.0),
                error_score_count=int(error_count or 0),
                unscored_errors=int(unscored or 0),
                direction=directions.get(primary),
            )
            for number, total, count, error_total, error_count, unscored in db.execute(
                select(
                    Record.pass_number,
                    func.sum(Record.score),
                    func.count(Record.score),
                    func.sum(case((errored, Record.score))),
                    func.count(case((and_(errored, Record.score.isnot(None)), 1))),
                    func.count(case((and_(errored, Record.score.is_(None)), 1))),
                )
                .where(
                    Record.run_key == run_id,
                    Record.record_kind == "pass_score",
                    Record.metric_key == primary,
                    Record.present,
                    or_(Record.score.isnot(None), errored),
                )
                .group_by(Record.pass_number)
            ).all()
        }
        if errors_left_out(directions.get(primary)):
            failed = _task_failed_passes(run_id)
            for number, total, count in db.execute(
                select(
                    Record.pass_number, func.sum(Record.score), func.count(Record.score)
                )
                .join(
                    failed,
                    and_(
                        failed.c.record_key == Record.record_key,
                        failed.c.pass_number == Record.pass_number,
                    ),
                )
                .where(
                    Record.run_key == run_id,
                    Record.record_kind == "pass_score",
                    Record.metric_key == primary,
                    Record.present,
                    Record.error == 0,
                    Record.success == 0,
                )
                .group_by(Record.pass_number)
            ).all():
                if number in pass_totals:
                    pass_totals[number].task_error_score_sum = float(total or 0.0)
                    pass_totals[number].task_error_score_count = int(count or 0)
        means = {
            number: run_metric_mean(totals, 0) for number, totals in pass_totals.items()
        }
        pass_causes = dict(
            db.execute(
                select(
                    RecordCause.pass_number,
                    func.count(func.distinct(RecordCause.cause_key)),
                )
                .where(RecordCause.run_key == run_id, RecordCause.pass_number > 0)
                .group_by(RecordCause.pass_number)
            ).all()
        )
        repeat_retries, retries_by_pass, has_attempt_rows = _repeat_retry_counts(
            db, run_id
        )
        if has_attempt_rows:
            total_retries = repeat_retries
        completed_passes = completed_pass_numbers(md)
        last_completed = leading_completed_passes(completed_passes)
        passes = [
            {
                "pass_number": p,
                "status": _repeat_pass_status(
                    pass_number=p,
                    last_completed=last_completed,
                    has_data=p in means or p in attempt_counts,
                    run_status=dimension.status,
                    completed_passes=completed_passes,
                ),
                "primary_metric": primary,
                "primary_score": means.get(p),
                "error_count": execution_errors_by_pass.get(p, 0),
                **error_details["pass_error_counts"].get(
                    p,
                    {
                        "task_error_count": 0,
                        "metric_error_count": 0,
                        "metric_error_counts": {},
                    },
                ),
                "retry_count": retries_by_pass.get(p, 0),
                "analysis_cause_count": pass_causes.get(p, 0),
            }
            for p in range(1, int(run.samples) + 1)
        ]
        if sum(pass_causes.values()):
            causes = sum(pass_causes.values())
        # A finished run's pass rows, and the group set of each metric at its
        # default threshold, travel with the summary: the runs list opens the
        # run with no request (C023). A live run changes with every pass, so
        # the list asks /passes and /group-metrics for it.
        if str(dimension.status or "").upper() in _SETTLED_STATUSES:
            detail, pass_groups = _settled_pass_detail(
                db,
                run_id,
                run,
                metric_specs,
                directions,
                expected if expected is not None else summary.count,
            )
            pass_details = [
                {"pass_number": number, **detail[number]} for number in sorted(detail)
            ]
    # Execution success: one unit per item, or per item pass in a repeat run
    # (its RunItem reflects only the pass that arrived last).
    success_count = summary.success_count - not_received
    executions, execution_successes = summary.count - not_received, success_count
    if repeat:
        item_passes, failed_passes = _repeat_execution_counts(db, run_id)
        if item_passes:
            executions, execution_successes = item_passes, item_passes - failed_passes
    success_rate = execution_successes / executions if executions else 0.0
    completed_success = (
        max(0, summary.terminal_count - summary.error_count) / summary.terminal_count
        if summary.terminal_count
        else -1.0
    )
    summary.avg_latency_ms, summary.median_latency_ms = avg_latency, median_latency
    summary.success_rate, summary.completed_success_rate = (
        success_rate,
        completed_success,
    )
    summary.data = {
        "summary_shape": SUMMARY_SHAPE,
        **metric_means,
        "total_items": summary.count,
        "progress_completed": summary.terminal_count,
        "progress_total": expected,
        "progress_pct": summary.terminal_count / expected if expected else None,
        "pass_items_completed": pass_items_completed,
        "pass_items_total": pass_items_total,
        "success_count": success_count,
        "error_count": summary.error_count,
        "not_received_count": not_received,
        "execution_count": executions,
        "execution_success_count": execution_successes,
        "execution_error_count": execution_error_count,
        **{k: v for k, v in error_details.items() if k != "pass_error_counts"},
        "total_retries": total_retries,
        "success_rate": success_rate,
        "avg_latency_ms": avg_latency,
        "median_latency_ms": median_latency,
        "duration_ms": duration,
        "pass_summaries": passes,
        "pass_details": pass_details,
        "pass_groups": pass_groups,
        "analysis_cause_count": causes,
    }
    summary.projection_revision += 1
    summary.applied_source_version = max(summary.applied_source_version, version)
    summary.extrema_state = "valid"
    summary.extrema_verified_version = version
    summary.latency_min = db.scalar(latency.order_by(Record.latency_ms).limit(1))
    summary.latency_max = db.scalar(latency.order_by(Record.latency_ms.desc()).limit(1))
    scores = select(Record.score).where(
        Record.run_key == run_id,
        Record.record_kind == "score",
        Record.present,
        Record.score.isnot(None),
    )
    summary.score_min = db.scalar(scores.order_by(Record.score).limit(1))
    summary.score_max = db.scalar(scores.order_by(Record.score.desc()).limit(1))
    summary.updated_at = datetime.utcnow()
    # Repair this run's hour bucket (one-hour index range) and fold the day from
    # its hours; both are cheap, so publication keeps extrema exact.
    for _, _, bucket, granularity in sorted(
        _bucket_keys(run.project_id, _hour(dimension.timestamp)),
        key=lambda entry: 0 if entry[3] == "hour" else 1,
    ):
        repair_extrema(db, run.project_id, bucket, granularity)
    _store_overview_inputs(db, run_id)


def _descriptor_origin_stale(run, dimension):
    """An official run whose descriptor predates ``origin``, ``versioning`` or
    ``experiment.latency_sensitive``.

    ``versioning`` matters only for runs linked to an experiment job: republishing
    fills the descriptor and the run's ``dashboard_run_versions`` rows (0078).
    The experiment reference gained ``latency_sensitive`` (QA3-3); a descriptor with
    no experiment reference at all is not stale (nothing to fill).
    A run on a dataset version gained ``dataset_version_status`` (the runs list
    colours the version by it); a run with no dataset version has nothing to fill.
    """
    from qym_platform.db.models import RunOrigin

    if run is None or dimension is None:
        return False
    descriptor = dimension.descriptor or {}
    experiment = descriptor.get("experiment")
    return (
        (run.origin == RunOrigin.OFFICIAL and "origin" not in descriptor)
        or (run.experiment_job_id is not None and "versioning" not in descriptor)
        or (
            run.experiment_job_id is not None
            and isinstance(experiment, dict)
            and "latency_sensitive" not in experiment
        )
        or (
            run.dataset_version_id is not None
            and "dataset_version_status" not in descriptor
        )
    )


def _note_live_refresh(db, run_id, state):
    """Tell the worker how this transaction published a run's summary.

    ``refreshed``: a live run's summary was rebuilt here; ``deferred``: its
    rebuild was left to ``refresh_live_summary`` after commit; ``final``: the
    run is terminal or deleted and needs no further live rebuilds.
    """
    db.info.setdefault("dashboard_live_refresh", {})[run_id] = state


def process_partition(
    db: Session, run_id: str, *, max_events=500, owner=None, defer_live_refresh=False
):
    """Serialize one partition; commit snapshot, deltas and watermark together.

    With ``defer_live_refresh`` a live (running or pending) run's summary is
    not rebuilt under the partition lock: ingest waits on that lock, and the
    rebuild runs a dozen aggregate queries. The caller publishes it after
    commit with ``refresh_live_summary`` (see ``DashboardSummaryWorker``).
    Terminal publication stays here, with its watermark.
    """
    from qym_platform.db.models import Run

    db.info["dashboard_projection_worker"] = True
    partition = db.scalar(
        select(Partition)
        .where(Partition.partition_key == run_id)
        .with_for_update(skip_locked=True)
    )
    if partition is None:
        return 0
    now = datetime.utcnow()
    owner = owner or str(uuid4())
    if (
        partition.lease_until
        and partition.lease_until > now
        and partition.lease_owner not in (None, owner)
    ):
        return 0
    partition.lease_owner, partition.lease_until = owner, now + timedelta(seconds=30)
    run = db.get(Run, run_id, populate_existing=True)
    if run is not None and run.deleted_at is not None:
        # Deletion only removes an existing publication. Never rebuild hidden
        # history or drain its item events; restoration will rebuild from source.
        dimension = db.get(Dimension, run_id)
        if dimension is not None and dimension.present:
            refresh_run_summary(db, run_id, partition.last_applied_version)
        _note_live_refresh(db, run_id, "final")
        partition.queue_state = "deleted"
        partition.oldest_pending_event = None
        partition.lease_owner = partition.lease_until = None
        partition.updated_at = now
        return 0
    if partition.queue_state == "deleted" and run is not None:
        # Restore can happen long after retained events exceed the late-event
        # horizon. Rebuild current source state instead of replaying stale events.
        request_dashboard_repair(db, run_id, publish=False)
        return 0
    pending_query = (
        select(Change)
        .where(Change.partition_key == run_id, Change.published_at.is_(None))
        .order_by(Change.source_version)
        .limit(max_events)
    )
    events = list(db.scalars(pending_query))
    if not events:
        summary = db.get(Summary, run_id)
        if (
            partition.backfill_complete
            and partition.queue_state != "repair_required"
            and run is not None
            and (summary is None or summary.projection_revision == 0)
        ):
            # Recover a completed scan whose initial publication is missing.
            # Use the normal outbox path so empty runs also get a summary.
            enqueue_snapshots(db.connection(), [snapshot(run)])
            events = list(db.scalars(pending_query))
        if not events:
            # Empty stages and removed source runs must not monopolize the
            # oldest queue slots indefinitely. Existing publications stay intact.
            if partition.backfill_complete:
                dimension = db.get(Dimension, run_id)
                if run is None or (
                    summary is not None
                    and partition.queue_state != "repair_required"
                    and (
                        _outdated_shape(summary.data)
                        or _descriptor_origin_stale(run, dimension)
                    )
                ):
                    # Upgrade the published shape from numeric projection rows.
                    # Migrations 0058/0060 queue existing summaries without replaying history.
                    hours = {_hour(dimension.timestamp)} if dimension else set()
                    if run:
                        hours.add(_hour(run.started_at or run.created_at))
                    _lock_buckets(db, partition.project_key, hours)
                    refresh_run_summary(db, run_id, partition.last_applied_version)
                if partition.queue_state != "repair_required":
                    partition.queue_state = "ready"
            elif partition.queue_state != "repair_required":
                partition.queue_state = "backfill"
            partition.oldest_pending_event = None
            partition.updated_at = now
            partition.lease_owner = partition.lease_until = None
            return 0
    # Source writes lock execution rows before the outbox partition. This worker
    # only reads source dimensions under MVCC; it never requests a source lock.
    dimension = db.get(Dimension, run_id)
    hours = {_hour(dimension.timestamp)} if dimension else set()
    if run:
        hours.add(_hour(run.started_at or run.created_at))
    _lock_buckets(db, partition.project_key, hours)
    try:
        with db.begin_nested():
            apply_events(db, events)
        accepted = events
    except Exception:
        logger.warning(
            "Dashboard batch apply failed for partition %s; applying %d events one by one",
            run_id,
            len(events),
            exc_info=True,
        )
        accepted = []
        for event in events:
            try:
                with db.begin_nested():
                    apply_event(db, event)
            except Exception as exc:
                # A failed event rolls back only its own numeric deltas. Prior
                # events retain their watermark; unrelated partitions proceed.
                event.attempt_count += 1
                partition.retry_count += 1
                partition.last_error = str(exc)[:2000]
                if (
                    isinstance(exc, ValueError)
                    or event.attempt_count >= MAX_EVENT_ATTEMPTS
                ):
                    _upsert_ignore(
                        db,
                        DeadLetter,
                        dict(
                            event_id=event.event_id,
                            project_key=event.project_key,
                            partition_key=event.partition_key,
                            source_version=event.source_version,
                            error=partition.last_error,
                        ),
                        ["event_id"],
                    )
                    event.published_at = now
                    partition.queue_state = "repair_required"
                    logger.warning(
                        "Dashboard event %s of partition %s dead-lettered after %d attempts",
                        event.event_id,
                        run_id,
                        event.attempt_count,
                        exc_info=True,
                    )
                else:
                    logger.debug(
                        "Dashboard event %s of partition %s failed; will retry",
                        event.event_id,
                        run_id,
                        exc_info=True,
                    )
                    break
            accepted.append(event)
    db.flush()
    remaining = db.scalar(
        select(func.min(Change.created_at)).where(
            Change.partition_key == run_id, Change.published_at.is_(None)
        )
    )
    if accepted:
        version = max(event.source_version for event in accepted)
        terminal = run is not None and getattr(run.status, "value", run.status) not in {
            "RUNNING",
            "PENDING",
        }
        # A terminal source row may be newer than this bounded event batch.
        # Retain the last published descriptor/numbers until all its committed
        # events are applied (the workflow status itself is mirrored into the
        # dimension row by the source transaction: dashboard_outbox
        # .publish_run_status). Source commits wait on our partition row lock,
        # so a live run's rebuild may be deferred until after commit.
        if not terminal and defer_live_refresh:
            ensure_pending_summary(db, run_id, version)
            _note_live_refresh(db, run_id, "deferred")
        elif (remaining is None and partition.backfill_complete) or not terminal:
            refresh_run_summary(db, run_id, version)
            _note_live_refresh(db, run_id, "final" if terminal else "refreshed")
        else:
            ensure_pending_summary(db, run_id, version)
        partition.last_applied_version = max(partition.last_applied_version, version)
    partition.oldest_pending_event = remaining
    if partition.queue_state != "repair_required":
        partition.queue_state = (
            "pending"
            if remaining is not None
            else "ready" if partition.backfill_complete else "backfill"
        )
    partition.lease_owner = partition.lease_until = None
    partition.updated_at = now
    return len(accepted)


def refresh_live_summary(db, run_id, *, skip_locked=False):
    """Rebuild a live run's summary without the partition lock.

    Runs in its own short transaction after ``process_partition`` committed
    the run's events and watermark. Takes the shared bucket locks and the
    summary row only (the same order as ``process_partition``), never the
    partition row ingest waits on. The watermark is read first, so the
    numeric records read after the locks are at least that new. A terminal or
    deleted run is skipped: its final publication belongs to the partition
    transaction. Returns whether a summary was rebuilt.

    With ``skip_locked`` (PostgreSQL) a bucket or summary row held by another
    transaction raises ``RowBusy`` at once instead of stalling the worker for
    ``lock_timeout``; the caller keeps the rebuild pending. ``SKIP LOCKED`` is
    used rather than ``NOWAIT`` because each NOWAIT miss is a server ERROR
    (55P03) that PostgreSQL logs with its statement, every refresh interval.
    """
    from qym_platform.db.models import Run

    db.info["dashboard_projection_worker"] = True
    partition = db.get(Partition, run_id)
    if partition is None or partition.queue_state == "deleted":
        return False
    version = partition.last_applied_version
    run = db.get(Run, run_id)
    if run is None or db.get(Summary, run_id) is None:
        return False
    dimension = db.get(Dimension, run_id)
    hours = {_hour(run.started_at or run.created_at)}
    if dimension is not None:
        hours.add(_hour(dimension.timestamp))
    _lock_buckets(db, partition.project_key, hours, skip_locked=skip_locked)
    summary = db.execute(
        select(Summary)
        .where(Summary.run_key == run_id)
        .with_for_update(skip_locked=skip_locked)
        .execution_options(populate_existing=True)
    ).scalar_one_or_none()
    if skip_locked and summary is None:
        # It existed above, so it is held (or was deleted meanwhile: the next
        # tick finds no summary and drops the rebuild).
        raise RowBusy(f"dashboard summary of run {run_id} is held by another transaction")
    run = db.get(Run, run_id, populate_existing=True)
    if (
        run is None
        or run.deleted_at is not None
        or getattr(run.status, "value", run.status) not in {"RUNNING", "PENDING"}
    ):
        return False
    refresh_run_summary(db, run_id, version)
    return True


def bootstrap_partitions(db, *, limit=100):
    from qym_platform.db.models import Run

    db.info["dashboard_projection_worker"] = True
    runs = list(
        db.execute(
            select(Run.id, Run.project_id)
            .outerjoin(Partition, Partition.partition_key == Run.id)
            .where(Partition.partition_key.is_(None), Run.deleted_at.is_(None))
            .order_by(func.coalesce(Run.started_at, Run.created_at).desc(), Run.id)
            .limit(limit)
        )
    )
    for run_id, project in runs:
        _upsert_partition(db.connection(), run_id, project, 0, datetime.utcnow())
    return len(runs)


def reconcile_summary_shapes(db, *, limit=100):
    """Recover upgrades consumed by an older worker during rolling deployment."""
    from qym_platform.db.models import DatasetVersion, Run, RunOrigin

    # Official runs published before descriptors carried ``origin`` would list
    # as local, and runs linked to an experiment job published before
    # ``versioning`` (0078) would not match versioning filters; only those few
    # are requeued (``origin`` and ``experiment_job_id`` are indexed).
    stale_origin = (
        select(Dimension.run_key)
        .join(Run, Run.id == Dimension.run_key)
        .where(
            or_(
                and_(
                    Run.origin == RunOrigin.OFFICIAL,
                    Dimension.descriptor["origin"].as_string().is_(None),
                ),
                and_(
                    Run.experiment_job_id.isnot(None),
                    Dimension.descriptor["versioning"].as_string().is_(None),
                ),
                and_(
                    Run.experiment_job_id.isnot(None),
                    Dimension.descriptor[("experiment", "id")].as_string().isnot(None),
                    Dimension.descriptor[("experiment", "latency_sensitive")]
                    .as_string()
                    .is_(None),
                ),
                # Runs on a dataset version published before descriptors carried
                # the version's status (``dataset_version_id`` is indexed). The
                # version row must exist, or the status stays null for ever.
                and_(
                    Run.dataset_version_id.in_(select(DatasetVersion.id)),
                    Dimension.descriptor["dataset_version_status"]
                    .as_string()
                    .is_(None),
                ),
            )
        )
    )
    outdated = (
        select(Summary.run_key)
        .join(Run, Run.id == Summary.run_key)
        .where(
            Run.deleted_at.is_(None),
            Summary.projection_revision > 0,
            or_(
                Summary.data["task_error_count"].as_integer().is_(None),
                Summary.data["summary_shape"].as_integer().is_(None),
                Summary.data["summary_shape"].as_integer() < SUMMARY_SHAPE,
                Summary.run_key.in_(stale_origin),
            ),
        )
    )
    eligible = (
        Partition.queue_state == "ready",
        Partition.backfill_complete.is_(True),
        Partition.partition_key.in_(outdated),
        or_(
            Partition.lease_until.is_(None), Partition.lease_until <= datetime.utcnow()
        ),
    )
    keys = list(
        db.scalars(
            select(Partition.partition_key)
            .where(*eligible)
            .order_by(Partition.updated_at, Partition.partition_key)
            .limit(limit)
            .with_for_update(skip_locked=True)
        )
    )
    if not keys:
        return 0
    # Recheck eligibility and preserve publications, revisions and event markers.
    result = db.execute(
        update(Partition)
        .where(Partition.partition_key.in_(keys), *eligible)
        .values(queue_state="pending", updated_at=datetime.utcnow())
        .execution_options(synchronize_session=False)
    )
    return result.rowcount


def backfill_partition(db, run_id, *, chunk_size=500):
    """Resume a bounded source partition while live transactional events continue."""
    from qym_platform.db.models import (
        Run,
        RunEvent,
        RunItem,
        RunItemAttempt,
        RunItemPassScore,
        RunItemScore,
    )

    db.info["dashboard_projection_worker"] = True
    partition = db.get(Partition, run_id)
    if partition is None:
        return 0
    deleted_at = db.scalar(select(Run.deleted_at).where(Run.id == run_id))
    if deleted_at is not None:
        return 0
    if partition.queue_state == "deleted":
        # Commit this reset before the next tick takes any source row locks.
        request_dashboard_repair(db, run_id, publish=False)
        return 0
    if partition.backfill_complete:
        return 0
    source_types = [
        ("item", RunItem),
        ("score", RunItemScore),
        ("pass_score", RunItemPassScore),
        ("attempt", RunItemAttempt),
        ("event", RunEvent),
    ]
    position = next(
        (
            i
            for i, (name, _) in enumerate(source_types)
            if name == partition.backfill_kind
        ),
        0,
    )
    kind, model = source_types[position]
    query = source_snapshot_query(model)
    # Reuse the existing (run_id, sequence) event index for bounded keyset scans.
    cursor_column = RunEvent.sequence if model is RunEvent else model.id
    query = (
        query.where(model.run_id == run_id, cursor_column > partition.backfill_cursor)
        .order_by(cursor_column)
        .limit(chunk_size)
        # Row locks keep a concurrent live update from being versioned behind
        # this snapshot (test_concurrent_backfill_and_live_update_preserve_lock_order).
        # The cost is bounded: 500 rows per chunk, once per historical run.
        .with_for_update()
    )
    rows = [source_snapshot_object(model, row) for row in db.execute(query)]
    next_position = position
    if len(rows) < chunk_size:
        next_position += 1
        # Probe empty later stages before taking the partition lock. Never lock
        # rows in another source table while holding that lock: live writes take
        # source locks first. Concurrent inserts remain covered by their outbox.
        while next_position < len(source_types):
            _, following = source_types[next_position]
            following_cursor = (
                following.sequence if following is RunEvent else following.id
            )
            present = db.scalar(
                select(following_cursor)
                .where(following.run_id == run_id, following_cursor > 0)
                .order_by(following_cursor)
                .limit(1)
            )
            if present is not None:
                break
            next_position += 1
    expected_cursor, expected_kind = partition.backfill_cursor, partition.backfill_kind
    db.refresh(partition, with_for_update=True)
    if (
        partition.backfill_cursor != expected_cursor
        or partition.backfill_kind != expected_kind
        or partition.backfill_complete
    ):
        return 0
    if partition.backfill_kind == "item" and partition.backfill_cursor == 0:
        partition.backfill_source_version = partition.last_enqueued_version
    if rows:
        selected = rows
        if model is RunEvent:
            selected = [
                row
                for row in rows
                if (numbers := execution_event_numbers(row.type, row.payload))[
                    "item_id"
                ]
                and (numbers["error"] or numbers["retry_count"])
            ]
        enqueue_snapshots(db.connection(), [snapshot(row) for row in selected])
        partition.backfill_cursor = (
            rows[-1].sequence if model is RunEvent else rows[-1].id
        )
    if len(rows) < chunk_size:
        if next_position < len(source_types):
            partition.backfill_kind = source_types[next_position][0]
            partition.backfill_cursor = 0
        else:
            run = db.get(Run, run_id)
            if run:
                enqueue_snapshots(db.connection(), [snapshot(run)])
            partition.backfill_complete = True
    return len(rows)


def drain_dashboard_changes(db, *, max_partitions=20, max_events=500):
    """One bounded worker tick; no request handler calls this function."""
    db.info["dashboard_projection_worker"] = True
    db.flush()
    partitions = scheduled_partitions(db, limit=max_partitions)
    processed = 0
    for run_id in partitions:
        backfill_partition(db, run_id, chunk_size=max_events)
        processed += process_partition(db, run_id, max_events=max_events)
    return processed


def prune_dashboard_state(db, *, before=None, limit=1000):
    """Prune old tombstones only after all source events have crossed watermark."""
    before = before or datetime.utcnow() - MAX_LATE_EVENT_AGE
    candidates = list(
        db.scalars(
            select(Record.id)
            .join(Partition, Partition.partition_key == Record.run_key)
            .where(
                Record.present.is_(False),
                Record.updated_at < before,
                Partition.last_applied_version >= Partition.last_enqueued_version,
                Partition.queue_state == "ready",
                Partition.lease_until.is_(None),
            )
            .limit(limit)
        )
    )
    if candidates:
        db.execute(
            delete(RecordCause).where(RecordCause.record_state_id.in_(candidates))
        )
        db.execute(delete(Record).where(Record.id.in_(candidates)))
    return len(candidates)


def prune_dashboard_events(db, *, before=None, limit=1000):
    """Bounded retention of published outbox rows behind settled watermarks.

    Published rows of a deleted run's partition go too, at any age (C074):
    deletion removes the publication, and a restore rebuilds from source instead
    of replaying them, so nothing reads them again. Without this they stayed
    until the run purge, which never comes with retention off, and every prune
    rescanned them.
    """
    before = before or datetime.utcnow() - MAX_LATE_EVENT_AGE
    settled = and_(
        Partition.queue_state == "ready",
        Partition.last_applied_version >= Change.source_version,
        Change.created_at < before,
    )
    versions = list(
        db.scalars(
            select(Change.source_version)
            .join(Partition, Partition.partition_key == Change.partition_key)
            .where(
                Change.published_at.isnot(None),
                or_(settled, Partition.queue_state == "deleted"),
                Partition.lease_until.is_(None),
            )
            .order_by(Change.source_version)
            .limit(limit)
        )
    )
    if versions:
        db.execute(delete(EventCause).where(EventCause.source_version.in_(versions)))
        db.execute(delete(Change).where(Change.source_version.in_(versions)))
    return len(versions)


def dashboard_freshness(db, project_ids):
    """Return the durable revision and lag for the caller's authorized projects."""
    from qym_platform.db.models import Run

    projects = list(project_ids)
    publication_missing = or_(
        func.coalesce(Summary.projection_revision, 0) == 0,
        Dimension.present.is_(False),
    )

    # Include membership, including revision-zero pending runs. A sum alone
    # misses their insertion and can collide after a purge and publication.
    # Review actions and deletes change the list row's status and visibility
    # at once; a published run also moves its revision, but a pending
    # (revision-zero) run must stay pending, so both columns are hashed too.
    # Read only identity/revision columns, in deterministic order.
    def catalog(*columns):
        return (
            select(*columns)
            .select_from(Summary)
            .outerjoin(Dimension, Dimension.run_key == Summary.run_key)
            .where(Summary.project_key.in_(projects))
        )

    if db.get_bind().dialect.name == "postgresql":
        from sqlalchemy import String, cast, literal_column
        from sqlalchemy.dialects.postgresql import aggregate_order_by

        # Every list request reads this; hash inside the database instead of
        # streaming one row per run of the project into Python.
        member = func.concat_ws(
            ":",
            Summary.run_key,
            func.coalesce(Summary.projection_revision, 0),
            func.coalesce(cast(Dimension.present, String), "null"),
            func.coalesce(Dimension.status, ""),
            case((Dimension.hidden_at.is_(None), "shown"), else_="hidden"),
        )
        revision, digest = db.execute(
            catalog(
                func.coalesce(func.sum(Summary.projection_revision), 0),
                # sha256, not md5: md5() fails on FIPS-mode servers.
                func.encode(
                    func.sha256(
                        func.convert_to(
                            func.coalesce(
                                func.string_agg(
                                    member,
                                    aggregate_order_by(
                                        literal_column("','"), Summary.run_key
                                    ),
                                ),
                                "",
                            ),
                            "UTF8",
                        )
                    ),
                    "hex",
                ),
            )
        ).one()
        catalog_revision = f"pg:{digest}"
    else:
        revision = 0
        catalog_hash = hashlib.sha256()
        for run_key, published_revision, present, status, hidden_at in db.execute(
            catalog(
                Summary.run_key,
                Summary.projection_revision,
                Dimension.present,
                Dimension.status,
                Dimension.hidden_at,
            )
            .order_by(Summary.run_key)
            .execution_options(yield_per=1000)
        ):
            revision += int(published_revision or 0)
            catalog_hash.update(
                json.dumps(
                    [
                        run_key,
                        published_revision,
                        present,
                        status,
                        hidden_at is not None,
                    ],
                    separators=(",", ":"),
                ).encode()
            )
        catalog_revision = catalog_hash.hexdigest()
    pending, oldest, backfilling, unpublished, failed = db.execute(
        select(
            func.count(),
            func.min(Partition.oldest_pending_event),
            func.sum(
                case(
                    (
                        or_(
                            Partition.backfill_complete.is_(False),
                            # Finishing the source scan can leave events to drain
                            # before the first complete summary is published.
                            and_(
                                Partition.backfill_kind.in_(("attempt", "event")),
                                publication_missing,
                            ),
                        ),
                        1,
                    ),
                    else_=0,
                )
            ),
            func.sum(case((publication_missing, 1), else_=0)),
            func.sum(case((Partition.queue_state == "repair_required", 1), else_=0)),
        )
        .select_from(Partition)
        .outerjoin(Run, Run.id == Partition.partition_key)
        .outerjoin(Summary, Summary.run_key == Partition.partition_key)
        .outerjoin(Dimension, Dimension.run_key == Partition.partition_key)
        .where(
            Partition.project_key.in_(projects),
            Run.deleted_at.is_(None),
            or_(
                Partition.queue_state != "ready",
                Partition.last_applied_version < Partition.last_enqueued_version,
            ),
        )
    ).one()
    return {
        "revision": int(revision),
        "catalog_revision": catalog_revision,
        "freshness": {
            "updating": bool(pending),
            "pending_partitions": int(pending),
            "backfilling": bool(backfilling),
            "unpublished_runs": int(unpublished or 0),
            "failed_partitions": int(failed or 0),
            "oldest_pending_at": oldest.isoformat() + "Z" if oldest else None,
        },
    }


def repair_dirty_buckets(db, *, limit=20, budget_seconds=0.2):
    keys = list(
        db.execute(
            select(Bucket.project_key, Bucket.bucket_key, Bucket.granularity)
            .where(Bucket.extrema_state.in_(["dirty_known", "unknown", "rebuilding"]))
            .order_by(
                case((Bucket.extrema_state == "dirty_known", 0), else_=1),
                Bucket.bucket_key.desc(),
                Bucket.project_key,
                Bucket.granularity,
            )
            .limit(limit)
        )
    )
    deadline = time.monotonic() + budget_seconds if budget_seconds else None
    repaired = 0
    for project, bucket, granularity in keys:
        repair_extrema(db, project, bucket, granularity)
        repaired += 1
        if deadline is not None and time.monotonic() >= deadline:
            break
    return repaired


def reconcile_expired_dashboard_runs(db, *, now=None, timeout_seconds=None, limit=100):
    """Bounded active-run maintenance; dashboard reads remain source-free."""
    from qym_platform.db.models import Run, RunWorkflowStatus
    from qym_platform.services.run_lifecycle import reconcile_stale_running_run
    from qym_platform.settings import PlatformSettings

    now = now or datetime.utcnow()
    timeout_seconds = timeout_seconds or PlatformSettings().run_stale_timeout_seconds
    cutoff = now - timedelta(seconds=timeout_seconds)
    last_seen = func.coalesce(Run.last_event_at, Run.started_at, Run.created_at)
    runs = list(
        db.scalars(
            select(Run)
            .where(
                Run.deleted_at.is_(None),
                Run.status == RunWorkflowStatus.RUNNING,
                last_seen <= cutoff,
            )
            .order_by(last_seen, Run.id)
            .limit(limit)
            .with_for_update(skip_locked=True)
            .execution_options(populate_existing=True)
        )
    )
    changed = sum(
        bool(reconcile_stale_running_run(run, timeout_seconds=timeout_seconds, now=now))
        for run in runs
    )
    # This is a source mutation, so use the transactional outbox hooks.
    db.flush()
    return changed


def request_dashboard_repair(db, run_id, *, publish=True):
    """Explicit operator repair: reset one partition, retain failure evidence.

    Tombstones and versions remain available to reject old redeliveries. The
    resumed source backfill allocates new versions under source row locks.
    """
    db.info["dashboard_projection_worker"] = True
    partition = db.get(Partition, run_id, with_for_update=True)
    if partition is None:
        return False
    barrier = partition.last_enqueued_version
    # The explicit source rebuild replaces every committed event at this repair
    # boundary. Retire those pending snapshots before scanning, otherwise an old
    # UPSERT could resurrect an item whose DELETE entered the dead-letter queue.
    db.execute(
        update(Change)
        .where(
            Change.partition_key == run_id,
            Change.published_at.is_(None),
            Change.source_version <= barrier,
        )
        .values(published_at=datetime.utcnow())
    )
    partition.last_applied_version = max(partition.last_applied_version, barrier)
    partition.backfill_source_version = barrier
    dimension = db.get(Dimension, run_id)
    hours = list(
        db.scalars(select(Record.bucket_key).where(Record.run_key == run_id).distinct())
    )
    _lock_buckets(db, partition.project_key, hours)
    _move_numeric_records(
        db,
        run_id,
        partition.project_key,
        bool(dimension and dimension.present),
        False,
        None,
        barrier,
        tombstone=True,
    )
    db.execute(
        update(Record)
        .where(Record.run_key == run_id, Record.applied_source_version < barrier)
        .values(applied_source_version=barrier, updated_at=datetime.utcnow())
    )
    partition.backfill_complete = False
    partition.backfill_kind, partition.backfill_cursor = "item", 0
    partition.queue_state = "backfill"
    partition.last_error = None
    partition.retry_count = 0
    partition.lease_owner = partition.lease_until = None
    partition.oldest_pending_event = datetime.utcnow()
    db.flush()
    if publish:
        refresh_run_summary(db, run_id, partition.last_applied_version)
    return True


def scheduled_partitions(db, *, limit=20):
    """Keep live runs responsive while reserving capacity for historical repair."""
    from qym_platform.db.models import Run

    eligible = (
        select(Partition.partition_key)
        .outerjoin(Run, Run.id == Partition.partition_key)
        .where(
            or_(
                Partition.queue_state.in_(("pending", "backfill")),
                and_(Partition.queue_state == "deleted", Run.deleted_at.is_(None)),
                and_(
                    Partition.queue_state == "repair_required",
                    Run.deleted_at.isnot(None),
                ),
            ),
            or_(
                Partition.lease_until.is_(None),
                Partition.lease_until <= datetime.utcnow(),
            ),
        )
        .order_by(
            case((Partition.oldest_pending_event.is_(None), 1), else_=0),
            Partition.updated_at,
            Partition.partition_key,
        )
    )
    urgent = or_(
        and_(Partition.backfill_complete.is_(True), Partition.queue_state != "deleted"),
        Run.status.in_(("RUNNING", "PENDING")),
        Run.deleted_at.isnot(None),
        Run.id.is_(None),
    )
    live = list(db.scalars(eligible.where(urgent).limit(max(1, limit * 3 // 4))))
    # Finish a small group before opening more historical runs. Cycling every
    # run after each source chunk can leave an entire project unpublished for
    # minutes. Within each project, prefer first publications, resumable work,
    # then recent runs. Interleave projects so one large history cannot monopolize
    # all historical slots.
    in_progress = and_(
        Partition.queue_state != "deleted",
        or_(Partition.backfill_kind != "item", Partition.backfill_cursor > 0),
    )
    published_projects = (
        select(Summary.project_key)
        .join(Dimension, Dimension.run_key == Summary.run_key)
        .where(
            Summary.projection_revision > 0,
            Dimension.present.is_(True),
            Dimension.status.notin_(("RUNNING", "PENDING")),
        )
        .distinct()
        .subquery()
    )
    historical = (
        eligible.where(~urgent)
        .outerjoin(Summary, Summary.run_key == Partition.partition_key)
        .outerjoin(Dimension, Dimension.run_key == Partition.partition_key)
        .outerjoin(
            published_projects,
            published_projects.c.project_key == Partition.project_key,
        )
        .order_by(None)
        .add_columns(
            Partition.updated_at.label("queued_at"),
            published_projects.c.project_key.label("published_project"),
            func.row_number()
            .over(
                partition_by=Partition.project_key,
                order_by=(
                    case(
                        (
                            or_(
                                func.coalesce(Summary.projection_revision, 0) == 0,
                                Dimension.present.is_(False),
                            ),
                            0,
                        ),
                        else_=1,
                    ),
                    case((in_progress, 0), else_=1),
                    func.coalesce(Run.started_at, Run.created_at).desc(),
                    Partition.partition_key,
                ),
            )
            .label("project_rank"),
        )
        .subquery()
    )
    history = list(
        db.scalars(
            select(historical.c.partition_key)
            # An empty project needs its first completed run before a larger
            # batch. Expand to normal throughput once that publication commits.
            .where(
                or_(
                    historical.c.published_project.isnot(None),
                    historical.c.project_rank == 1,
                )
            )
            .order_by(
                historical.c.project_rank,
                historical.c.queued_at,
                historical.c.partition_key,
            )
            .limit(max(0, limit - len(live)))
        )
    )
    selected = live + history
    if len(selected) < limit:
        selected += list(
            db.scalars(
                eligible.where(urgent, Partition.partition_key.notin_(selected)).limit(
                    limit - len(selected)
                )
            )
        )
    return selected


# A rolling deploy finishes within this many seconds of a worker start (C184).
SHAPE_CHECK_WINDOW = 30 * 60
SHAPE_CHECK_INTERVAL = 60 * 60


# Seconds between two outbox retention passes (C074).
EVENT_PRUNE_INTERVAL = 60.0


def worker_options(settings) -> dict:
    """``DashboardSummaryWorker`` keyword arguments from the platform settings.

    One place for the app and the workers service, so both read the same
    ``QYM_DASHBOARD_WORKER_*`` variables.
    """
    return dict(
        interval=settings.dashboard_worker_interval_seconds,
        max_partitions=settings.dashboard_worker_max_partitions,
        max_events=settings.dashboard_worker_max_events,
        backfill_chunk=settings.dashboard_worker_backfill_chunk,
        live_refresh_interval=settings.dashboard_live_refresh_seconds,
        event_prune_interval=settings.dashboard_event_prune_interval_seconds,
    )


class DashboardSummaryWorker:
    """A restart-safe polling worker with bounded transactions and owned sessions.

    The database is the queue. Multiple application processes may run a worker;
    partition row locks and shared bucket lock ordering serialize their updates.
    Each tick commits partitions separately so a noisy run cannot delay others.

    Ingest's outbox waits on the partition row and source rows this worker
    locks, so each lock is held briefly: a backfill chunk (source row locks)
    commits before the partition's events are applied, and a live run's
    summary is rebuilt after that commit, in its own transaction, at most once
    per ``live_refresh_interval`` seconds (the first rebuild this process sees
    for a run, and every terminal publication, stay in the partition
    transaction).
    """

    # Live runs whose last rebuild time this process remembers.
    LIVE_REFRESH_MAX_RUNS = 1024

    def __init__(
        self,
        session_factory,
        *,
        interval=1.0,
        max_partitions=20,
        max_events=500,
        backfill_chunk=200,
        live_refresh_interval=2.0,
        event_prune_interval=EVENT_PRUNE_INTERVAL,
    ):
        self.session_factory = session_factory
        self.interval = interval
        self.max_partitions = max_partitions
        self.max_events = max_events
        # Source rows locked per backfill transaction.
        self.backfill_chunk = max(1, min(backfill_chunk, max_events))
        self.live_refresh_interval = live_refresh_interval
        self.event_prune_interval = float(event_prune_interval)
        # Rebuilds skipped because a row was busy (diagnostics; see _refresh_live_summaries).
        self.live_refresh_busy = 0
        # run_id -> [monotonic time of the last rebuild, rebuild pending]
        self._live_refresh = OrderedDict()
        self._stop = threading.Event()
        self._thread = None
        self._lock = threading.Lock()
        self._logger = get_logger(__name__)
        self._made_progress = False
        # Discovery/reconcile scans are cheap but need not run 20x per second.
        self._next_reconcile = 0.0
        self._next_bootstrap = 0.0
        self._started = time.monotonic()
        self._next_shape_check = 0.0
        # Outbox retention needs no 1 s cadence: it runs at most once a minute (C074).
        self._next_event_prune = 0.0

    def start(self):
        with self._lock:
            if self._thread and self._thread.is_alive():
                return
            self._stop.clear()
            self._thread = threading.Thread(
                target=self._run, name="qym-dashboard-summary", daemon=True
            )
            self._thread.start()

    def is_alive(self):
        thread = self._thread
        return bool(thread and thread.is_alive())

    def stop(self, *, timeout=10.0):
        self._stop.set()
        thread = self._thread
        if thread and thread is not threading.current_thread():
            thread.join(timeout=timeout)
        return not thread or not thread.is_alive()

    def tick(self):
        self._made_progress = False
        now = time.monotonic()
        with self.session_factory() as db:
            if now >= self._next_reconcile:
                self._next_reconcile = now + 5.0
                reconcile_expired_dashboard_runs(db, limit=self.max_partitions)
                db.commit()
            # Bulk imports can bypass ORM outbox hooks. Discover a bounded
            # number of unregistered runs instead of leaving them invisible.
            if now >= self._next_bootstrap:
                found = bootstrap_partitions(db, limit=self.max_partitions * 5)
                db.commit()
                # Keep discovering quickly while there is a backlog; otherwise every 30 s.
                self._next_bootstrap = now + (0.0 if found else 30.0)
            if now >= self._next_shape_check:
                # Old-shape summaries come from an older worker during a rolling
                # deploy, so the full rescan runs every 30 s only in the first
                # SHAPE_CHECK_WINDOW after this worker starts, then hourly (C184).
                reshaped = reconcile_summary_shapes(db, limit=self.max_partitions * 5)
                db.commit()
                after_deploy = now - self._started < SHAPE_CHECK_WINDOW
                self._next_shape_check = now + (
                    0.0 if reshaped else 30.0 if after_deploy else SHAPE_CHECK_INTERVAL
                )
            partitions = scheduled_partitions(db, limit=self.max_partitions)
        processed = 0
        failed = False
        for run_id in partitions:
            if self._stop.is_set():
                break
            try:
                with self.session_factory() as db:
                    db.info["dashboard_projection_worker"] = True
                    scanned = backfill_partition(
                        db, run_id, chunk_size=self.backfill_chunk
                    )
                    # Release the source row locks before taking the partition
                    # and bucket locks; each step is idempotent on its own.
                    db.commit()
                    applied = process_partition(
                        db,
                        run_id,
                        max_events=self.max_events,
                        defer_live_refresh=run_id in self._live_refresh,
                    )
                    live = db.info.pop("dashboard_live_refresh", {})
                    db.commit()
                    self._note_live(live)
                    if applied:
                        self._store_step_latency(run_id)
                    processed += applied
                    self._made_progress |= bool(scanned or applied)
            except Exception as exc:
                failed = True
                self._logger.exception(
                    "Dashboard projection failed for partition %s", run_id
                )
                # Persist a visible retry boundary even when projection repair
                # itself failed outside an individual event savepoint.
                try:
                    with self.session_factory() as db:
                        db.info["dashboard_projection_worker"] = True
                        partition = db.get(Partition, run_id, with_for_update=True)
                        if partition is None:
                            continue
                        partition.last_error = str(exc)[:2000]
                        partition.retry_count += 1
                        partition.updated_at = datetime.utcnow()
                        partition.lease_owner = partition.lease_until = None
                        if partition.retry_count >= MAX_EVENT_ATTEMPTS:
                            failed_events = list(
                                db.scalars(
                                    select(Change)
                                    .where(
                                        Change.partition_key == run_id,
                                        Change.published_at.is_(None),
                                    )
                                    .order_by(Change.source_version)
                                    .limit(self.max_events)
                                )
                            )
                            for change in failed_events:
                                _upsert_ignore(
                                    db,
                                    DeadLetter,
                                    dict(
                                        event_id=change.event_id,
                                        project_key=change.project_key,
                                        partition_key=run_id,
                                        source_version=change.source_version,
                                        error=partition.last_error,
                                    ),
                                    ["event_id"],
                                )
                                change.attempt_count = max(
                                    change.attempt_count, partition.retry_count
                                )
                                change.published_at = datetime.utcnow()
                            partition.queue_state = "repair_required"
                        db.commit()
                except Exception:
                    self._logger.exception("Could not persist dashboard worker failure")
        self._refresh_live_summaries()
        with self.session_factory() as db:
            db.info["dashboard_projection_worker"] = True
            repair_dirty_buckets(db, limit=self.max_partitions)
            prune_dashboard_state(db, limit=self.max_events)
            now = time.monotonic()
            if now >= self._next_event_prune:
                self._next_event_prune = now + self.event_prune_interval
                prune_dashboard_events(db, limit=self.max_events)
            db.commit()
        self._made_progress &= not failed
        return processed

    def _note_live(self, states):
        """Record what a committed partition transaction published."""
        now = time.monotonic()
        for run_id, state in states.items():
            if state == "final":
                self._live_refresh.pop(run_id, None)
            elif state == "refreshed":
                self._live_refresh[run_id] = [now, False]
                self._live_refresh.move_to_end(run_id)
            elif state == "deferred":
                entry = self._live_refresh.setdefault(run_id, [now, True])
                entry[1] = True
        # Bound the map: forget the oldest runs with no rebuild pending. A
        # forgotten live run's next batch rebuilds inside its partition
        # transaction again, so nothing is lost.
        if len(self._live_refresh) > self.LIVE_REFRESH_MAX_RUNS:
            for run_id in [
                key for key, (_, pending) in self._live_refresh.items() if not pending
            ][: len(self._live_refresh) - self.LIVE_REFRESH_MAX_RUNS]:
                del self._live_refresh[run_id]

    def _store_step_latency(self, run_id):
        """Keep the run page's step-latency summary stored after this worker published the run (C022).

        Its own short transaction after the partition commit, so the span scan never holds the partition lock.
        A finished run is built once (its fingerprint then holds); a live one at most every
        ``LIVE_SUMMARY_REBUILD``. A failure is logged: the run page then builds the summary on read.
        """
        from qym_platform.api.step_latency import refresh_stored_summary
        from qym_platform.db.models import Run

        try:
            with self.session_factory() as db:
                db.info["dashboard_projection_worker"] = True
                run = db.get(Run, run_id)
                if run is None or run.deleted_at is not None:
                    return
                refresh_stored_summary(db, run)
                db.commit()
        except Exception:
            self._logger.exception(
                "Step-latency summary refresh failed for run %s", run_id
            )

    def _refresh_live_summaries(self, *, force=False):
        """Rebuild deferred live summaries whose throttle interval elapsed.

        Each rebuild is its own short transaction without the partition lock.
        A failed rebuild stays pending and is retried after the interval. A
        bucket or summary row held by another transaction (an API write, a
        second loop process) is not waited for: the rebuild is skipped for
        this tick and counted in ``live_refresh_busy``, so one busy row never
        stalls the loop for ``lock_timeout``.
        """
        now = time.monotonic()
        due = [
            run_id
            for run_id, (last, pending) in self._live_refresh.items()
            if pending and (force or now - last >= self.live_refresh_interval)
        ]
        for run_id in due:
            if self._stop.is_set() and not force:
                break
            entry = self._live_refresh.get(run_id)
            if entry is None:
                continue
            entry[0] = time.monotonic()
            try:
                with self.session_factory() as db:
                    db.info["dashboard_projection_worker"] = True
                    rebuilt = refresh_live_summary(db, run_id, skip_locked=True)
                    db.commit()
                if rebuilt:
                    self._store_step_latency(run_id)
                entry[1] = False
                self._live_refresh.move_to_end(run_id)
            except Exception as exc:
                if is_lock_busy(exc):
                    self.live_refresh_busy += 1
                    self._logger.debug(
                        "Dashboard live summary refresh for partition %s skipped: "
                        "a row is held by another transaction; retried in %.1fs",
                        run_id,
                        self.live_refresh_interval,
                    )
                    continue
                self._logger.exception(
                    "Dashboard live summary refresh failed for partition %s", run_id
                )

    def _run(self):
        while not self._stop.is_set():
            try:
                self.tick()
            except Exception:
                self._made_progress = False
                # Startup before migrations or a transient DB outage must not
                # lose the durable queue or terminate the background worker.
                self._logger.exception("Dashboard summary worker tick failed")
            # Keep draining committed work; retain the normal interval when idle
            # or failing. A short pause leaves capacity for API and live writes.
            self._stop.wait(
                min(self.interval, 0.05) if self._made_progress else self.interval
            )
