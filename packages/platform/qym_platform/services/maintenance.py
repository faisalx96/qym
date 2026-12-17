"""Operator maintenance jobs: queued in the database, executed by the worker.

A job handler implements ``step(ctx) -> bool``: do one bounded unit of work
(a batch of deletes, one index, one table), persist its cursor in
``ctx.progress`` and return ``True`` when finished. The runner commits after
every step and re-reads the row, so cancel requests and pod restarts are honoured
at step granularity. Handlers must be idempotent per step.

Statements that cannot run inside a transaction (``VACUUM``,
``CREATE INDEX CONCURRENTLY``) use ``ctx.autocommit()``.
"""

from __future__ import annotations

import math
import re
import socket
import threading
import time
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any, Callable, Dict, Iterator, List, Optional, Tuple
from uuid import uuid4

from sqlalchemy import Integer, Text, bindparam, column, delete, func
from sqlalchemy import inspect as sa_inspect
from sqlalchemy import select, text, update
from sqlalchemy import values as sa_values
from sqlalchemy.engine import Engine
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from qym_platform.db.maintenance_models import MaintenanceJob
from qym_platform.db.migration_helpers import (
    COLUMN_TYPE_CONVERSIONS,
    COVERING_SCORE_INDEX,
    COVERING_SPAN_INDEX,
)
from qym_platform.log import get_logger

logger = get_logger(__name__)

LEASE_SECONDS = 120
# While one step runs, a background thread renews the lease this often: a step can
# run longer than the lease (CREATE INDEX CONCURRENTLY on a large partition), and
# another worker must not claim the job and run the same step beside it.
LEASE_RENEW_SECONDS = LEASE_SECONDS / 4
LOG_LINES = 200

# Lock waits. The default limit for job DDL.
LOCK_TIMEOUT = "30s"
# CREATE / DROP INDEX CONCURRENTLY and VACUUM take SHARE UPDATE EXCLUSIVE, which never
# blocks reads or writes, and a concurrent build also waits for every older
# transaction in the database. Waiting long is safe; failing after 30 s is not useful.
CONCURRENT_LOCK_TIMEOUT = "10min"
# DDL that blocks writers while it waits for its lock (CREATE INDEX ON ONLY the
# parent takes SHARE): keep the wait short and retry the step later.
SHORT_LOCK_TIMEOUT = "5s"
# A step that times out on a lock pauses and runs again, this many times at most.
LOCK_RETRY_LIMIT = 8
LOCK_RETRY_PAUSE_SECONDS = 30.0
LOCK_RETRY_PAUSE_MAX_SECONDS = 120.0
_sleep = time.sleep  # tests replace it


class JobCancelled(Exception):
    pass


class JobLeaseLost(Exception):
    pass


class JobContext:
    """What a handler gets: the job row's params/progress, a logger, and DB access."""

    def __init__(self, job: MaintenanceJob, session_factory: Callable[[], Session], engine: Engine):
        self.job_id = job.id
        self.lease_owner = job.lease_owner
        self.kind = job.kind
        self.params: Dict[str, Any] = dict(job.params or {})
        self.progress: Dict[str, Any] = dict(job.progress or {})
        self.session_factory = session_factory
        self.engine = engine
        self._log: List[str] = []
        self.dialect = engine.dialect.name

    def log(self, message: str) -> None:
        stamp = datetime.utcnow().strftime("%H:%M:%S")
        self._log.append(f"{stamp} {message}")
        logger.info("maintenance[%s %s] %s", self.kind, self.job_id[:8], message)

    def drain_log(self) -> List[str]:
        lines, self._log = self._log, []
        return lines

    @contextmanager
    def session(self) -> Iterator[Session]:
        db = self.session_factory()
        try:
            # Maintenance never enqueues dashboard change events for the rows it touches.
            db.info["dashboard_projection_worker"] = True
            yield db
        finally:
            db.close()

    @contextmanager
    def autocommit(self, lock_timeout: str = LOCK_TIMEOUT):
        """Raw connection in autocommit mode (VACUUM, CREATE INDEX CONCURRENTLY)."""
        conn = self.engine.connect().execution_options(isolation_level="AUTOCOMMIT")
        try:
            if self.is_postgres():
                # VACUUM / CREATE INDEX CONCURRENTLY / ALTER TABLE legitimately run for
                # minutes; the pool's statement_timeout must not cancel them.
                conn.execute(text("SET statement_timeout = 0"))
                _set_lock_timeout(conn, lock_timeout)
            yield conn
        finally:
            conn.close()

    def scalar(self, sql: str, **params: Any) -> Any:
        with self.engine.connect() as conn:
            return conn.execute(text(sql), params).scalar()

    def is_postgres(self) -> bool:
        return self.dialect == "postgresql"


def _set_lock_timeout(conn, value: str) -> None:
    # Only the module constants reach here; SET does not take bind parameters.
    assert value in (LOCK_TIMEOUT, CONCURRENT_LOCK_TIMEOUT, SHORT_LOCK_TIMEOUT), value
    conn.execute(text(f"SET lock_timeout = '{value}'"))


class _LeaseKeeper:
    """Renews a job's lease from a background thread while one step runs.

    ``run_job`` renews the lease only between steps. Without this, a step longer
    than ``LEASE_SECONDS`` lets a second worker claim the job and run the same step
    at the same time (two index builds on one table then block each other).
    """

    def __init__(self, engine: Engine, job_id: str, owner: str, interval: Optional[float] = None):
        self.engine = engine
        self.job_id = job_id
        self.owner = owner
        self.interval = LEASE_RENEW_SECONDS if interval is None else interval
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name=f"qym-lease-{job_id[:8]}", daemon=True)

    def __enter__(self) -> "_LeaseKeeper":
        self._thread.start()
        return self

    def __exit__(self, *exc: Any) -> None:
        self._stop.set()
        self._thread.join(timeout=10.0)

    def renew(self) -> bool:
        """Push ``lease_until`` forward. False when another worker owns the job now."""
        with self.engine.begin() as conn:
            if conn.dialect.name == "postgresql":
                # The step itself may hold this row (FOR UPDATE): never queue long behind it.
                conn.execute(text("SET LOCAL lock_timeout = '5s'"))
            result = conn.execute(
                text(
                    "UPDATE maintenance_jobs SET lease_until = :until "
                    "WHERE id = :id AND lease_owner = :owner"
                ),
                {
                    "until": datetime.utcnow() + timedelta(seconds=LEASE_SECONDS),
                    "id": self.job_id,
                    "owner": self.owner,
                },
            )
            return bool(result.rowcount)

    def _run(self) -> None:
        while not self._stop.wait(self.interval):
            try:
                if not self.renew():
                    return  # lost: run_job sees it when the step ends
            except Exception:  # noqa: BLE001 - the next tick tries again
                logger.warning("maintenance job %s: lease renewal failed", self.job_id, exc_info=True)


Handler = Callable[[JobContext], bool]
_REGISTRY: Dict[str, Dict[str, Any]] = {}

# --------------------------------------------------------------------------------------
# Declared job params
# --------------------------------------------------------------------------------------

IDENTIFIER_PATTERN = r"^[a-z_][a-z0-9_]*$"
_IDENTIFIER = re.compile(IDENTIFIER_PATTERN)
_MAX_IDENTIFIER_LENGTH = 63  # PostgreSQL cuts longer names (NAMEDATALEN - 1)


class InvalidJobParams(ValueError):
    """Params that do not match the job's declared keys. The admin API answers 400."""


@dataclass(frozen=True)
class Param:
    """One declared job param.

    ``type`` is one of:

    - ``integer`` / ``number``: bounded by ``minimum`` and ``maximum``.
    - ``tables``: a list of names of existing tables.
    - ``indexes``: a list of index names.
    - ``constraints``: a list of ``{"table": ..., "constraint": ...}`` objects that
      name existing constraints.

    Every name must match ``IDENTIFIER_PATTERN``. ``choices`` limits the names to
    a fixed list in code. ``normalize`` maps one list item to a name before the
    checks. ``default`` is what the handler uses when the key is absent; a callable
    default (a setting) is read when the schema is listed.
    """

    type: str
    default: Any
    description: str
    minimum: Optional[float] = None
    maximum: Optional[float] = None
    choices: Optional[Tuple[str, ...]] = None
    normalize: Optional[Callable[[str, Any], Any]] = None

    def default_value(self) -> Any:
        return self.default() if callable(self.default) else self.default

    def schema(self) -> Dict[str, Any]:
        out: Dict[str, Any] = {
            "type": self.type,
            "default": self.default_value(),
            "description": self.description,
        }
        if self.minimum is not None:
            out["minimum"] = self.minimum
        if self.maximum is not None:
            out["maximum"] = self.maximum
        if self.choices is not None:
            out["choices"] = list(self.choices)
        return out


def register(
    kind: str,
    *,
    irreversible: bool = False,
    description: str = "",
    params: Optional[Dict[str, Param]] = None,
) -> Callable[[Handler], Handler]:
    """Register a job handler. ``params`` declares every key the job reads: a key
    that is not declared is refused (400), so a job without ``params`` takes none."""

    def deco(fn: Handler) -> Handler:
        doc = (fn.__doc__ or "").strip().splitlines()
        _REGISTRY[kind] = {
            "handler": fn,
            "irreversible": irreversible,
            "description": description or (doc[0] if doc else ""),
            "params": dict(params or {}),
        }
        return fn

    return deco


def registry() -> Dict[str, Dict[str, Any]]:
    return {
        k: {
            "irreversible": v["irreversible"],
            "description": v["description"],
            "params": {key: spec.schema() for key, spec in v["params"].items()},
        }
        for k, v in _REGISTRY.items()
    }


def checked_identifier(where: str, value: Any) -> str:
    """``value`` when it is a plain lower-case SQL name, else ``InvalidJobParams``."""
    if (
        not isinstance(value, str)
        or not _IDENTIFIER.match(value)
        or len(value) > _MAX_IDENTIFIER_LENGTH
    ):
        raise InvalidJobParams(
            f"{where} must be a name that matches {IDENTIFIER_PATTERN} "
            f"(at most {_MAX_IDENTIFIER_LENGTH} characters), got {value!r}"
        )
    return value


def _table_exists(db: Session, name: str) -> bool:
    conn = db.connection()
    if conn.dialect.name == "postgresql":
        return bool(
            conn.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM pg_class WHERE oid = to_regclass(:n) AND relkind IN ('r', 'p', 'm'))"
                ),
                {"n": name},
            ).scalar()
        )
    return bool(sa_inspect(conn).has_table(name))


def _constraint_exists(db: Session, table: str, constraint: str) -> bool:
    conn = db.connection()
    if conn.dialect.name != "postgresql":
        return True  # validate_foreign_keys does nothing outside PostgreSQL
    return bool(
        conn.execute(
            text(
                "SELECT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid = to_regclass(:t) AND conname = :c)"
            ),
            {"t": table, "c": constraint},
        ).scalar()
    )


def _check_param(key: str, spec: Param, value: Any, db: Optional[Session]) -> Any:
    where = f"params.{key}"
    if spec.type in ("integer", "number"):
        allowed = int if spec.type == "integer" else (int, float)
        if (
            isinstance(value, bool)
            or not isinstance(value, allowed)
            or (isinstance(value, float) and not math.isfinite(value))
        ):
            raise InvalidJobParams(
                f"{where} must be {'an integer' if spec.type == 'integer' else 'a number'}, got {value!r}"
            )
        if spec.minimum is not None and value < spec.minimum:
            raise InvalidJobParams(
                f"{where} must be at least {spec.minimum:g}, got {value!r}"
            )
        if spec.maximum is not None and value > spec.maximum:
            raise InvalidJobParams(
                f"{where} must be at most {spec.maximum:g}, got {value!r}"
            )
        return value
    if not isinstance(value, list):
        raise InvalidJobParams(f"{where} must be a list, got {value!r}")
    if spec.type == "constraints":
        pairs = []
        for i, item in enumerate(value):
            if not isinstance(item, dict) or set(item) != {"table", "constraint"}:
                raise InvalidJobParams(
                    f'{where}[{i}] must be an object {{"table": ..., "constraint": ...}}, got {item!r}'
                )
            table = checked_identifier(f"{where}[{i}].table", item["table"])
            constraint = checked_identifier(
                f"{where}[{i}].constraint", item["constraint"]
            )
            if db is not None and not _constraint_exists(db, table, constraint):
                raise InvalidJobParams(
                    f"{where}[{i}]: constraint {constraint!r} on table {table!r} does not exist"
                )
            pairs.append({"table": table, "constraint": constraint})
        return pairs
    names = []
    for i, item in enumerate(value):
        if spec.normalize is not None:
            item = spec.normalize(f"{where}[{i}]", item)
        name = checked_identifier(f"{where}[{i}]", item)
        if spec.choices is not None and name not in spec.choices:
            raise InvalidJobParams(
                f"{where}[{i}] must be one of {', '.join(spec.choices) or '(none)'}, got {name!r}"
            )
        if spec.type == "tables" and db is not None and not _table_exists(db, name):
            raise InvalidJobParams(f"{where}[{i}]: table {name!r} does not exist")
        names.append(name)
    return names


def validate_params(
    kind: str, params: Any, db: Optional[Session] = None
) -> Dict[str, Any]:
    """Check ``params`` against the declared keys of ``kind`` and return them checked.

    Unknown keys, wrong types, out-of-range numbers and names that fail
    ``IDENTIFIER_PATTERN`` raise ``InvalidJobParams``. With ``db``, table and
    constraint names must also exist. Keys left out stay out (the handler
    applies its default).
    """
    if kind not in _REGISTRY:
        raise InvalidJobParams(f"unknown maintenance job kind: {kind}")
    if params is None:
        params = {}
    if not isinstance(params, dict):
        raise InvalidJobParams("params must be an object")
    declared: Dict[str, Param] = _REGISTRY[kind]["params"]
    unknown = sorted(str(k) for k in params if k not in declared)
    if unknown:
        keys = ", ".join(sorted(declared)) or "none"
        raise InvalidJobParams(
            f"{kind} does not take {', '.join(unknown)} (its params: {keys})"
        )
    return {
        key: _check_param(key, declared[key], value, db)
        for key, value in params.items()
    }


def _quoted(ctx: "JobContext", name: str) -> str:
    """A checked name, quoted for the job's dialect: params never reach SQL text raw."""
    return ctx.engine.dialect.identifier_preparer.quote_identifier(
        checked_identifier("identifier", name)
    )


def is_irreversible(kind: str) -> bool:
    return bool(_REGISTRY.get(kind, {}).get("irreversible"))


# --------------------------------------------------------------------------------------
# Queue operations
# --------------------------------------------------------------------------------------


def enqueue(db: Session, kind: str, params: Optional[Dict[str, Any]] = None, *, requested_by: Optional[str] = None) -> MaintenanceJob:
    if kind not in _REGISTRY:
        raise ValueError(f"unknown maintenance job kind: {kind}")
    params = validate_params(kind, params, db)
    active = db.execute(
        select(MaintenanceJob).where(MaintenanceJob.kind == kind, MaintenanceJob.status.in_(("queued", "running", "cancel_requested")))
    ).scalars().first()
    if active:
        raise ValueError(f"a {kind} job is already {active.status} ({active.id})")
    job = MaintenanceJob(
        kind=kind, params=params, progress={}, log="", requested_by_user_id=requested_by
    )
    db.add(job)
    db.flush()
    return job


def request_start(db: Session, job_id: str) -> Optional[MaintenanceJob]:
    """Release a ``paused`` job (queued by a migration for the operator to sequence)."""
    job = db.get(MaintenanceJob, job_id)
    if job and job.status == "paused":
        job.status = "queued"
    return job


def request_cancel(db: Session, job_id: str) -> Optional[MaintenanceJob]:
    job = db.get(MaintenanceJob, job_id)
    if not job:
        return None
    if job.status in ("queued", "paused"):
        job.status = "cancelled"
        job.finished_at = datetime.utcnow()
    elif job.status == "running":
        job.status = "cancel_requested"
    return job


def list_jobs(db: Session, limit: int = 50) -> List[MaintenanceJob]:
    return list(db.execute(select(MaintenanceJob).order_by(MaintenanceJob.created_at.desc()).limit(limit)).scalars())


def _claim(db: Session, owner: str) -> Optional[MaintenanceJob]:
    now = datetime.utcnow()
    stmt = (
        select(MaintenanceJob)
        .where(
            (MaintenanceJob.status == "queued")
            | ((MaintenanceJob.status.in_(("running", "cancel_requested"))) & ((MaintenanceJob.lease_until.is_(None)) | (MaintenanceJob.lease_until < now)))
        )
        .order_by(MaintenanceJob.created_at)
        .limit(1)
    )
    if db.get_bind().dialect.name == "postgresql":
        stmt = stmt.with_for_update(skip_locked=True)
    job = db.execute(stmt).scalars().first()
    if not job:
        return None
    if job.status == "queued":
        job.status = "running"
        job.started_at = now
    job.lease_owner = owner
    job.lease_until = now + timedelta(seconds=LEASE_SECONDS)
    db.commit()
    return job


def _append_log(job: MaintenanceJob, lines: List[str]) -> None:
    if not lines:
        return
    existing = (job.log or "").splitlines()
    existing.extend(lines)
    job.log = "\n".join(existing[-LOG_LINES:])


def run_job(job_id: str, session_factory: Callable[[], Session], engine: Engine, *, owner: str, step_budget_seconds: float = 30.0, should_stop: Optional[Callable[[], bool]] = None) -> str:
    """Drive one job to completion (or cancellation/failure). Returns final status."""
    with session_factory() as db:
        job = db.get(MaintenanceJob, job_id)
        if not job:
            return "missing"
        if job.lease_owner != owner:
            return "lease_lost"
        handler = _REGISTRY[job.kind]["handler"]
        ctx = JobContext(job, session_factory, engine)
        db.expunge(job)

    params_checked = False
    while True:
        if should_stop and should_stop():
            return "running"  # lease expires; another worker (or this one after restart) resumes
        started = time.perf_counter()
        status = "running"
        error: Optional[str] = None
        done = False
        try:
            if not params_checked:
                # Rows a migration wrote, or rows queued before params were
                # declared, are checked too: no job runs with params the API refuses.
                ctx.params = validate_params(ctx.kind, ctx.params)
                params_checked = True
            # Run steps for up to step_budget_seconds before persisting progress.
            with _LeaseKeeper(engine, job_id, owner):
                while True:
                    done = bool(handler(ctx))
                    if done or (time.perf_counter() - started) >= step_budget_seconds:
                        break
        except JobLeaseLost:
            logger.warning("maintenance job %s (%s) lost its lease; another worker resumes it", job_id, ctx.kind)
            return "lease_lost"
        except JobCancelled:
            logger.info("maintenance job %s (%s) cancelled", job_id, ctx.kind)
            status = "cancelled"
        except Exception as exc:  # noqa: BLE001 - recorded on the job row
            logger.exception("maintenance job %s (%s) failed", job_id, ctx.kind)
            status = "failed"
            error = f"{type(exc).__name__}: {exc}"[:4000]
            ctx.log(f"FAILED: {error}")
        with session_factory() as db:
            job = db.scalar(
                select(MaintenanceJob)
                .where(MaintenanceJob.id == job_id)
                .with_for_update()
            )
            if job is None:
                return "missing"
            if job.lease_owner != owner:
                return "lease_lost"
            _append_log(job, ctx.drain_log())
            job.progress = dict(ctx.progress)
            job.lease_until = datetime.utcnow() + timedelta(seconds=LEASE_SECONDS)
            job.lease_owner = owner
            if status == "failed":
                job.status, job.error, job.finished_at = "failed", error, datetime.utcnow()
            elif status == "cancelled" or job.status == "cancel_requested":
                job.status, job.finished_at = "cancelled", datetime.utcnow()
                _append_log(job, ["cancelled by operator"])
                status = "cancelled"
            elif done:
                job.status, job.finished_at = "succeeded", datetime.utcnow()
                job.lease_owner = job.lease_until = None
                status = "succeeded"
            db.commit()
            if status != "running":
                logger.info("maintenance job %s (%s) finished: %s", job_id, ctx.kind, status)
                return status


# How often the loop ends performance runs that a silence rule has ended (seconds).
PERFORMANCE_SWEEP_INTERVAL = 15.0


class MaintenanceWorker:
    """Polls for claimable jobs and runs them one at a time in this process."""

    def __init__(self, session_factory: Callable[[], Session], engine: Engine, *, interval: float = 3.0, retention_interval: float = 3600.0):
        self.session_factory = session_factory
        self.engine = engine
        self.interval = interval
        self.retention_interval = retention_interval
        self._next_retention = time.monotonic() + 60.0  # first pass a minute after start
        self._next_performance_sweep = time.monotonic() + PERFORMANCE_SWEEP_INTERVAL
        self.owner = f"{socket.gethostname()[:24]}:{uuid4().hex}"
        self._stop = threading.Event()
        self._thread: Optional[threading.Thread] = None
        self.current_job_id: Optional[str] = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._stop.clear()
        self._thread = threading.Thread(target=self._run, name="qym-maintenance", daemon=True)
        self._thread.start()

    def is_alive(self) -> bool:
        return bool(self._thread and self._thread.is_alive())

    def stop(self, *, timeout: float = 10.0) -> bool:
        self._stop.set()
        thread = self._thread
        if thread and thread is not threading.current_thread():
            thread.join(timeout=timeout)
        return not thread or not thread.is_alive()

    def tick(self) -> Optional[str]:
        with self.session_factory() as db:
            job = _claim(db, self.owner)
            if not job:
                return None
            job_id = job.id
        self.current_job_id = job_id
        try:
            return run_job(job_id, self.session_factory, self.engine, owner=self.owner, should_stop=self._stop.is_set)
        finally:
            self.current_job_id = None

    def _maybe_run_retention(self) -> None:
        if self.retention_interval <= 0 or time.monotonic() < self._next_retention:
            return
        self._next_retention = time.monotonic() + self.retention_interval
        from qym_platform.services.retention import run_retention

        settings = ingest_settings_for_maintenance()
        try:
            run_retention(
                self.engine,
                span_retention_days=settings.span_retention_days,
                deleted_run_grace_days=settings.deleted_run_grace_days,
                partition_days_ahead=settings.span_partition_days_ahead,
            )
        except Exception:  # noqa: BLE001
            logger.exception("scheduled retention failed")
        from qym_platform.feedback_agent.retention import run_purge

        run_purge(self.session_factory)

        from qym_platform.datetime_utils import utc_now_naive
        from qym_platform.services.live_retention import purge_live

        try:
            purge_live(
                self.session_factory,
                retention_days=settings.live_retention_days,
                chart_image_retention_days=settings.live_chart_image_retention_days,
                now=utc_now_naive(),
            )
        except Exception:  # noqa: BLE001
            logger.exception("live retention purge failed")

        from qym_platform.services.performance_retention import purge_performance

        try:
            purge_performance(self.session_factory, now=utc_now_naive())
        except Exception:  # noqa: BLE001
            logger.exception("performance retention purge failed")

        from qym_platform.services.viz_agent_runs import purge_viz_agent

        try:
            purge_viz_agent(self.session_factory, now=utc_now_naive())
        except Exception:  # noqa: BLE001
            logger.exception("viz agent retention purge failed")

    def _maybe_sweep_performance(self) -> None:
        """End performance runs whose runner went silent, and runs nobody claimed."""
        if time.monotonic() < self._next_performance_sweep:
            return
        self._next_performance_sweep = time.monotonic() + PERFORMANCE_SWEEP_INTERVAL
        from qym_platform.datetime_utils import utc_now_naive
        from qym_platform.services.performance_retention import sweep_stale

        try:
            sweep_stale(self.session_factory, now=utc_now_naive())
        except Exception:  # noqa: BLE001
            logger.exception("performance stale sweep failed")

    def _run(self) -> None:
        while not self._stop.is_set():
            try:
                self._maybe_sweep_performance()
                result = self.tick()
                if not result:
                    self._maybe_run_retention()
            except Exception:  # noqa: BLE001
                logger.exception("maintenance worker tick failed")
                result = None
            self._stop.wait(0.2 if result else self.interval)


# --------------------------------------------------------------------------------------
# Handlers
# --------------------------------------------------------------------------------------


@register(
    "db_stats",
    description="Collect table, index and payload sizes (read-only).",
    params={
        "sample_pct": Param(
            "number",
            2.0,
            "Percent of span rows sampled for payload sizes.",
            minimum=0,
            maximum=100,
        )
    },
)
def _db_stats(ctx: JobContext) -> bool:
    from qym_platform.tools.perf.db_stats import collect

    stats = collect(ctx.engine, top=15, sample_pct=float(ctx.params.get("sample_pct", 2.0)))
    ctx.progress["stats"] = stats
    ctx.progress["message"] = "collected"
    ctx.log(f"database size {stats['database']['size_bytes']:,} bytes")
    return True


_REDUNDANT_INDEXES = [
    "ix_run_events_run_id",
    "ix_run_events_event_id",
    "ix_spans_run_id",
]


@register(
    "drop_redundant_indexes",
    description="Drop indexes fully covered by unique constraints (frees disk instantly).",
    params={
        "indexes": Param(
            "indexes",
            list(_REDUNDANT_INDEXES),
            "Index names to drop. A missing index is skipped.",
        )
    },
)
def _drop_redundant_indexes(ctx: JobContext) -> bool:
    names = ctx.params.get("indexes") or list(_REDUNDANT_INDEXES)
    freed = 0
    with ctx.autocommit() as conn:
        for name in names:
            size = conn.execute(text("SELECT pg_relation_size(to_regclass(:n))"), {"n": name}).scalar() if ctx.is_postgres() else 0
            if size is None:
                ctx.log(f"{name}: not present")
                continue
            conn.execute(
                text(
                    f"DROP INDEX {'CONCURRENTLY' if ctx.is_postgres() else ''} IF EXISTS {_quoted(ctx, name)}"
                )
            )
            freed += int(size or 0)
            ctx.log(f"dropped {name} ({int(size or 0):,} bytes)")
    ctx.progress["bytes_freed"] = freed
    ctx.progress["message"] = f"freed {freed:,} bytes"
    return True


# The indexes migrations 0051, 0055, 0098 and 0101 defer to ``create_deferred_indexes``
# when a table is too large to index during startup. The job builds only these: the
# table, columns, INCLUDE columns and WHERE predicate come from here, never from job
# params. ``partitioned`` builds the index on every partition CONCURRENTLY and attaches
# it to an index ON ONLY the parent, then vacuums the finished partitions so their
# reads can be index-only.
DEFERRED_INDEXES: Dict[str, Dict[str, Any]] = {
    spec["name"]: spec
    for spec in (
        {
            "name": "ix_run_events_run_type_seq",
            "table": "run_events",
            "columns": ["run_id", "type", "sequence"],
        },
        {
            "name": "ix_dashboard_record_item_latency",
            "table": "dashboard_record_state",
            "columns": ["project_key", "bucket_key", "latency_ms"],
            "where": "present AND record_kind = 'item'",
        },
        {
            "name": "ix_dashboard_record_score_value",
            "table": "dashboard_record_state",
            "columns": ["project_key", "bucket_key", "score"],
            "where": "present AND record_kind = 'score'",
        },
        # Migration 0098 (C074): outbox retention walks published events.
        {
            "name": "ix_dashboard_event_published",
            "table": "dashboard_change_events",
            "columns": ["source_version"],
            "where": "published_at IS NOT NULL",
        },
        # Migration 0101 (C073): the numbers of a run's pass scores and spans,
        # read from the index alone (pass scores average 1.6 KB a row, spans 2.5 KB).
        COVERING_SCORE_INDEX,
        COVERING_SPAN_INDEX,
    )
}


def _partitions(conn, table: str) -> List[Tuple[str, str]]:
    """``(partition name, bound expression)`` of a partitioned table in the current schema."""
    return [
        (row[0], row[1] or "")
        for row in conn.execute(
            text(
                "SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) FROM pg_inherits i "
                "JOIN pg_class c ON c.oid = i.inhrelid JOIN pg_class p ON p.oid = i.inhparent "
                "JOIN pg_namespace n ON n.oid = p.relnamespace "
                "WHERE p.relname = :table AND n.nspname = current_schema() ORDER BY c.relname"
            ),
            {"table": table},
        )
    ]


def _finished_partition(bound: str, now: datetime) -> bool:
    """A range partition whose upper bound is in the past takes no new rows."""
    match = re.search(r"TO \('([^']+)'\)", bound)
    if not match:
        return False
    try:
        upper = datetime.fromisoformat(match.group(1).replace(" ", "T")[:19])
    except ValueError:
        return False
    return upper <= now


class _IndexBusy(Exception):
    """Another job holds the build lock of this index."""


def _lock_not_available(exc: BaseException) -> bool:
    """PostgreSQL cancelled the statement at ``lock_timeout`` (SQLSTATE 55P03)."""
    return getattr(getattr(exc, "orig", None), "pgcode", None) == "55P03"


@contextmanager
def _build_lock(conn, name: str) -> Iterator[None]:
    """A session advisory lock per index: two jobs never build the same index at once
    (the second would drop the first one's half-built index)."""
    key = f"qym:deferred_index:{name}"
    if not conn.execute(text("SELECT pg_try_advisory_lock(hashtext(:k))"), {"k": key}).scalar():
        raise _IndexBusy(name)
    try:
        yield
    finally:
        try:
            conn.execute(text("SELECT pg_advisory_unlock(hashtext(:k))"), {"k": key})
        except Exception:  # noqa: BLE001 - never return a pooled connection that holds the lock
            conn.invalidate()


def _index_valid(conn, name: str) -> Optional[bool]:
    """None when the index does not exist in the current schema, else ``pg_index.indisvalid``."""
    row = conn.execute(
        text("SELECT indisvalid FROM pg_index WHERE indexrelid = to_regclass(:name)"),
        {"name": name},
    ).first()
    return None if row is None else bool(row[0])


def _covered_partitions(conn, parent: str) -> set:
    """Partitions that have an index attached to ``parent``, whatever its name (a
    partition created after the parent index gets one automatically)."""
    return {
        row[0]
        for row in conn.execute(
            text(
                "SELECT t.relname FROM pg_inherits ih JOIN pg_index x ON x.indexrelid = ih.inhrelid "
                "JOIN pg_class t ON t.oid = x.indrelid WHERE ih.inhparent = to_regclass(:parent)"
            ),
            {"parent": parent},
        )
    }


def _wait_for_lock(ctx: "JobContext", name: str, reason: str) -> bool:
    """Pause after a lock wait timed out; the next step tries again. Fails the job
    after ``LOCK_RETRY_LIMIT`` tries in a row."""
    retries = dict(ctx.progress.get("lock_retries") or {})
    attempt = int(retries.get(name, 0)) + 1
    if attempt > LOCK_RETRY_LIMIT:
        raise RuntimeError(
            f"{name}: {reason} ({LOCK_RETRY_LIMIT} tries). A long transaction or other DDL holds the "
            "table; start the job again when traffic is low"
        )
    retries[name] = attempt
    ctx.progress["lock_retries"] = retries
    pause = min(LOCK_RETRY_PAUSE_SECONDS * attempt, LOCK_RETRY_PAUSE_MAX_SECONDS)
    ctx.log(f"{name}: {reason}; try {attempt + 1} of {LOCK_RETRY_LIMIT + 1} in {pause:.0f}s")
    _sleep(pause)
    return False


def _clear_lock_retries(ctx: "JobContext", name: str) -> None:
    retries = dict(ctx.progress.get("lock_retries") or {})
    if retries.pop(name, None) is not None:
        ctx.progress["lock_retries"] = retries


def _build_index_concurrently(conn, ctx: "JobContext", name: str, on: str, ddl_tail: str) -> bool:
    """CREATE INDEX CONCURRENTLY ``name``, unless a valid one exists. An INVALID one
    (an earlier build that stopped) is dropped CONCURRENTLY first, which does not
    block writes. Returns True when it built the index."""
    state = _index_valid(conn, name)
    if state is True:
        ctx.log(f"{name} already exists and is valid")
        return False
    quoted = _quoted(ctx, name)
    if state is False:
        conn.execute(text(f"DROP INDEX CONCURRENTLY IF EXISTS {quoted}"))
        ctx.log(f"dropped INVALID {name} left by an earlier build")
    conn.execute(text(f"CREATE INDEX CONCURRENTLY {quoted} ON {on} {ddl_tail}"))
    return True


def _create_partitioned_index(ctx: "JobContext", spec: Dict[str, Any], cols: str, include: str, where: str) -> bool:
    """An index ON ONLY the parent, built CONCURRENTLY on each partition and attached.

    One partition per call, so progress, the log and the lease are saved between
    partitions. Returns True once every partition has the index; then the finished
    partitions are vacuumed (an index-only scan needs their visibility map).
    Partitions created later inherit the parent index once it is valid.
    """
    parent_name = spec["name"]
    parent = _quoted(ctx, parent_name)
    table = _quoted(ctx, spec["table"])
    with ctx.autocommit(SHORT_LOCK_TIMEOUT) as conn, _build_lock(conn, parent_name):
        if _index_valid(conn, parent_name) is None:
            # Builds nothing, but takes SHARE on the parent table: writers queue
            # behind it while it waits, so the wait stays short.
            conn.execute(text(f"CREATE INDEX IF NOT EXISTS {parent} ON ONLY {table} ({cols}){include}{where}"))
        partitions = _partitions(conn, spec["table"])
        covered = _covered_partitions(conn, parent_name)
        todo = [name for name, _bound in partitions if name not in covered]
        if todo:
            partition = todo[0]
            child_name = f"{partition}_{spec['suffix']}"[:63]
            started = time.perf_counter()
            _set_lock_timeout(conn, CONCURRENT_LOCK_TIMEOUT)
            built = _build_index_concurrently(
                conn, ctx, child_name, _quoted(ctx, partition), f"({cols}){include}{where}"
            )
            _set_lock_timeout(conn, SHORT_LOCK_TIMEOUT)
            conn.execute(text(f"ALTER INDEX {parent} ATTACH PARTITION {_quoted(ctx, child_name)}"))
            finished = len(partitions) - len(todo) + 1
            verb = "created" if built else "attached"
            ctx.log(
                f"{verb} {child_name} on {partition} in {time.perf_counter() - started:.0f}s "
                f"({finished}/{len(partitions)} partitions)"
            )
            ctx.progress["message"] = f"{parent_name}: {finished}/{len(partitions)} partitions"
            _clear_lock_retries(ctx, parent_name)
            return False
        _set_lock_timeout(conn, CONCURRENT_LOCK_TIMEOUT)
        now = datetime.utcnow()
        for partition, bound in partitions:
            if _finished_partition(bound, now):
                conn.execute(text(f"VACUUM (ANALYZE) {_quoted(ctx, partition)}"))
        ctx.log(f"attached {parent_name} on {len(partitions)} partitions of {spec['table']}")
        return True


def _deferred_index_name(where: str, entry: Any) -> Any:
    """A deferred index entry as its name. Migrations store the full spec; it
    must equal the spec in ``DEFERRED_INDEXES`` (a free 'where' is refused)."""
    if not isinstance(entry, dict):
        return entry
    name = entry.get("name")
    if DEFERRED_INDEXES.get(name) != entry:
        raise InvalidJobParams(
            f"{where} must be the name of a deferred index ({', '.join(DEFERRED_INDEXES)}); "
            "its table, columns and 'where' come from code"
        )
    return name


@register(
    "create_deferred_indexes",
    description="Build indexes CONCURRENTLY that were too large for a startup migration.",
    params={
        "indexes": Param(
            "indexes",
            [],
            "Deferred indexes to build, by name, one per step.",
            choices=tuple(DEFERRED_INDEXES),
            normalize=_deferred_index_name,
        )
    },
)
def _create_deferred_indexes(ctx: JobContext) -> bool:
    names = [
        _deferred_index_name("indexes", entry)
        for entry in ctx.params.get("indexes") or []
    ]
    specs = [DEFERRED_INDEXES[name] for name in names]
    done = set(ctx.progress.get("done") or [])
    for spec in specs:
        if spec["name"] in done:
            continue
        try:
            finished = _create_deferred_index(ctx, spec)
        except _IndexBusy:
            return _wait_for_lock(ctx, spec["name"], "another job is building this index")
        except OperationalError as exc:
            if not _lock_not_available(exc):
                raise
            return _wait_for_lock(ctx, spec["name"], "a lock wait timed out")
        if not finished:
            return False  # one partition done; progress is saved before the next
        _clear_lock_retries(ctx, spec["name"])
        done.add(spec["name"])
        ctx.progress["done"] = sorted(done)
        ctx.progress.pop("message", None)
        return len(done) >= len(specs)  # one index per step so progress is persisted
    ctx.progress["message"] = f"{len(done)}/{len(specs)} indexes"
    return True


def _create_deferred_index(ctx: JobContext, spec: Dict[str, Any]) -> bool:
    """Build one deferred index (one partition of a partitioned one). True when it is complete."""
    name, table = _quoted(ctx, spec["name"]), _quoted(ctx, spec["table"])
    cols = ", ".join(_quoted(ctx, c) for c in spec["columns"])
    where = f" WHERE {spec['where']}" if spec.get("where") else ""
    include = (
        f" INCLUDE ({', '.join(_quoted(ctx, c) for c in spec['include'])})"
        if spec.get("include") and ctx.is_postgres()
        else ""
    )
    if spec.get("partitioned") and ctx.is_postgres():
        return _create_partitioned_index(ctx, spec, cols, include, where)
    if not ctx.is_postgres():
        with ctx.autocommit() as conn:
            conn.execute(text(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({cols}){where}"))
        ctx.log(f"created {spec['name']}")
        return True
    with ctx.autocommit(CONCURRENT_LOCK_TIMEOUT) as conn, _build_lock(conn, spec["name"]):
        started = time.perf_counter()
        if _build_index_concurrently(conn, ctx, spec["name"], table, f"({cols}){include}{where}"):
            ctx.log(
                f"created {spec['name']} on {spec['table']}({', '.join(spec['columns'])}){where} in {time.perf_counter() - started:.0f}s"
            )
        if spec.get("vacuum"):
            started = time.perf_counter()
            conn.execute(text(f"VACUUM (ANALYZE) {table}"))
            ctx.log(f"vacuumed {spec['table']} in {time.perf_counter() - started:.0f}s")
    return True


def index_health(engine: Engine) -> Optional[Dict[str, Any]]:
    """The deferred indexes that are missing or incomplete, and every INVALID index.

    PostgreSQL only (None elsewhere). Reads the catalog only, so it is cheap.
    ``state`` is ok, missing, invalid, or incomplete (a partitioned index that
    some partitions do not have yet).
    """
    if engine.dialect.name != "postgresql":
        return None
    with engine.connect() as conn:
        invalid = [
            row[0]
            for row in conn.execute(
                text(
                    "SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid "
                    "JOIN pg_namespace n ON n.oid = c.relnamespace "
                    "WHERE NOT i.indisvalid AND n.nspname = current_schema() ORDER BY 1"
                )
            )
        ]
        indexes: List[Dict[str, Any]] = []
        for spec in DEFERRED_INDEXES.values():
            if conn.execute(text("SELECT to_regclass(:t)"), {"t": spec["table"]}).scalar() is None:
                continue
            valid = _index_valid(conn, spec["name"])
            entry: Dict[str, Any] = {"name": spec["name"], "table": spec["table"]}
            if spec.get("partitioned"):
                partitions = [name for name, _bound in _partitions(conn, spec["table"])]
                covered = _covered_partitions(conn, spec["name"]) if valid is not None else set()
                entry["partitions"] = len(partitions)
                entry["partitions_indexed"] = sum(1 for name in partitions if name in covered)
                # Leftovers of a stopped build: the next build drops and rebuilds them.
                children = {f"{name}_{spec['suffix']}"[:63] for name in partitions}
                entry["invalid_parts"] = [name for name in invalid if name in children]
                complete = valid is True or (valid is not None and entry["partitions_indexed"] == len(partitions))
                entry["state"] = "missing" if valid is None else "ok" if complete else "incomplete"
            else:
                entry["state"] = "missing" if valid is None else "ok" if valid else "invalid"
            indexes.append(entry)
    repaired = {spec["name"] for spec in DEFERRED_INDEXES.values()}
    repaired.update(name for entry in indexes for name in entry.get("invalid_parts", []))
    # INVALID indexes that no deferred build repairs: an operator must drop or rebuild them.
    return {"indexes": indexes, "invalid": invalid, "other_invalid": [n for n in invalid if n not in repaired]}


@register(
    "reclaim_run_events",
    description="Delete legacy span_completed rows from run_events in batches, vacuuming as it goes.",
    params={
        "batch_runs": Param("integer", 10, "Runs per batch.", minimum=1),
        "vacuum_every": Param(
            "integer", 20, "VACUUM run_events after this many batches.", minimum=1
        ),
    },
)
def _reclaim_run_events(ctx: JobContext) -> bool:
    """Delete legacy ``span_completed`` rows per run, VACUUM periodically.

    Cursor = last processed run id (runs ordered by id). Space becomes reusable
    after VACUUM; the file shrinks only via a later repack/swap job.
    """
    batch_runs = int(ctx.params.get("batch_runs", 10))
    vacuum_every = int(ctx.params.get("vacuum_every", 20))
    cursor = ctx.progress.get("cursor") or ""
    if "total_runs" not in ctx.progress:
        ctx.progress["total_runs"] = int(ctx.scalar("SELECT count(*) FROM runs"))
        ctx.progress["rows_deleted"] = 0
        ctx.progress["runs_done"] = 0
        ctx.progress["batches"] = 0
        ctx.log(f"{ctx.progress['total_runs']:,} runs to scan")
    with ctx.session() as db:
        run_ids = [r[0] for r in db.execute(text("SELECT id FROM runs WHERE id > :c ORDER BY id LIMIT :n"), {"c": cursor, "n": batch_runs})]
        if not run_ids:
            ctx.progress["message"] = f"done: {ctx.progress['rows_deleted']:,} rows deleted"
            ctx.log(ctx.progress["message"])
            return True
        if ctx.is_postgres():
            db.execute(text("SET LOCAL lock_timeout = '5s'"))
        deleted = db.execute(
            text("DELETE FROM run_events WHERE run_id = ANY(:ids) AND type = 'span_completed'") if ctx.is_postgres() else text("DELETE FROM run_events WHERE run_id IN (SELECT id FROM runs WHERE id > :lo AND id <= :hi) AND type = 'span_completed'"),
            {"ids": run_ids} if ctx.is_postgres() else {"lo": cursor, "hi": run_ids[-1]},
        ).rowcount
        db.commit()
    ctx.progress["cursor"] = run_ids[-1]
    ctx.progress["rows_deleted"] += int(deleted or 0)
    ctx.progress["runs_done"] += len(run_ids)
    ctx.progress["batches"] += 1
    ctx.progress["message"] = f"{ctx.progress['runs_done']:,}/{ctx.progress['total_runs']:,} runs, {ctx.progress['rows_deleted']:,} rows deleted"
    if ctx.progress["batches"] % vacuum_every == 0 and ctx.is_postgres():
        with ctx.autocommit() as conn:
            started = time.perf_counter()
            conn.execute(text("VACUUM run_events"))
        ctx.log(f"{ctx.progress['message']}; VACUUM run_events took {time.perf_counter() - started:.0f}s")
    return False


_VACUUM_TABLES = ["run_events", "spans", "run_items"]


@register(
    "vacuum_analyze",
    description="VACUUM (ANALYZE) the given tables.",
    params={
        "tables": Param(
            "tables",
            list(_VACUUM_TABLES),
            "Tables to vacuum and analyze, one per step.",
        )
    },
)
def _vacuum_analyze(ctx: JobContext) -> bool:
    tables = list(ctx.params.get("tables") or _VACUUM_TABLES)
    if not ctx.is_postgres():
        ctx.log("skipped: not PostgreSQL")
        return True
    done = list(ctx.progress.get("done") or [])
    for table in tables:
        if table in done:
            continue
        with ctx.autocommit() as conn:
            started = time.perf_counter()
            conn.execute(text(f"VACUUM (ANALYZE) {_quoted(ctx, table)}"))
        ctx.log(f"vacuumed {table} in {time.perf_counter() - started:.0f}s")
        done.append(table)
        ctx.progress["done"] = done
        return len(done) >= len(tables)
    return True


# The tables that purging a deleted run empties (see services.retention).
_RECLAIM_TABLES = [
    "spans",
    "run_events",
    "run_item_pass_scores",
    "run_item_scores",
    "run_item_attempts",
    "run_items",
]


def _leaf_relations(conn, table: str) -> List[str]:
    """``table`` itself, or each leaf partition when it is partitioned."""
    kind = conn.execute(
        text(
            "SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
            "WHERE c.relname = :t AND n.nspname = current_schema()"
        ),
        {"t": table},
    ).scalar()
    if kind != "p":
        return [table]
    return [
        row[0]
        for row in conn.execute(
            text(
                "SELECT c.relname FROM pg_partition_tree(to_regclass(:t)) t "
                "JOIN pg_class c ON c.oid = t.relid WHERE t.isleaf ORDER BY c.relname"
            ),
            {"t": table},
        )
    ]


@register(
    "reclaim_space",
    description=(
        "VACUUM (FULL, ANALYZE) the given tables to give free space back to the disk. "
        "Each table is locked while it is rewritten and needs free disk for a full copy. "
        "Run in maintenance mode."
    ),
    params={
        "tables": Param(
            "tables",
            list(_RECLAIM_TABLES),
            "Tables to rewrite, one per step. A partitioned table is rewritten one partition per step.",
        )
    },
)
def _reclaim_space(ctx: JobContext) -> bool:
    """Rewrite one table (or partition) per step with VACUUM FULL, logging bytes freed."""
    if not ctx.is_postgres():
        ctx.log("skipped: not PostgreSQL")
        return True
    if not ingest_settings_for_maintenance().maintenance_mode:
        raise RuntimeError(
            "Enable QYM_MAINTENANCE_MODE before reclaim_space: VACUUM FULL locks each table while it runs"
        )
    plan = ctx.progress.get("plan")
    if plan is None:
        tables = list(ctx.params.get("tables") or _RECLAIM_TABLES)
        with ctx.engine.connect() as conn:
            plan = [leaf for table in tables for leaf in _leaf_relations(conn, table)]
        ctx.progress.update(
            plan=plan,
            done=[],
            bytes_freed=0,
            db_bytes_before=int(ctx.scalar("SELECT pg_database_size(current_database())") or 0),
        )
        ctx.log(f"{len(plan)} relations to rewrite: {', '.join(plan)}")
        return not plan
    done = list(ctx.progress.get("done") or [])
    pending = [name for name in plan if name not in done]
    if not pending:
        return True
    name = pending[0]
    size_sql = "SELECT coalesce(pg_total_relation_size(to_regclass(:t)), 0)"
    before = int(ctx.scalar(size_sql, t=name) or 0)
    started = time.perf_counter()
    with ctx.autocommit() as conn:
        conn.execute(text(f"VACUUM (FULL, ANALYZE) {_quoted(ctx, name)}"))
    after = int(ctx.scalar(size_sql, t=name) or 0)
    freed = max(before - after, 0)
    done.append(name)
    ctx.progress["done"] = done
    ctx.progress["bytes_freed"] = int(ctx.progress.get("bytes_freed") or 0) + freed
    ctx.log(
        f"rewrote {name} in {time.perf_counter() - started:.0f}s: "
        f"{before / 2**20:,.1f} MiB -> {after / 2**20:,.1f} MiB"
    )
    ctx.progress["message"] = (
        f"{len(done)}/{len(plan)} relations, {ctx.progress['bytes_freed'] / 2**20:,.1f} MiB freed"
    )
    if len(done) < len(plan):
        return False
    db_after = int(ctx.scalar("SELECT pg_database_size(current_database())") or 0)
    ctx.log(
        f"database {int(ctx.progress['db_bytes_before']) / 2**20:,.1f} MiB -> {db_after / 2**20:,.1f} MiB"
    )
    return True


@register(
    "prune_dashboard_events",
    description="Delete already-published dashboard outbox rows older than N days.",
    params={
        "days": Param(
            "integer", 7, "Keep published rows newer than this many days.", minimum=0
        ),
        "batch": Param("integer", 20000, "Rows deleted per step.", minimum=1),
    },
)
def _prune_dashboard_events(ctx: JobContext) -> bool:
    from qym_platform.db.dashboard_models import (
        DashboardChangeEvent,
        DashboardEventCause,
    )

    days = int(ctx.params.get("days", 7))
    batch = int(ctx.params.get("batch", 20000))
    cutoff = datetime.utcnow() - timedelta(days=days)
    with ctx.session() as db:
        candidates = (
            select(DashboardChangeEvent.source_version)
            .where(
                DashboardChangeEvent.published_at.isnot(None),
                DashboardChangeEvent.published_at < cutoff,
            )
            .order_by(DashboardChangeEvent.source_version)
            .limit(batch)
        )
        versions = list(db.scalars(candidates))
        deleted = 0
        if versions:
            db.execute(
                delete(DashboardEventCause).where(
                    DashboardEventCause.source_version.in_(versions)
                )
            )
            deleted = db.execute(
                delete(DashboardChangeEvent).where(
                    DashboardChangeEvent.source_version.in_(versions)
                )
            ).rowcount
        db.commit()
    ctx.progress["rows_deleted"] = int(ctx.progress.get("rows_deleted") or 0) + int(
        deleted or 0
    )
    ctx.progress["message"] = f"{ctx.progress['rows_deleted']:,} rows deleted"
    return (deleted or 0) < batch


@register(
    "alter_column_types",
    description="Rewrite large tables to bigint ids / jsonb (migration 0052, deferred). Run in maintenance mode.",
    params={
        "tables": Param(
            "tables",
            [],
            "Tables to rewrite, one per step.",
            choices=tuple(COLUMN_TYPE_CONVERSIONS),
        )
    },
)
def _alter_column_types(ctx: JobContext) -> bool:
    """One table per step; each ALTER rewrites the table under an exclusive lock."""
    from qym_platform.db.migration_helpers import column_type_statements

    tables = list(ctx.params.get("tables") or [])
    done = list(ctx.progress.get("done") or [])
    if not ctx.is_postgres():
        ctx.log("skipped: not PostgreSQL")
        return True
    for table in tables:
        if table in done:
            continue
        with ctx.autocommit() as conn:
            started = time.perf_counter()
            conn.execute(text("SET lock_timeout = '30s'"))
            for stmt in column_type_statements(table):
                conn.execute(text(stmt))
        ctx.log(f"rewrote {table} in {time.perf_counter() - started:.0f}s")
        done.append(table)
        ctx.progress["done"] = done
        ctx.progress["message"] = f"{len(done)}/{len(tables)} tables"
        return len(done) >= len(tables)
    return True


@register(
    "validate_foreign_keys",
    description="VALIDATE the NOT VALID cascading foreign keys added by migration 0054.",
    params={
        "constraints": Param(
            "constraints", [], "Foreign keys to validate, one per step."
        )
    },
)
def _validate_foreign_keys(ctx: JobContext) -> bool:
    specs = list(ctx.params.get("constraints") or [])
    done = list(ctx.progress.get("done") or [])
    if not ctx.is_postgres():
        return True
    for spec in specs:
        key = f"{spec['table']}.{spec['constraint']}"
        if key in done:
            continue
        with ctx.autocommit() as conn:
            started = time.perf_counter()
            conn.execute(
                text(
                    f"ALTER TABLE {_quoted(ctx, spec['table'])} VALIDATE CONSTRAINT {_quoted(ctx, spec['constraint'])}"
                )
            )
        ctx.log(f"validated {key} in {time.perf_counter() - started:.0f}s")
        done.append(key)
        ctx.progress["done"] = done
        ctx.progress["message"] = f"{len(done)}/{len(specs)} constraints"
        return len(done) >= len(specs)
    return True


_MIGRATE_SPANS_SQL = """
INSERT INTO spans (run_created_at, run_id, trace_id, span_id, parent_span_id, name, kind,
                   start_time_ns, end_time_ns, duration_ms, status, attributes, events, links,
                   oi_kind, usage_scope, model_name, tool_name, token_total, token_prompt, token_completion)
SELECT r.created_at, s.run_id, s.trace_id, s.span_id, s.parent_span_id, s.name, s.kind,
       s.start_time_ns, s.end_time_ns, s.duration_ms, s.status,
       s.attributes::jsonb, s.events::jsonb, s.links::jsonb,
       left(upper(COALESCE(s.attributes::jsonb ->> 'openinference.span.kind', s.attributes::jsonb ->> 'ai.openinference.span.kind')), 20),
       left(lower(s.attributes::jsonb ->> 'qym.usage_scope'), 20),
       left(s.attributes::jsonb ->> 'llm.model_name', 200),
       left(s.attributes::jsonb ->> 'tool.name', 200),
       NULLIF(regexp_replace(COALESCE(s.attributes::jsonb ->> 'llm.token_count.total', ''), '[^0-9]', '', 'g'), '')::bigint,
       NULLIF(regexp_replace(COALESCE(s.attributes::jsonb ->> 'llm.token_count.prompt', ''), '[^0-9]', '', 'g'), '')::bigint,
       NULLIF(regexp_replace(COALESCE(s.attributes::jsonb ->> 'llm.token_count.completion', ''), '[^0-9]', '', 'g'), '')::bigint
FROM spans_legacy s JOIN runs r ON r.id = s.run_id
WHERE s.run_id = ANY(:ids) AND r.created_at >= :cutoff
ON CONFLICT ON CONSTRAINT uq_span DO NOTHING
"""


def _span_copy_cutoff(ctx: JobContext) -> datetime:
    """Keep the retention boundary fixed across batches and worker restarts."""
    if ctx.progress.get("cutoff"):
        return datetime.fromisoformat(ctx.progress["cutoff"])
    days = int(
        ctx.params.get(
            "retention_days", ingest_settings_for_maintenance().span_retention_days
        )
    )
    if days < 0:
        raise ValueError("retention_days must be non-negative")
    cutoff = datetime.utcnow() - timedelta(days=days) if days else datetime.min
    ctx.progress.update(cutoff=cutoff.isoformat(), retention_days=days)
    return cutoff


def _retention_days_param() -> Param:
    return Param(
        "integer",
        lambda: ingest_settings_for_maintenance().span_retention_days,
        "Copy spans of runs created in this many days (0 = all). Default: QYM_SPAN_RETENTION_DAYS.",
        minimum=0,
    )


@register(
    "migrate_spans",
    description="Copy spans_legacy into the partitioned spans table (retention-aware, per-run batches).",
    params={
        "retention_days": _retention_days_param(),
        "batch_runs": Param("integer", 10, "Runs per batch.", minimum=1),
    },
)
def _migrate_spans(ctx: JobContext) -> bool:
    if not ctx.is_postgres():
        ctx.log("skipped: not PostgreSQL")
        return True
    if ctx.scalar("SELECT to_regclass('spans_legacy')") is None:
        ctx.log("spans_legacy does not exist; nothing to migrate")
        return True
    cutoff = _span_copy_cutoff(ctx)
    batch_runs = int(ctx.params.get("batch_runs", 10))
    cursor = ctx.progress.get("cursor") or ""
    if "total_runs" not in ctx.progress:
        ctx.progress["total_runs"] = int(ctx.scalar("SELECT count(*) FROM runs"))
        ctx.progress.update(runs_done=0, rows_copied=0, runs_skipped_by_retention=0)
        ctx.log(f"copying spans for runs created since {cutoff:%Y-%m-%d}; {ctx.progress['total_runs']:,} runs to scan")
        from qym_platform.services.retention import ensure_span_partitions

        first = ctx.scalar("SELECT min(created_at) FROM runs")
        if first and first < cutoff:
            first = cutoff
        if first:
            # Partitions for every day the copy can touch. Historic months
            # get one monthly partition each (not ~30 daily ones); only the
            # uncovered days of a month already partly covered by daily
            # partitions get daily ones.
            from qym_platform.migrations_support import ensure_month_partitions_between

            created = ensure_month_partitions_between(ctx.engine, first, datetime.utcnow())
            if created:
                ctx.log(f"created partitions {created}")
        ensure_span_partitions(ctx.engine, days_ahead=ingest_settings_for_maintenance().span_partition_days_ahead)
    with ctx.session() as db:
        rows = db.execute(text("SELECT id, created_at, deleted_at FROM runs WHERE id > :c ORDER BY id LIMIT :n"), {"c": cursor, "n": batch_runs}).fetchall()
        if not rows:
            ctx.progress["message"] = f"done: {ctx.progress['rows_copied']:,} spans copied for {ctx.progress['runs_done']:,} runs"
            ctx.log(ctx.progress["message"])
            return True
        ids = [r[0] for r in rows]
        # Soft deletion is reversible. Preserve traces for those runs until
        # ordinary retention or an actual hard delete removes them.
        eligible = [r[0] for r in rows if r[1] >= cutoff]
        copied = 0
        if eligible:
            db.execute(text("SET LOCAL lock_timeout = '10s'"))
            copied = db.execute(text(_MIGRATE_SPANS_SQL), {"ids": eligible, "cutoff": cutoff}).rowcount or 0
        db.commit()
    ctx.progress["cursor"] = ids[-1]
    ctx.progress["runs_done"] += len(ids)
    ctx.progress["runs_skipped_by_retention"] += len(ids) - len(eligible)
    ctx.progress["rows_copied"] += int(copied)
    ctx.progress["message"] = f"{ctx.progress['runs_done']:,}/{ctx.progress['total_runs']:,} runs, {ctx.progress['rows_copied']:,} spans copied"
    return False


@register(
    "drop_legacy_spans",
    irreversible=True,
    description="DROP spans_legacy after migrate_spans has been verified. Returns the disk immediately.",
    params={"retention_days": _retention_days_param()},
)
def _drop_legacy_spans(ctx: JobContext) -> bool:
    if not ctx.is_postgres():
        return True
    if ctx.scalar("SELECT to_regclass('spans_legacy')") is None:
        ctx.log("spans_legacy already gone")
        return True
    if not ingest_settings_for_maintenance().maintenance_mode:
        raise RuntimeError(
            "Enable QYM_MAINTENANCE_MODE before verifying and dropping spans_legacy"
        )
    cutoff = _span_copy_cutoff(ctx)
    with ctx.engine.begin() as conn:
        conn.execute(text("SET LOCAL statement_timeout = 0"))
        conn.execute(text("SET LOCAL lock_timeout = '30s'"))
        # Verification can exceed the worker lease. Keep another worker from
        # claiming this job until the verification and DROP commit together.
        job = conn.execute(
            text(
                "SELECT status, lease_owner FROM maintenance_jobs WHERE id = :id FOR UPDATE"
            ),
            {"id": ctx.job_id},
        ).first()
        if job is None or job.lease_owner != ctx.lease_owner:
            raise JobLeaseLost()
        if job.status == "cancel_requested":
            raise JobCancelled()
        # Freeze the eligibility set, the legacy source, and the destination.
        # This also excludes concurrent retention and old-image span writers.
        conn.execute(text("LOCK TABLE runs IN SHARE MODE"))
        conn.execute(text("LOCK TABLE spans_legacy IN ACCESS EXCLUSIVE MODE"))
        conn.execute(text("LOCK TABLE spans IN SHARE MODE"))
        missing = conn.execute(
            text("""
                SELECT s.run_id, s.span_id
                FROM spans_legacy s JOIN runs r ON r.id = s.run_id
                WHERE r.created_at >= :cutoff AND NOT EXISTS (
                    SELECT 1 FROM spans d
                    WHERE d.run_id = s.run_id AND d.span_id = s.span_id
                      AND d.run_created_at = r.created_at
                )
                LIMIT 1
            """),
            {"cutoff": cutoff},
        ).first()
        if missing is not None:
            ctx.progress["missing_span"] = {
                "run_id": missing.run_id,
                "span_id": missing.span_id,
            }
            raise RuntimeError(
                f"spans_legacy contains an uncopied span ({missing.run_id}, {missing.span_id}); run migrate_spans before dropping it"
            )
        ctx.progress.pop("missing_span", None)
        size = int(
            conn.execute(text("SELECT pg_total_relation_size('spans_legacy')")).scalar()
            or 0
        )
        conn.execute(text("DROP TABLE spans_legacy"))
        # Cover the short gap before run_job persists its final result.
        conn.execute(
            text("UPDATE maintenance_jobs SET lease_until = :until WHERE id = :id"),
            {
                "until": datetime.utcnow() + timedelta(seconds=LEASE_SECONDS),
                "id": ctx.job_id,
            },
        )
    ctx.progress["bytes_freed"] = size
    ctx.progress["message"] = f"dropped spans_legacy, freed {size:,} bytes"
    ctx.log(ctx.progress["message"])
    return True


def _counted_verdict_reason(meta: Any) -> bool:
    """A score the pre-C010 rule counted as a scorer error but the current rule
    reads as a verdict reason: ``meta.error`` set without an error status."""
    from qym_platform.services.run_means import is_metric_error

    if not isinstance(meta, dict) or is_metric_error(meta):
        return False
    error = meta.get("error")
    return bool(error.strip()) if isinstance(error, str) else bool(error)


def _in_own_transaction(ctx: JobContext, work: Callable[[Session], Any], *, attempts: int = 3) -> Any:
    """Run ``work(db)`` and commit, alone in its transaction.

    A deadlock or lock timeout with the dashboard worker rolls back only this
    unit and is retried, instead of failing the whole job.
    """
    from sqlalchemy.exc import OperationalError

    for attempt in range(attempts):
        try:
            with ctx.session() as db:
                result = work(db)
                db.commit()
                return result
        except OperationalError as exc:
            if attempt + 1 >= attempts:
                logger.exception("maintenance step failed after %d attempts", attempts)
                raise
            logger.warning("maintenance step retry %d/%d", attempt + 1, attempts, exc_info=True)
            ctx.log(f"retrying after {type(getattr(exc, 'orig', exc)).__name__}")
            time.sleep(0.2 * (attempt + 1))
    return None


def _mark_task_error_passes(ctx: JobContext, cursor: int, window: int) -> int:
    """Mark pass scores that ingest zero-filled for a failed task while they
    still carried the scorer's metadata or explanation (a cancel mid-scoring
    stored before the marker existed). The dashboard already reads those
    passes as failed tasks from their attempts; the marker makes the source
    rows agree. The pass's execution outcome decides before the explanation
    or metadata does: a failed final attempt, or an item_failed event (older
    SDKs sent no final attempt)."""
    from qym_platform.db.models import RunEvent, RunItemAttempt, RunItemPassScore
    from qym_platform.services.run_means import (
        METRIC_ERROR_STATUSES,
        TASK_ERROR_PASS_LABEL,
        TASK_ERROR_PASS_MARKER,
        is_metric_error,
        is_task_error_pass,
        task_error_pass_meta,
    )

    def unmarked_verdict(row) -> bool:
        # Rows the source rule already reads as failed tasks, scorer errors,
        # reviewer scores and marked scorer verdicts stay as they are.
        meta = row.meta if isinstance(row.meta, dict) else {}
        return (
            not is_task_error_pass(row.label, row.meta, row.explanation)
            and not is_metric_error(meta)
            and str(meta.get("modified") or "").strip().lower() != "true"
            and not isinstance(meta.get(TASK_ERROR_PASS_MARKER), bool)
        )

    def work(db: Session) -> int:
        rows = [
            row
            for row in db.execute(
                select(RunItemPassScore).where(
                    RunItemPassScore.id > cursor,
                    RunItemPassScore.id <= cursor + window,
                    func.lower(func.trim(RunItemPassScore.label)) == TASK_ERROR_PASS_LABEL,
                )
            ).scalars()
            if unmarked_verdict(row)
        ]
        if not rows:
            return 0
        run_ids = {row.run_id for row in rows}
        item_ids = {row.item_id for row in rows}
        failed = {
            tuple(row)
            for row in db.execute(
                select(
                    RunItemAttempt.run_id, RunItemAttempt.item_id, RunItemAttempt.pass_number
                ).where(
                    RunItemAttempt.run_id.in_(run_ids),
                    RunItemAttempt.item_id.in_(item_ids),
                    RunItemAttempt.is_last_attempt.is_(True),
                    func.lower(RunItemAttempt.status).in_(METRIC_ERROR_STATUSES),
                )
            )
        }
        for run_id, item_id, pass_number in db.execute(
            select(
                RunEvent.run_id,
                RunEvent.payload["item_id"].as_string(),
                RunEvent.payload["pass_number"].as_string(),
            ).where(
                RunEvent.run_id.in_(run_ids),
                RunEvent.type == "item_failed",
                RunEvent.payload["item_id"].as_string().in_(item_ids),
            )
        ):
            try:
                failed.add((run_id, item_id, max(1, int(pass_number or 1))))
            except (TypeError, ValueError):
                failed.add((run_id, item_id, 1))
        marked = 0
        for row in rows:
            if (row.run_id, row.item_id, int(row.pass_number)) in failed:
                row.meta = task_error_pass_meta(row.meta)
                marked += 1
        return marked

    return int(_in_own_transaction(ctx, work) or 0)


@register(
    "reclassify_metric_errors",
    description=(
        "Rebuild dashboard numbers for runs whose metric verdict reasons were counted as "
        "scorer errors (C010), and mark repeat passes whose task failed after a metric was scored."
    ),
    params={"window": Param("integer", 20000, "Rows read per step.", minimum=1)},
)
def _reclassify_metric_errors(ctx: JobContext) -> bool:
    """Scan score rows in id windows; repair each affected run once.

    Summaries and error counts come from numeric projection records whose
    error flag was computed when the score was stored. Rows that only carry a
    verdict reason in ``meta.error`` need their run rebuilt from source, which
    the dashboard worker does in the background after the repair request.
    Each run's repair request commits on its own, in the worker's lock order
    (a partition, then its buckets), and a deadlock with the worker is
    retried. The last phase marks task-failed pass scores
    (``_mark_task_error_passes``).
    """
    from qym_platform.db.models import RunItemPassScore, RunItemScore
    from qym_platform.services.dashboard_summaries import request_dashboard_repair

    window = max(1, int(ctx.params.get("window", 20000)))
    phases = (
        ("score", RunItemScore),
        ("pass_score", RunItemPassScore),
        ("task_error_pass", RunItemPassScore),
    )
    phase = ctx.progress.get("phase") or phases[0][0]
    names = [name for name, _ in phases]
    if phase not in names:
        return True
    model = dict(phases)[phase]
    cursor = int(ctx.progress.get("cursor") or 0)
    repaired = set(ctx.progress.get("runs") or [])
    with ctx.session() as db:
        max_key = phase + "_max_id"
        if max_key not in ctx.progress:
            # Rows stored after the upgrade already use the current rule.
            ctx.progress[max_key] = int(
                db.scalar(select(model.id).order_by(model.id.desc()).limit(1)) or 0
            )
        max_id = int(ctx.progress[max_key])
        affected = set()
        if phase != "task_error_pass":
            rows = db.execute(
                select(model.run_id, model.meta).where(
                    model.id > cursor,
                    model.id <= cursor + window,
                    model.meta["error"].as_string().isnot(None),
                )
            ).all()
            affected = {
                run_id for run_id, meta in rows if _counted_verdict_reason(meta)
            } - repaired
    if phase == "task_error_pass":
        marked = _mark_task_error_passes(ctx, cursor, window)
        ctx.progress["passes_marked"] = int(ctx.progress.get("passes_marked") or 0) + marked
    for run_id in sorted(affected):
        if _in_own_transaction(
            ctx, lambda db, run_id=run_id: request_dashboard_repair(db, run_id, publish=False)
        ):
            repaired.add(run_id)
            ctx.progress["runs"] = sorted(repaired)
    cursor += window
    ctx.progress["runs"] = sorted(repaired)
    ctx.progress["runs_repaired"] = len(repaired)
    if cursor >= max_id:
        position = names.index(phase) + 1
        if position >= len(names):
            ctx.progress["phase"] = "done"
            ctx.progress["message"] = (
                f"done: {len(repaired):,} runs queued for a dashboard rebuild; "
                f"{int(ctx.progress.get('passes_marked') or 0):,} task-failed passes marked"
            )
            ctx.log(ctx.progress["message"])
            return True
        ctx.progress["phase"], ctx.progress["cursor"] = names[position], 0
    else:
        ctx.progress["phase"], ctx.progress["cursor"] = phase, cursor
    ctx.progress["message"] = f"{phase} rows up to id {min(cursor, max_id):,}; {len(repaired):,} runs queued"
    return False


@register(
    "project_item_failure_events",
    description="Rebuild dashboard numbers for repeat runs with a pass that failed only through an item_failed event (C011).",
    params={"window": Param("integer", 200, "Rows read per step.", minimum=1)},
)
def _project_item_failure_events(ctx: JobContext) -> bool:
    """Walk repeat runs in id windows; repair each affected run once.

    Live ingest stored events without projecting them, so a repeat-run pass
    whose failure has no failed final attempt (a crash before the attempt, or
    a metric that raised after the task succeeded) is missing from published
    task errors and execution success. Only runs with such a pass whose event
    has no projection record are rebuilt, by the dashboard worker. Each window
    reads just the item_failed events of its runs, through the run_id index.
    """
    from qym_platform.db.dashboard_models import DashboardRecordState as Record
    from qym_platform.db.models import Run, RunEvent, RunItemAttempt
    from qym_platform.services.dashboard_outbox import execution_event_numbers
    from qym_platform.services.dashboard_summaries import request_dashboard_repair
    from qym_platform.services.run_means import METRIC_ERROR_STATUSES

    window = max(1, int(ctx.params.get("window", 200)))
    cursor = str(ctx.progress.get("cursor") or "")
    repaired = set(ctx.progress.get("runs") or [])
    affected = set()
    with ctx.session() as db:
        run_ids = list(
            db.scalars(
                select(Run.id)
                .where(Run.id > cursor, Run.samples > 1, Run.deleted_at.is_(None))
                .order_by(Run.id)
                .limit(window)
            )
        )
        events = {}
        if run_ids:
            for run_id, event_id, item_id, pass_number in db.execute(
                select(
                    RunEvent.run_id,
                    RunEvent.event_id,
                    RunEvent.payload["item_id"].as_string(),
                    RunEvent.payload["pass_number"].as_string(),
                ).where(RunEvent.run_id.in_(run_ids), RunEvent.type == "item_failed")
            ):
                numbers = execution_event_numbers(
                    "item_failed", {"item_id": item_id, "pass_number": pass_number}
                )
                if numbers["item_id"]:
                    events[run_id, event_id] = (
                        numbers["item_id"],
                        numbers["pass_number"],
                    )
        failing = sorted({run_id for run_id, _ in events})
        if failing:
            # A failed final attempt already carries the failure.
            failed = {
                (run_id, str(item_id), max(1, int(pass_number or 1)))
                for run_id, item_id, pass_number in db.execute(
                    select(
                        RunItemAttempt.run_id,
                        RunItemAttempt.item_id,
                        RunItemAttempt.pass_number,
                    ).where(
                        RunItemAttempt.run_id.in_(failing),
                        RunItemAttempt.is_last_attempt.is_(True),
                        func.lower(RunItemAttempt.status).in_(METRIC_ERROR_STATUSES),
                    )
                )
            }
            projected = set(
                db.execute(
                    select(Record.run_key, Record.metric_key).where(
                        Record.run_key.in_(failing),
                        Record.record_kind == "attempt",
                        Record.metric_key.startswith("legacy_event:"),
                        Record.present.is_(True),
                        Record.error > 0,
                    )
                ).tuples()
            )
            affected = {
                run_id
                for (run_id, event_id), (item_id, pass_number) in events.items()
                if (run_id, item_id, pass_number) not in failed
                and (run_id, "legacy_event:" + event_id) not in projected
            }
    # Each repair commits alone: holding one run's dashboard locks while
    # requesting the next can deadlock with the worker publishing that run.
    for run_id in sorted(affected - repaired):
        if _in_own_transaction(
            ctx, lambda db, run_id=run_id: request_dashboard_repair(db, run_id, publish=False)
        ):
            repaired.add(run_id)
    ctx.progress["runs"] = sorted(repaired)
    ctx.progress["runs_repaired"] = len(repaired)
    if len(run_ids) < window:
        ctx.progress["phase"] = "done"
        ctx.progress["message"] = (
            f"done: {len(repaired):,} runs queued for a dashboard rebuild"
        )
        ctx.log(ctx.progress["message"])
        return True
    ctx.progress["cursor"] = run_ids[-1]
    ctx.progress["message"] = (
        f"repeat runs up to {run_ids[-1]}; {len(repaired):,} runs queued"
    )
    return False


@register(
    "publish_ingest_flags",
    description="Show the incomplete-data flag of runs finished before C024 in the runs list.",
    params={"window": Param("integer", 2000, "Rows read per step.", minimum=1)},
)
def _publish_ingest_flags(ctx: JobContext) -> bool:
    """Queue a runs-list refresh for runs whose metadata carries ``ingest_incomplete``.

    The runs list reads the flag from each run's dashboard descriptor, which
    the worker rebuilds only when the run changes. Runs flagged before the
    descriptor carried the flag get a run-level change event: the worker
    rebuilds the descriptor from the run row and republishes the summary from
    its numeric records, without rescanning items. Runs are read in bounded
    id windows.
    """
    from qym_platform.db.models import Run
    from qym_platform.services.dashboard_outbox import enqueue_snapshots

    window = max(1, int(ctx.params.get("window", 2000)))
    cursor = str(ctx.progress.get("cursor") or "")
    queued = int(ctx.progress.get("runs_queued") or 0)
    with ctx.session() as db:
        rows = db.execute(
            select(
                Run.id,
                Run.project_id,
                Run.run_metadata["ingest_incomplete"].as_string(),
            )
            .where(Run.id > cursor, Run.deleted_at.is_(None))
            .order_by(Run.id)
            .limit(window)
        ).all()
        flagged = [
            (
                dict(
                    partition_key=run_id,
                    project_key=project_id,
                    record_key=run_id + ":run",
                    record_kind="run",
                    operation="UPSERT",
                ),
                [],
            )
            for run_id, project_id, flag in rows
            if flag not in (None, "", "null")
        ]
        if flagged:
            enqueue_snapshots(db.connection(), flagged)
        db.commit()
    queued += len(flagged)
    ctx.progress["runs_queued"] = queued
    if len(rows) < window:
        ctx.progress["phase"] = "done"
        ctx.progress["message"] = f"done: {queued:,} flagged runs queued for the runs list"
        ctx.log(ctx.progress["message"])
        return True
    ctx.progress["cursor"] = rows[-1][0]
    ctx.progress["message"] = f"runs up to {rows[-1][0]}; {queued:,} flagged runs queued"
    return False


def ingest_settings_for_maintenance():
    from qym_platform.settings import PlatformSettings

    return PlatformSettings()


@register(
    "run_retention",
    description="Create upcoming span partitions, drop expired ones, purge soft-deleted runs past their grace period.",
    params={
        "span_retention_days": Param(
            "integer",
            lambda: ingest_settings_for_maintenance().span_retention_days,
            "Drop span partitions older than this many days (0 = keep). Default: QYM_SPAN_RETENTION_DAYS.",
            minimum=0,
        ),
        "deleted_run_grace_days": Param(
            "integer",
            lambda: ingest_settings_for_maintenance().deleted_run_grace_days,
            "Purge runs deleted more than this many days ago (0 = never). Default: QYM_DELETED_RUN_GRACE_DAYS.",
            minimum=0,
        ),
        "partition_days_ahead": Param(
            "integer",
            lambda: ingest_settings_for_maintenance().span_partition_days_ahead,
            "Create span partitions this many days ahead. Default: QYM_SPAN_PARTITION_DAYS_AHEAD.",
            minimum=0,
        ),
    },
)
def _run_retention(ctx: JobContext) -> bool:
    from qym_platform.services.retention import run_retention

    settings = ingest_settings_for_maintenance()
    result = run_retention(
        ctx.engine,
        span_retention_days=int(ctx.params.get("span_retention_days", settings.span_retention_days)),
        deleted_run_grace_days=int(ctx.params.get("deleted_run_grace_days", settings.deleted_run_grace_days)),
        partition_days_ahead=int(ctx.params.get("partition_days_ahead", settings.span_partition_days_ahead)),
    )
    ctx.progress.update(result)
    ctx.progress["message"] = ", ".join(f"{k}={len(v)}" for k, v in result.items())
    ctx.log(ctx.progress["message"])
    return True


@register(
    "backfill_dataset_search_text",
    description="Fill dataset item search text and published lineage counts (migration 0068), then build the trigram search index.",
    params={"window": Param("integer", 500, "Rows read per step.", minimum=1)},
)
def _backfill_dataset_search_text(ctx: JobContext) -> bool:
    """Three phases, each resumable from ``ctx.progress``.

    ``items`` walks dataset_items in id windows and writes ``search_text`` for
    rows that predate it; ``versions`` stores the lineage counts of published
    versions whose parent is published too; ``index`` (PostgreSQL only) enables
    pg_trgm and builds ``ix_dataset_items_search_trgm`` CONCURRENTLY. Without the
    extension (no privilege), search stays correct and the job logs why the
    index was skipped.
    """
    from qym_platform.db.models import DatasetItem, DatasetVersion
    from qym_platform.services.dataset_search import dataset_item_search_text
    from qym_platform.services.dataset_versions import store_change_counts

    phase = ctx.progress.get("phase") or "items"
    window = max(1, int(ctx.params.get("window", 500)))
    if phase == "items":
        cursor = int(ctx.progress.get("cursor") or 0)
        with ctx.session() as db:
            rows = db.execute(
                select(
                    DatasetItem.id,
                    DatasetItem.item_id,
                    DatasetItem.input,
                    DatasetItem.expected_output,
                    DatasetItem.item_metadata,
                )
                .where(DatasetItem.id > cursor, DatasetItem.search_text.is_(None))
                .order_by(DatasetItem.id)
                .limit(window)
            ).all()
            if rows:
                # One statement per window instead of one round trip per row
                # (PostgreSQL: UPDATE ... FROM (VALUES ...); psycopg2's
                # executemany would still send one UPDATE per row). The IS NULL
                # guard keeps it idempotent next to live writes.
                items_table = DatasetItem.__table__
                filled = [
                    (row.id, dataset_item_search_text(row.item_id, row.input, row.expected_output, row.item_metadata))
                    for row in rows
                ]
                if ctx.is_postgres():
                    batch = sa_values(
                        column("pk", Integer), column("st", Text), name="filled"
                    ).data(filled)
                    db.execute(
                        update(items_table)
                        .where(items_table.c.id == batch.c.pk, items_table.c.search_text.is_(None))
                        # Derived text, not an edit: keep updated_at (its
                        # onupdate default would stamp every row).
                        .values(search_text=batch.c.st, updated_at=items_table.c.updated_at)
                    )
                else:
                    db.connection().execute(
                        update(items_table)
                        .where(items_table.c.id == bindparam("pk"), items_table.c.search_text.is_(None))
                        .values(search_text=bindparam("st"), updated_at=items_table.c.updated_at),
                        [{"pk": pk, "st": search_text} for pk, search_text in filled],
                    )
            db.commit()
            last_item_id = rows[-1].id if rows else None
        ctx.progress["items_filled"] = int(ctx.progress.get("items_filled") or 0) + len(rows)
        if len(rows) < window:
            ctx.progress["phase"], ctx.progress["cursor"] = "versions", ""
        else:
            ctx.progress["cursor"] = last_item_id
        ctx.progress["message"] = f"{ctx.progress['items_filled']:,} items indexed for search"
        return False
    if phase == "versions":
        cursor = str(ctx.progress.get("cursor") or "")
        with ctx.session() as db:
            versions = list(
                db.scalars(
                    select(DatasetVersion)
                    .where(DatasetVersion.id > cursor, DatasetVersion.change_counts.is_(None))
                    .order_by(DatasetVersion.id)
                    .limit(20)
                )
            )
            stored = sum(1 for version in versions if store_change_counts(db, version) is not None)
            batch_size = len(versions)
            # Read before the commit: committed instances expire, and the
            # session closes when this block ends.
            last_version_id = versions[-1].id if versions else None
            db.commit()
        ctx.progress["versions_counted"] = int(ctx.progress.get("versions_counted") or 0) + stored
        if batch_size < 20:
            ctx.progress["phase"] = "index"
        else:
            ctx.progress["cursor"] = last_version_id
        ctx.progress["message"] = f"{ctx.progress['versions_counted']:,} published versions counted"
        return False
    if phase == "index" and ctx.is_postgres():
        with ctx.autocommit() as conn:
            # The "does this version still have rows without search_text"
            # probe runs on every search. Once the backfill is done no row
            # qualifies, so this partial index stays empty and the probe is
            # one index lookup instead of a walk over the whole version.
            conn.execute(text("DROP INDEX CONCURRENTLY IF EXISTS ix_dataset_items_unindexed_version"))
            conn.execute(
                text(
                    "CREATE INDEX CONCURRENTLY ix_dataset_items_unindexed_version "
                    "ON dataset_items (dataset_version_id) WHERE search_text IS NULL"
                )
            )
        if _ensure_pg_trgm(ctx, "search index"):
            with ctx.autocommit() as conn:
                # An earlier interrupted build leaves an INVALID index behind; rebuild it.
                conn.execute(text("DROP INDEX CONCURRENTLY IF EXISTS ix_dataset_items_search_trgm"))
                started = time.perf_counter()
                conn.execute(
                    text(
                        "CREATE INDEX CONCURRENTLY ix_dataset_items_search_trgm "
                        "ON dataset_items USING gin (search_text gin_trgm_ops)"
                    )
                )
            ctx.log(f"created ix_dataset_items_search_trgm in {time.perf_counter() - started:.0f}s")
    ctx.progress["phase"] = "done"
    ctx.progress["message"] = (
        f"done: {int(ctx.progress.get('items_filled') or 0):,} items indexed, "
        f"{int(ctx.progress.get('versions_counted') or 0):,} versions counted"
    )
    ctx.log(ctx.progress["message"])
    return True


def _ensure_pg_trgm(ctx: JobContext, index: str) -> bool:
    """Enable pg_trgm for a trigram index; False (logged) when it cannot be.

    A missing privilege or package must not fail the job or the deploy: the
    searches the index would serve still work without it, only slower.

    The extension goes into ``public`` by name. Without ``SCHEMA`` it lands in
    the first schema of the session's ``search_path``; a session scoped to a
    schema of its own (a tenant, the test suite) then installs it there, drops
    it with that schema, and every other session loses the operator classes
    (``gin_trgm_ops does not exist``) between the two.
    """
    try:
        with ctx.autocommit() as conn:
            try:
                conn.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public"))
            except Exception:  # noqa: BLE001 - no public schema: wherever the server puts it
                conn.execute(text("CREATE EXTENSION IF NOT EXISTS pg_trgm"))
    except Exception as exc:  # noqa: BLE001 - see above
        logger.warning("pg_trgm unavailable; %s skipped", index, exc_info=True)
        ctx.log(f"{index} skipped: pg_trgm is not available ({type(exc).__name__}); search still works without it")
        return False
    return True


@register(
    "build_runs_search_index",
    description="Fill each run's search text and build the trigram index that serves the Runs search box (migrations 0070, 0071).",
    params={"window": Param("integer", 500, "Rows read per step.", minimum=1)},
)
def _build_runs_search_index(ctx: JobContext) -> bool:
    """Three phases, each resumable from ``ctx.progress``.

    ``probe`` (PostgreSQL) builds the partial index of the runs without
    ``search_text``, CONCURRENTLY; ``fill`` walks dashboard_run_dimensions in
    run-key windows and stores ``search_text`` where it is NULL (rows written
    before migration 0071); ``index`` (PostgreSQL) enables pg_trgm and builds
    the trigram index over ``search_text`` and the run id, CONCURRENTLY. It
    replaces 0070's index over descriptor expressions, which made every
    descriptor rewrite of a live run a non-HOT update. Without the extension
    the job logs that the index was skipped and finishes; the search still
    works, as a scan of the project's runs. Until ``fill`` reaches a row, the
    search reads that row's names from its descriptor, with the same results.
    """
    from qym_platform.api.dashboard import (
        RUNS_SEARCH_INDEX,
        RUNS_UNSEARCHABLE_INDEX,
        run_search_text,
        runs_search_index_ddl,
        runs_unsearchable_index_ddl,
    )
    from qym_platform.db.dashboard_models import DashboardRunDimension as Dimension

    phase = ctx.progress.get("phase") or "probe"
    window = max(1, int(ctx.params.get("window", 500)))
    if phase == "probe":
        if ctx.is_postgres():
            with ctx.autocommit() as conn:
                # An earlier interrupted build leaves an INVALID index behind; rebuild it.
                conn.execute(text(f"DROP INDEX CONCURRENTLY IF EXISTS {RUNS_UNSEARCHABLE_INDEX}"))
                conn.execute(text(runs_unsearchable_index_ddl()))
        ctx.progress["phase"], ctx.progress["cursor"] = "fill", ""
        return False
    if phase == "fill":
        cursor = str(ctx.progress.get("cursor") or "")
        with ctx.session() as db:
            rows = db.execute(
                select(
                    Dimension.run_key,
                    Dimension.descriptor["external_run_id"].as_string(),
                    Dimension.descriptor["run_name"].as_string(),
                )
                .where(Dimension.run_key > cursor, Dimension.search_text.is_(None))
                .order_by(Dimension.run_key)
                .limit(window)
            ).all()
            if rows:
                table = Dimension.__table__
                filled = [(key, run_search_text(external, name)) for key, external, name in rows]
                # One statement per window; the IS NULL guard leaves a row the
                # summary worker wrote meanwhile as it wrote it.
                if ctx.is_postgres():
                    batch = sa_values(
                        column("rk", Text), column("st", Text), name="filled"
                    ).data(filled)
                    db.execute(
                        update(table)
                        .where(table.c.run_key == batch.c.rk, table.c.search_text.is_(None))
                        .values(search_text=batch.c.st)
                    )
                else:
                    db.connection().execute(
                        update(table)
                        .where(table.c.run_key == bindparam("rk"), table.c.search_text.is_(None))
                        .values(search_text=bindparam("st")),
                        [{"rk": key, "st": value} for key, value in filled],
                    )
            db.commit()
        ctx.progress["runs_filled"] = int(ctx.progress.get("runs_filled") or 0) + len(rows)
        if len(rows) < window:
            ctx.progress["phase"], ctx.progress["cursor"] = "index", ""
        else:
            ctx.progress["cursor"] = rows[-1][0]
        ctx.progress["message"] = f"{ctx.progress['runs_filled']:,} runs given search text"
        return False
    filled = int(ctx.progress.get("runs_filled") or 0)
    if not ctx.is_postgres():
        ctx.progress["message"] = f"done: {filled:,} runs given search text; index skipped: not PostgreSQL"
    elif _ensure_pg_trgm(ctx, "runs search index"):
        with ctx.autocommit() as conn:
            # Replaces an older definition and an INVALID index an earlier
            # interrupted build left behind.
            conn.execute(text(f"DROP INDEX CONCURRENTLY IF EXISTS {RUNS_SEARCH_INDEX}"))
            started = time.perf_counter()
            conn.execute(text(runs_search_index_ddl()))
        ctx.log(f"created {RUNS_SEARCH_INDEX} in {time.perf_counter() - started:.0f}s")
        ctx.progress["message"] = f"done: {RUNS_SEARCH_INDEX} built"
    else:
        ctx.progress["message"] = "done: index skipped (pg_trgm is not available)"
    ctx.progress["phase"] = "done"
    ctx.log(ctx.progress["message"])
    return True


@register(
    "backfill_dashboard_overview",
    description="Store each run's overview inputs (migration 0069), so the Runs, Charts and Models overview stops reading every run's JSON.",
    params={"window": Param("integer", 500, "Rows read per step.", minimum=1)},
)
def _backfill_dashboard_overview(ctx: JobContext) -> bool:
    """Walk the summaries in run-key windows and store the overview inputs of
    every run whose stored row is missing or older than its summary.

    Resumable from ``ctx.progress``. Runs the summary worker publishes in the
    meantime get their row from the worker; a row never moves back to an
    older revision. PostgreSQL only: SQLite builds the overview in Python.
    """
    from qym_platform.db.dashboard_models import (
        DashboardRunDimension as Dimension,
        DashboardRunOverview as Facts,
        DashboardRunSummary as Summary,
    )
    from qym_platform.services.dashboard_overview import store_overview_facts

    if not ctx.is_postgres():
        ctx.progress["message"] = "skipped: not PostgreSQL (the overview is built in Python)"
        ctx.log(ctx.progress["message"])
        return True
    window = max(1, int(ctx.params.get("window", 500)))
    cursor = str(ctx.progress.get("cursor") or "")
    with ctx.session() as db:
        keys = list(
            db.scalars(
                select(Summary.run_key)
                .join(Dimension, Dimension.run_key == Summary.run_key)
                .outerjoin(
                    Facts,
                    (Facts.run_key == Summary.run_key)
                    & (Facts.revision == Summary.projection_revision),
                )
                .where(Summary.run_key > cursor, Facts.run_key.is_(None))
                .order_by(Summary.run_key)
                .limit(window)
            )
        )
        if keys:
            # The JSON functions make the planner expect huge row counts; JIT
            # compiling for a window of runs costs more than it saves.
            db.execute(text("SET LOCAL jit = off"))
            store_overview_facts(db, Dimension.run_key.in_(keys))
        db.commit()
    ctx.progress["runs_stored"] = int(ctx.progress.get("runs_stored") or 0) + len(keys)
    if len(keys) < window:
        # Without statistics the overview statement nests loops over the
        # whole table (seconds instead of milliseconds) until autovacuum
        # analyzes it; give the planner statistics right after the load.
        try:
            with ctx.autocommit() as conn:
                conn.execute(text("ANALYZE dashboard_run_overview"))
                conn.execute(text("ANALYZE dashboard_run_dimensions"))
        except Exception as exc:  # noqa: BLE001 - autovacuum analyzes later anyway
            logger.warning("ANALYZE of the dashboard overview tables failed", exc_info=True)
            ctx.log(f"analyze skipped ({type(exc).__name__}); autovacuum will analyze later")
        ctx.progress["phase"] = "done"
        ctx.progress["message"] = f"done: {ctx.progress['runs_stored']:,} runs stored"
        ctx.log(ctx.progress["message"])
        return True
    ctx.progress["cursor"] = keys[-1]
    ctx.progress["message"] = f"{ctx.progress['runs_stored']:,} runs stored"
    return False


@register(
    "derive_span_openinference_keys",
    description="Add OpenInference keys to stored Langfuse, OpenLLMetry and OTel GenAI spans, then rebuild the trace statistics of the runs that changed.",
    params={
        "window": Param("integer", 2000, "Spans read per step.", minimum=1),
        "runs_per_step": Param("integer", 20, "Runs rebuilt per step.", minimum=1),
    },
)
def _derive_span_openinference_keys(ctx: JobContext) -> bool:
    """Two phases, each resumable from ``ctx.progress``.

    ``spans`` walks spans without an OpenInference kind in id windows and
    stores what ``add_openinference_keys`` derives (attributes and the promoted
    columns), as ingest now does for new spans. ``stats`` rebuilds the trace
    statistics of each changed run from its spans, drops its stored
    step-latency summaries (their fingerprint counts spans, so an update in
    place does not make them stale) and queues a runs-list refresh. A second
    run of the job finds nothing to change.
    """
    from qym_platform.db.models import Run, RunStepLatencySummary, Span
    from qym_platform.services.dashboard_outbox import enqueue_snapshots
    from qym_platform.services.event_storage import span_columns_from_attributes
    from qym_platform.services.span_semconv import add_openinference_keys
    from qym_platform.services.trace_statistics import refresh_trace_statistics

    phase = ctx.progress.get("phase") or "spans"
    runs = list(ctx.progress.get("runs") or [])
    if phase == "spans":
        window = max(1, int(ctx.params.get("window", 2000)))
        cursor = int(ctx.progress.get("cursor") or 0)
        changed = int(ctx.progress.get("spans_changed") or 0)
        with ctx.session() as db:
            rows = db.execute(
                select(Span.id, Span.run_id, Span.name, Span.attributes)
                .where(Span.id > cursor, Span.oi_kind.is_(None))
                .order_by(Span.id)
                .limit(window)
            ).all()
            updates = []
            for row in rows:
                attrs = row.attributes if isinstance(row.attributes, dict) else {}
                derived = add_openinference_keys(attrs, row.name or "")
                if derived is attrs:
                    continue
                updates.append({"pk": row.id, "attributes": derived, **span_columns_from_attributes(derived)})
                if row.run_id not in runs:
                    runs.append(row.run_id)
            if updates:
                table = Span.__table__
                db.connection().execute(
                    update(table)
                    .where(table.c.id == bindparam("pk"), table.c.oi_kind.is_(None))
                    .values(
                        attributes=bindparam("attributes"),
                        **{key: bindparam(key) for key in span_columns_from_attributes({})},
                    ),
                    updates,
                )
            db.commit()
        changed += len(updates)
        ctx.progress.update(spans_changed=changed, runs=runs)
        if len(rows) < window:
            ctx.progress.update(phase="stats", cursor=0)
            ctx.log(f"spans: {changed:,} changed in {len(runs):,} runs")
        else:
            ctx.progress["cursor"] = rows[-1].id
        ctx.progress["message"] = f"spans: {changed:,} changed in {len(runs):,} runs"
        return False

    per_step = max(1, int(ctx.params.get("runs_per_step", 20)))
    done = int(ctx.progress.get("runs_rebuilt") or 0)
    batch = runs[done : done + per_step]
    for run_id in batch:
        with ctx.session() as db:
            run = db.get(Run, run_id)
            if run is not None and run.deleted_at is None:
                refresh_trace_statistics(db, run)
                db.query(RunStepLatencySummary).filter(RunStepLatencySummary.run_id == run.id).delete(
                    synchronize_session=False
                )
                enqueue_snapshots(
                    db.connection(),
                    [(dict(partition_key=run.id, project_key=run.project_id, record_key=run.id + ":run",
                           record_kind="run", operation="UPSERT"), [])],
                )
            db.commit()
    done += len(batch)
    ctx.progress["runs_rebuilt"] = done
    ctx.progress["message"] = f"stats: {done:,} of {len(runs):,} runs rebuilt"
    if done >= len(runs):
        ctx.progress["phase"] = "done"
        ctx.log(f"done: {ctx.progress.get('spans_changed', 0):,} spans in {len(runs):,} runs")
        return True
    return False
