"""create_deferred_indexes on PostgreSQL: lease renewal, lock-timeout retries, index health.

A preprod deploy left ix_span_run_start_cover on no partition: the spans step ran
longer than the 120 s lease with two workers, and a CREATE INDEX CONCURRENTLY was
cancelled at the 30 s lock_timeout, which failed the whole job.
"""

import os

os.environ.setdefault("QYM_DATABASE_URL", "sqlite://")
os.environ.setdefault("QYM_ENVIRONMENT", "test")

import threading
from datetime import datetime, timedelta

from sqlalchemy import text
from sqlalchemy.orm import sessionmaker

from qym_platform.db.maintenance_models import MaintenanceJob
from qym_platform.services import maintenance

SPAN_INDEX = "ix_span_run_start_cover"


def _factory(engine):
    return sessionmaker(bind=engine, autoflush=False)


def _health(engine, name=SPAN_INDEX):
    report = maintenance.index_health(engine)
    return next(i for i in report["indexes"] if i["name"] == name), report["invalid"]


def _drop_span_index(engine):
    """The state a large deploy leaves: migration 0101 deferred the index to the job.
    Two partitions besides spans_default: one finished (vacuumed), one current."""
    with engine.begin() as conn:
        conn.execute(text(f"DROP INDEX IF EXISTS {SPAN_INDEX}"))
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS spans_t_past PARTITION OF spans "
                "FOR VALUES FROM ('2001-01-01') TO ('2001-02-01')"
            )
        )
        conn.execute(
            text(
                "CREATE TABLE IF NOT EXISTS spans_t_future PARTITION OF spans "
                "FOR VALUES FROM ('2999-01-01') TO ('2999-02-01')"
            )
        )


def _clear_jobs(engine):
    """Migrations queue their own jobs; the worker takes the oldest first."""
    with engine.begin() as conn:
        conn.execute(text("DELETE FROM maintenance_jobs"))


def _run(engine, *names):
    factory = _factory(engine)
    _clear_jobs(engine)
    with factory() as db:
        job = maintenance.enqueue(db, "create_deferred_indexes", {"indexes": list(names)})
        db.commit()
        job_id = job.id
    status = maintenance.MaintenanceWorker(factory, engine).tick()
    with factory() as db:
        return status, db.get(MaintenanceJob, job_id)


def _superuser(engine):
    with engine.connect() as conn:
        return bool(conn.execute(text("SELECT rolsuper FROM pg_roles WHERE rolname = current_user")).scalar())


def test_index_health_reports_a_partitioned_index_on_no_partition(migrated_postgres):
    engine = migrated_postgres
    entry, _invalid = _health(engine)
    assert entry["state"] == "ok"  # migration 0101 built it inline on the small test table
    assert entry["partitions"] == entry["partitions_indexed"] >= 1

    _drop_span_index(engine)
    entry, _invalid = _health(engine)
    assert entry["state"] == "missing"

    with engine.begin() as conn:
        conn.execute(
            text(
                "CREATE INDEX ix_span_run_start_cover ON ONLY spans (run_id, start_time_ns)"
            )
        )
    entry, invalid = _health(engine)
    assert entry["state"] == "incomplete"
    assert entry["partitions_indexed"] == 0 and entry["partitions"] >= 3
    assert SPAN_INDEX in invalid  # a parent stays INVALID until every partition has it

    # An unrelated INVALID index is the operator's to drop; the deferred build repairs its own.
    if _superuser(engine):
        with engine.begin() as conn:
            conn.execute(text("CREATE INDEX ix_test_stray ON runs (id)"))
            conn.execute(text("CREATE INDEX spans_default_run_start_cover ON spans_default (run_id)"))
            conn.execute(
                text(
                    "UPDATE pg_index SET indisvalid = false WHERE indexrelid IN "
                    "('ix_test_stray'::regclass, 'spans_default_run_start_cover'::regclass)"
                )
            )
        report = maintenance.index_health(engine)
        entry = next(i for i in report["indexes"] if i["name"] == SPAN_INDEX)
        assert entry["invalid_parts"] == ["spans_default_run_start_cover"]
        assert report["other_invalid"] == ["ix_test_stray"]
        with engine.begin() as conn:
            conn.execute(text("DROP INDEX ix_test_stray"))
            conn.execute(text("DROP INDEX spans_default_run_start_cover"))


def test_partitioned_build_runs_a_partition_per_step_and_repairs_leftovers(migrated_postgres):
    engine = migrated_postgres
    _drop_span_index(engine)
    spec = maintenance.DEFERRED_INDEXES[SPAN_INDEX]
    cols = ", ".join(spec["columns"])
    include = ", ".join(spec["include"])
    with engine.begin() as conn:
        # An earlier run built this child but stopped before ATTACH: it is attached as is.
        conn.execute(text(f"CREATE INDEX spans_t_future_run_start_cover ON spans_t_future ({cols}) INCLUDE ({include})"))
        # An earlier run was cancelled mid-build: an INVALID child (needs a superuser to fake).
        if _superuser(engine):
            conn.execute(text(f"CREATE INDEX spans_default_run_start_cover ON spans_default ({cols}) INCLUDE ({include})"))
            conn.execute(
                text("UPDATE pg_index SET indisvalid = false WHERE indexrelid = 'spans_default_run_start_cover'::regclass")
            )

    status, job = _run(engine, SPAN_INDEX)

    assert status == "succeeded", job.error
    assert job.progress["done"] == [SPAN_INDEX]
    assert "attached spans_t_future_run_start_cover" in job.log
    if _superuser(engine):
        assert "dropped INVALID spans_default_run_start_cover" in job.log
    assert f"attached {SPAN_INDEX} on" in job.log
    entry, invalid = _health(engine)
    assert entry["state"] == "ok" and entry["partitions_indexed"] == entry["partitions"]
    assert invalid == []
    # A partition made afterwards inherits the now valid parent index.
    with engine.begin() as conn:
        conn.execute(text("CREATE TABLE spans_t_later PARTITION OF spans FOR VALUES FROM ('2998-01-01') TO ('2998-02-01')"))
    entry, _invalid = _health(engine)
    assert entry["state"] == "ok" and entry["partitions_indexed"] == entry["partitions"]


def test_a_lock_timeout_pauses_and_retries_instead_of_failing(migrated_postgres, monkeypatch):
    engine = migrated_postgres
    _drop_span_index(engine)
    monkeypatch.setattr(maintenance, "CONCURRENT_LOCK_TIMEOUT", "300ms")
    # A blocker on one partition: VACUUM, other DDL, or a long transaction in production.
    blocker = engine.connect()
    tx = blocker.begin()
    blocker.execute(text("LOCK TABLE spans_default IN SHARE UPDATE EXCLUSIVE MODE"))
    pauses = []

    def pause(seconds):
        pauses.append(seconds)
        if len(pauses) == 2:
            tx.rollback()  # the blocker ends while the job waits
            # A concurrent build also waits for every older transaction in the
            # database, and parallel tests share it. With the 300 ms limit the next
            # try timed out on another test's transaction and paused a third time.
            monkeypatch.setattr(maintenance, "CONCURRENT_LOCK_TIMEOUT", "30s")

    monkeypatch.setattr(maintenance, "_sleep", pause)
    try:
        status, job = _run(engine, SPAN_INDEX)
    finally:
        blocker.close()

    assert status == "succeeded", job.error
    assert pauses == [30.0, 60.0]  # it grows with each try
    assert "a lock wait timed out; try 2 of" in job.log
    assert "lock_retries" not in job.progress or SPAN_INDEX not in job.progress["lock_retries"]
    assert _health(engine)[0]["state"] == "ok"


def test_the_job_fails_after_the_retry_limit(migrated_postgres, monkeypatch):
    engine = migrated_postgres
    _drop_span_index(engine)
    monkeypatch.setattr(maintenance, "CONCURRENT_LOCK_TIMEOUT", "200ms")
    monkeypatch.setattr(maintenance, "LOCK_RETRY_LIMIT", 2)
    monkeypatch.setattr(maintenance, "_sleep", lambda seconds: None)
    blocker = engine.connect()
    blocker.begin()
    blocker.execute(text("LOCK TABLE spans_default IN SHARE UPDATE EXCLUSIVE MODE"))
    try:
        status, job = _run(engine, SPAN_INDEX)
    finally:
        blocker.close()
    assert status == "failed"
    assert "a lock wait timed out (2 tries)" in job.error


def test_two_jobs_never_build_the_same_index_at_once(migrated_postgres, monkeypatch):
    engine = migrated_postgres
    _drop_span_index(engine)
    holder = engine.connect().execution_options(isolation_level="AUTOCOMMIT")
    holder.execute(text("SELECT pg_advisory_lock(hashtext(:k))"), {"k": f"qym:deferred_index:{SPAN_INDEX}"})
    pauses = []

    def pause(seconds):
        pauses.append(seconds)
        # The other job finishes. Unlock first: a pooled connection keeps its session lock.
        holder.execute(text("SELECT pg_advisory_unlock_all()"))
        holder.close()

    monkeypatch.setattr(maintenance, "_sleep", pause)
    status, job = _run(engine, SPAN_INDEX)
    assert status == "succeeded", job.error
    assert len(pauses) == 1
    assert "another job is building this index" in job.log


def test_the_lease_is_renewed_while_one_long_step_runs(migrated_postgres, monkeypatch):
    engine = migrated_postgres
    factory = _factory(engine)
    monkeypatch.setattr(maintenance, "LEASE_RENEW_SECONDS", 0.05)
    seen = []
    renewed = threading.Event()

    @maintenance.register("test_long_step")
    def _long_step(ctx):
        with factory() as db:
            first = db.get(MaintenanceJob, ctx.job_id).lease_until
        # Wait (bounded) until the keeper moved the lease while this step still runs.
        for _ in range(200):
            with factory() as db:
                now = db.get(MaintenanceJob, ctx.job_id).lease_until
            if now > first:
                seen.append((first, now))
                renewed.set()
                break
            threading.Event().wait(0.02)
        return True

    _clear_jobs(engine)
    try:
        with factory() as db:
            maintenance.enqueue(db, "test_long_step")
            db.commit()
        assert maintenance.MaintenanceWorker(factory, engine).tick() == "succeeded"
        assert renewed.is_set()
    finally:
        maintenance._REGISTRY.pop("test_long_step", None)


def test_lease_renewal_stops_when_another_worker_owns_the_job(migrated_postgres):
    engine = migrated_postgres
    factory = _factory(engine)
    _clear_jobs(engine)
    with factory() as db:
        job = maintenance.enqueue(db, "create_deferred_indexes", {"indexes": [SPAN_INDEX]})
        job.lease_owner = "other"
        job.lease_until = datetime.utcnow() + timedelta(seconds=5)
        db.commit()
        job_id = job.id
    keeper = maintenance._LeaseKeeper(engine, job_id, "me")
    assert keeper.renew() is False
    with factory() as db:
        assert db.get(MaintenanceJob, job_id).lease_owner == "other"
    assert maintenance._LeaseKeeper(engine, job_id, "other").renew() is True


def test_two_workers_never_run_one_job_at_once_when_a_step_outlives_the_lease(migrated_postgres, monkeypatch):
    """The preprod failure: a step longer than the lease let the second worker
    claim the job and run the same step beside the first."""
    engine = migrated_postgres
    factory = _factory(engine)
    monkeypatch.setattr(maintenance, "LEASE_SECONDS", 1)
    monkeypatch.setattr(maintenance, "LEASE_RENEW_SECONDS", 0.2)
    running = threading.Event()
    release = threading.Event()
    runs = []

    @maintenance.register("test_slow_step")
    def _slow_step(ctx):
        runs.append(ctx.lease_owner)
        running.set()
        release.wait(10)  # three times the lease
        return True

    _clear_jobs(engine)
    try:
        with factory() as db:
            maintenance.enqueue(db, "test_slow_step")
            db.commit()
        first = maintenance.MaintenanceWorker(factory, engine)
        second = maintenance.MaintenanceWorker(factory, engine)
        results = []
        thread = threading.Thread(target=lambda: results.append(first.tick()))
        thread.start()
        assert running.wait(10)
        deadline = datetime.utcnow() + timedelta(seconds=3)
        while datetime.utcnow() < deadline:
            assert second.tick() is None  # the lease stays valid: nothing to claim
            threading.Event().wait(0.1)
        release.set()
        thread.join(10)
        assert results == ["succeeded"]
        assert runs == [first.owner]
    finally:
        release.set()
        maintenance._REGISTRY.pop("test_slow_step", None)


def test_admin_statistics_scans_are_bounded(migrated_postgres, monkeypatch):
    from qym_platform.tools.perf import db_stats

    monkeypatch.setattr(db_stats, "_EVENT_TYPES", text("SELECT 'x' AS type, 1 AS rows, 1 AS payload_bytes FROM pg_sleep(2)"))
    stats = db_stats.collect(migrated_postgres, top=5, span_sample=False, statement_timeout_ms=200)
    assert stats["run_events_by_type"] == []  # the tab still renders
    assert "statement timeout" in stats["errors"]["run_events_by_type"]
    assert "spans_by_scope_sample" not in stats
    assert isinstance(stats["partitions"], list)  # later reads still run
    full = db_stats.collect(migrated_postgres, top=5, sample_pct=1.0)
    assert "rows" in full["spans_by_scope_sample"]
    # Without a limit nothing is cut off (pg_stat_statements may be absent in the test database).
    assert set(full.get("errors", {})) <= {"top_statements"}
