"""Transactional dashboard projection contracts, against independent legacy output."""

from __future__ import annotations

import copy
import os
import random
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from pathlib import Path

import pytest
from sqlalchemy import delete, event, func, null, select, update
from sqlalchemy.orm import Session, sessionmaker

os.environ.setdefault("QYM_DATABASE_URL", "sqlite://")
from qym_platform.api import runs as runs_api
from qym_platform.auth import Principal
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
from qym_platform.db.models import (
    Approval,
    ApprovalDecision,
    Dataset,
    DatasetAlias,
    DatasetVersion,
    DatasetVersionStatus,
    Run,
    RunItem,
    RunItemAttempt,
    RunItemPassScore,
    RunItemScore,
    RunMetricSpec,
    RunWorkflowStatus,
    User,
)
from qym_platform.services import dashboard_summaries as service
from qym_platform.services.dashboard_outbox import enqueue_snapshots, snapshot


def run(db, run_id="r", **kwargs):
    obj = Run(
        id=run_id,
        project_id="p",
        created_by_user_id="u",
        owner_user_id="u",
        task="task",
        dataset="dataset",
        model="openai/model",
        metrics=["score", "other"],
        started_at=datetime(2026, 9, 1, 12),
        created_at=datetime(2026, 9, 1, 12),
        run_metadata={"total_items": 4},
        run_config={},
        status=RunWorkflowStatus.RUNNING,
        last_event_at=datetime.utcnow(),
    )
    for key, value in kwargs.items():
        setattr(obj, key, value)
    db.add(obj)
    db.flush()
    return obj


def item(db, item_id="i", run_id="r", **kwargs):
    obj = RunItem(
        run_id=run_id,
        item_id=item_id,
        input={"private": "payload"},
        output="answer",
        latency_ms=10.0,
    )
    for key, value in kwargs.items():
        setattr(obj, key, value)
    db.add(obj)
    return obj


def drain(engine, *, max_events=500, max_partitions=20):
    for _ in range(100):
        with Session(engine, autoflush=False) as db:
            service.drain_dashboard_changes(
                db, max_events=max_events, max_partitions=max_partitions
            )
            db.commit()
            pending = db.scalar(
                select(func.count())
                .select_from(Partition)
                .where(Partition.queue_state.in_(["pending", "backfill"]))
            )
        if not pending:
            return
    raise AssertionError("projection failed to settle")


def projected(engine, run_id="r"):
    with Session(engine) as db:
        return {**db.get(Dimension, run_id).descriptor, **db.get(Summary, run_id).data}


def legacy(engine, run_id="r"):
    # Keep this oracle independent of the projected response under test.
    from unittest.mock import patch

    with Session(engine) as db, patch.object(
        runs_api, "_published_run_rows", return_value={}
    ):
        result = runs_api.legacy_list_runs(
            limit=500,
            offset=0,
            project_slug="test",
            status=None,
            exclude_live=False,
            include_total=True,
            user=None,
            user_id=None,
            owner_user_id=None,
            db=db,
            principal=Principal(user=db.get(User, "u"), auth_type="none"),
        )
    return next(
        row
        for models in result["tasks"].values()
        for rows in models.values()
        for row in rows
        if row["run_id"] == run_id
    )


def assert_legacy_parity(engine, run_id="r"):
    expected, actual = legacy(engine, run_id), projected(engine, run_id)
    for key, value in expected.items():
        assert actual[key] == value, (key, actual[key], value)


def test_transactional_rollback_and_numeric_only_events(database):
    with Session(database) as db:
        run(db)
        item(db)
        db.flush()
        assert db.scalar(select(func.count()).select_from(Change)) == 2
        db.rollback()
    with Session(database) as db:
        assert db.scalar(select(func.count()).select_from(Change)) == 0
        assert db.scalar(select(func.count()).select_from(Partition)) == 0
        run(db)
        item(db)
        db.commit()
        columns = set(Change.__table__.columns.keys())
        assert not columns & {"payload", "input", "output", "metadata", "score_raw"}
        assert db.scalar(select(func.count()).select_from(Change)) == 2


def test_execution_errors_include_metrics_and_deduplicate_each_repeat_pass(database):
    with Session(database) as db:
        run(
            db,
            metrics=["accuracy", "valid_sql"],
            samples=2,
            status=RunWorkflowStatus.COMPLETED,
            run_metadata={"total_items": 1, "last_completed_pass": 2},
        )
        item(db)
        for pass_number, status in ((1, "FAILED"), (2, "COMPLETED")):
            db.add(
                RunItemAttempt(
                    run_id="r",
                    item_id="i",
                    pass_number=pass_number,
                    attempt_number=1,
                    status=status,
                    is_last_attempt=True,
                )
            )
        # Pass 1 has both a task and metric exception. Pass 2 has exceptions
        # in two metrics. Each item/pass execution must still count only once.
        for pass_number, metric_name in (
            (1, "accuracy"),
            (2, "accuracy"),
            (2, "valid_sql"),
        ):
            db.add(
                RunItemPassScore(
                    run_id="r",
                    item_id="i",
                    metric_name=metric_name,
                    pass_number=pass_number,
                    score_numeric=0.0,
                    meta={"status": "error", "error": "metric crashed"},
                )
            )
        db.commit()

    drain(database)
    expected, actual = legacy(database), projected(database)
    assert expected["execution_error_count"] == 2
    assert actual["execution_error_count"] == 2
    assert [entry["error_count"] for entry in actual["pass_summaries"]] == [1, 1]
    assert_legacy_parity(database)


def test_exact_legacy_means_median_errors_nulls_progress_and_metadata(database):
    with Session(database) as db:
        run(
            db,
            run_config={
                "run_name": "exact",
                "git_branch": " main ",
                "git_commit": " abc ",
            },
            run_metadata={
                "total_items": 6,
                "trace_stats": {"avg_reasoning_tokens": 2},
                "product_eval": {"name": "product"},
            },
        )
        item(db, "a", latency_ms=1.0, error=None)
        item(db, "b", latency_ms=9.0, error="", retry_count=2)
        item(db, "c", latency_ms=30.0, output=None)
        item(db, "d", latency_ms=None, output=null())
        item(
            db,
            "e",
            latency_ms=17.0,
            item_metadata={
                "root_cause": "cause",
                "metric_analyses": {
                    "score": {"root_cause": "cause"},
                    "other": {"root_cause": "second"},
                },
            },
        )
        db.add_all(
            [
                RunItemScore(
                    run_id="r", item_id="a", metric_name="score", score_numeric=0.8
                ),
                RunItemScore(
                    run_id="r", item_id="b", metric_name="score", score_numeric=100
                ),
                RunItemScore(
                    run_id="r", item_id="e", metric_name="other", score_numeric=12
                ),
            ]
        )
        db.commit()
    drain(database, max_events=2)
    assert_legacy_parity(database)
    with Session(database) as db:
        assert db.get(Dimension, "r").dataset == "dataset"
        assert db.get(Dimension, "r").version == "main/abc"
        assert db.get(Dimension, "r").model == "model|||reasoning"
        assert db.get(Summary, "r").score_max == 100
    with Session(database) as db:
        obj = db.scalar(select(RunItem).where(RunItem.item_id == "b"))
        obj.error = None
        obj.latency_ms = 4
        obj = db.scalar(select(RunItemScore).where(RunItemScore.item_id == "a"))
        obj.score_numeric = 0.4
        db.commit()
    drain(database)
    assert_legacy_parity(database)


def test_duplicate_out_of_order_and_tombstone_converge(database):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
    drain(database)
    with Session(database) as db:
        obj = db.scalar(select(RunItem))
        obj.latency_ms = 20
        db.commit()
        obj.latency_ms = 30
        db.commit()
    with Session(database, autoflush=False) as db:
        events = list(
            db.scalars(
                select(Change)
                .where(Change.published_at.is_(None))
                .order_by(Change.source_version)
            )
        )
        assert len(events) == 2
        assert service.apply_event(db, events[1])
        assert not service.apply_event(db, events[0])
        assert not service.apply_event(db, events[1])
        db.commit()
        assert db.get(Summary, "r").latency_sum == 30
    with Session(database) as db:
        db.delete(db.scalar(select(RunItem)))
        db.commit()
    drain(database)
    with Session(database) as db:
        deleted = db.scalar(select(Record).where(Record.record_kind == "item"))
        assert not deleted.present
        old = db.scalar(
            select(Change)
            .where(Change.record_kind == "item")
            .order_by(Change.source_version)
        )
        assert not service.apply_event(db, old)
        assert db.get(Summary, "r").count == 0
        db.commit()


def test_soft_delete_restore_and_timestamp_move_adjust_all_buckets(database):
    with Session(database) as db:
        run(db)
        item(db, latency_ms=7)
        run(db, "other", started_at=datetime(2026, 9, 2, 12))
        item(db, "other", run_id="other", latency_ms=80)
        db.commit()
    drain(database)
    with Session(database) as db:
        obj = db.get(Run, "r")
        obj.deleted_at = datetime.utcnow()
        db.commit()
    drain(database)
    with Session(database) as db:
        assert not db.get(Dimension, "r").present
        assert (
            sum(db.scalars(select(Bucket.count).where(Bucket.granularity == "hour")))
            == 1
        )
        obj = db.get(Run, "r")
        obj.deleted_at = None
        obj.started_at = datetime(2026, 9, 2, 12)
        db.commit()
    drain(database)
    with Session(database) as db:
        assert db.get(Dimension, "r").present
        buckets = list(db.scalars(select(Bucket).where(Bucket.granularity == "hour")))
        assert sum(b.count for b in buckets) == 2
        nonempty = next(b for b in buckets if b.count)
        assert (nonempty.latency_min, nonempty.latency_max) == (7, 80)
        assert all(b.latency_min is None for b in buckets if not b.count)
        assert (
            sum(
                db.scalars(
                    select(Histogram.count).where(
                        Histogram.granularity == "hour",
                        Histogram.value_kind == "latency",
                    )
                )
            )
            == 2
        )


def test_extrema_dirty_then_exact_numeric_only_repair(database):
    with Session(database) as db:
        run(db)
        item(db, "min", latency_ms=1)
        item(db, "max", latency_ms=20)
        db.commit()
    drain(database)
    with Session(database) as db:
        db.delete(db.scalar(select(RunItem).where(RunItem.item_id == "min")))
        db.commit()
    with Session(database) as db:
        change = db.scalar(select(Change).where(Change.published_at.is_(None)))
        service.apply_event(db, change)
        db.flush()
        bucket = db.scalar(select(Bucket).where(Bucket.granularity == "hour"))
        assert bucket.extrema_state == "dirty_known"
        assert service.extrema_payload(bucket)["latency_min"] is None
        statements = []

        def capture(conn, cursor, statement, parameters, context, executemany):
            statements.append(statement.lower())

        event.listen(database, "before_cursor_execute", capture)
        try:
            service.repair_extrema(db, bucket.project_key, bucket.bucket_key)
        finally:
            event.remove(database, "before_cursor_execute", capture)
        assert (bucket.latency_min, bucket.latency_max) == (20, 20)
        assert not any(
            "run_items" in s or "run_item_scores" in s or " spans " in s
            for s in statements
        )
        db.commit()


def test_late_events_deadletter_and_freshness_remains_updating(database):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
        obj = db.scalar(select(Change).where(Change.record_kind == "item"))
        obj.created_at = datetime.utcnow() - timedelta(days=31)
        db.commit()
    drain(database)
    with Session(database) as db:
        assert db.scalar(select(func.count()).select_from(DeadLetter)) == 1
        assert db.get(Partition, "r").queue_state == "repair_required"
        assert service.dashboard_freshness(db, ["p"])["freshness"]["updating"]
        assert db.get(Summary, "r").count == 0


def test_schema_failure_and_transient_retry_are_durable(database, monkeypatch):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
        obj = db.scalar(select(Change).where(Change.record_kind == "item"))
        obj.operation = "BAD"
        db.commit()
    drain(database)
    with Session(database) as db:
        assert db.scalar(select(func.count()).select_from(DeadLetter)) == 1
        assert db.get(Summary, "r").count == 0
    with Session(database) as db:
        run(db, "retry")
        item(db, run_id="retry")
        db.commit()
    original = service.apply_event

    def fail_once(db, obj, **kwargs):
        if obj.partition_key == "retry" and obj.record_kind == "item":
            raise RuntimeError("transient failure")
        return original(db, obj, **kwargs)

    monkeypatch.setattr(service, "apply_event", fail_once)
    for n in range(5):
        with Session(database) as db:
            service.process_partition(db, "retry")
            db.commit()
    with Session(database) as db:
        assert db.get(Partition, "retry").queue_state == "repair_required"
        assert db.get(Partition, "retry").retry_count == 5
        assert db.scalar(select(func.count()).select_from(DeadLetter)) == 2
        assert db.get(Summary, "retry").count == 0


def test_bulk_mutations_repeat_deletion_and_dimension_changes(database):
    with Session(database) as db:
        run(db, samples=3, run_metadata={"total_items": 2, "last_completed_pass": 2})
        item(db, "a", latency_ms=5)
        item(db, "b", latency_ms=15, error="error")
        for p in (1, 2):
            for i, lat in (("a", 5), ("b", 15)):
                db.add(
                    RunItemAttempt(
                        run_id="r",
                        item_id=i,
                        pass_number=p,
                        attempt_number=1,
                        status="FAILED" if i == "b" else "COMPLETED",
                        is_last_attempt=True,
                        latency_ms=lat + p,
                        task_started_at_ms=1000 * p,
                    )
                )
                db.add(
                    RunItemPassScore(
                        run_id="r",
                        item_id=i,
                        metric_name="score",
                        pass_number=p,
                        score_numeric=p / 3,
                        meta={"root_cause_analysis": {"root_cause": "same cause"}},
                    )
                )
        db.add(
            Approval(
                run_id="r",
                submitted_by_user_id="u",
                decision_by_user_id="u",
                decision=ApprovalDecision.APPROVED,
                comment="ok",
            )
        )
        db.commit()
    drain(database)
    assert_legacy_parity(database)
    with Session(database) as db:
        db.query(RunItemAttempt).filter(RunItemAttempt.pass_number == 2).delete(
            synchronize_session=False
        )
        db.query(RunItemPassScore).filter(RunItemPassScore.pass_number == 2).delete(
            synchronize_session=False
        )
        db.execute(update(RunItem).where(RunItem.item_id == "a").values(latency_ms=25))
        db.get(User, "u").display_name = "New owner"
        db.commit()
    drain(database)
    assert_legacy_parity(database)
    assert projected(database)["owner"]["display_name"] == "New owner"


def test_pass_deletions_leave_no_fake_passes_in_the_runs_list(database):
    """Deleting a few passes of a stopped run (17 Nov feedback, R10).

    Renumbering moves projection records to other pass numbers; the identities
    they left must be deleted, or the next passes keep the deleted pass's
    numbers. The never-run passes of a stopped run stay "not run".
    """
    from qym_platform.db.models import RunEvent
    from qym_platform.services.repeat_passes import delete_repeat_pass

    with Session(database) as db:
        run(
            db,
            samples=4,
            run_config={"samples": 4},
            run_metadata={"total_items": 2, "samples": 4, "last_completed_pass": 3},
            status=RunWorkflowStatus.STOPPED,
            ended_at=datetime(2026, 9, 1, 13),
        )
        sequence = 0
        for i in ("a", "b"):
            item(db, i, latency_ms=10)
            for p in (1, 2, 3):
                db.add(
                    RunItemAttempt(
                        run_id="r",
                        item_id=i,
                        pass_number=p,
                        attempt_number=2,
                        status="COMPLETED",
                        is_last_attempt=True,
                        latency_ms=10 * p,
                        task_started_at_ms=1000 * p,
                    )
                )
                db.add(
                    RunItemPassScore(
                        run_id="r",
                        item_id=i,
                        metric_name="score",
                        pass_number=p,
                        score_numeric=p / 4,
                    )
                )
                sequence += 1
                # A retried item: its event is attempt evidence in the projection.
                db.add(
                    RunEvent(
                        run_id="r",
                        event_id=f"e-{i}-{p}",
                        sequence=sequence,
                        type="item_completed",
                        sent_at=datetime(2026, 9, 1, 12),
                        payload={"item_id": i, "pass_number": p, "retry_count": 1},
                    )
                )
        db.add(
            RunEvent(
                run_id="r",
                event_id="started",
                sequence=0,
                type="run_started",
                sent_at=datetime(2026, 9, 1, 12),
                payload={"run_config": {"samples": 4}},
            )
        )
        db.commit()
    drain(database)
    for number in (2, 1):
        with Session(database) as db:
            delete_repeat_pass(db, db.get(Run, "r"), number, actor_user_id="u")
            db.commit()
        drain(database)

    with Session(database) as db:
        assert db.get(Run, "r").run_metadata["last_completed_pass"] == 1
        left = db.scalars(
            select(Record.pass_number)
            .where(
                Record.run_key == "r",
                Record.present,
                Record.record_kind.in_(("attempt", "pass_score")),
            )
            .distinct()
        ).all()
    # Only old pass 3 is left, as pass 1: nothing stays under 2, 3 or a
    # temporary negative number.
    assert sorted(left) == [1]
    data = projected(database)
    # Pass 4 never ran: it is pass 2 now and still "not run" (pending).
    assert data["samples"] == 2
    assert [(p["pass_number"], p["status"]) for p in data["pass_summaries"]] == [
        (1, "completed"),
        (2, "pending"),
    ]
    details = {p["pass_number"]: p for p in data["pass_details"]}
    assert details[1]["completed_count"] == 2
    assert details[1]["metric_means"]["score"] == pytest.approx(0.75)
    assert details[2]["completed_count"] == 0
    assert details[2]["metric_means"] == {}


def test_live_repeat_run_counts_item_passes_for_the_runs_list_bar(database):
    """A running repeat run's progress counts item passes (17 Nov R3).

    The runs list draws it as a single-pass run: a bar of the finished item
    passes out of items x passes. A retried attempt that is not the last does
    not count; a single-pass run has no such counts.
    """
    with Session(database) as db:
        run(
            db,
            samples=3,
            run_config={"samples": 3},
            run_metadata={"total_items": 2, "samples": 3, "last_completed_pass": 1},
        )
        for i in ("a", "b"):
            item(db, i, latency_ms=10)
        done = [("a", 1, True), ("b", 1, True), ("a", 2, True), ("b", 2, False)]
        for i, p, last in done:
            db.add(
                RunItemAttempt(
                    run_id="r",
                    item_id=i,
                    pass_number=p,
                    attempt_number=1,
                    status="COMPLETED" if last else "FAILED",
                    is_last_attempt=last,
                    latency_ms=10.0,
                    task_started_at_ms=1000 * p,
                )
            )
        run(db, "single", run_metadata={"total_items": 2})
        item(db, "x", run_id="single")
        db.commit()
    drain(database)
    data = projected(database)
    assert (data["pass_items_completed"], data["pass_items_total"]) == (3, 6)
    single = projected(database, "single")
    assert (single["pass_items_completed"], single["pass_items_total"]) == (None, None)


def test_bulk_mutations_read_snapshot_fields_in_chunks(database, monkeypatch):
    """A bulk UPDATE/DELETE of source rows locks them by key and reads only the
    snapshot fields, in bounded chunks: never the rows' input/output JSON."""
    from qym_platform.services import dashboard_outbox

    monkeypatch.setattr(dashboard_outbox, "BULK_SNAPSHOT_CHUNK", 2)
    with Session(database) as db:
        run(db, run_metadata={"total_items": 5})
        for i in range(5):
            item(
                db,
                str(i),
                latency_ms=i,
                input={"large": "x" * 1000},
                output="large output",
                item_metadata={"root_cause": f"cause-{i % 2}"},
            )
        db.commit()
    drain(database)
    assert_legacy_parity(database)
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        if statement.lstrip().lower().startswith("select"):
            statements.append(statement)

    event.listen(database, "before_cursor_execute", capture)
    try:
        with Session(database) as db:
            # The WHERE no longer matches after the update: the new values
            # are still read by key.
            db.execute(
                update(RunItem)
                .where(RunItem.error.is_(None), RunItem.item_id != "0")
                .values(error="failed", latency_ms=50)
            )
            db.execute(delete(RunItem).where(RunItem.item_id == "0"))
            db.commit()
    finally:
        event.remove(database, "before_cursor_execute", capture)
    reads = [s for s in statements if "run_items" in s]
    assert reads
    assert not [s for s in reads if "run_items.input" in s]
    # One keyed lock, then two-row chunks before and after the update.
    assert sum("IN (" in s.upper() and "run_items.id" in s for s in reads) >= 4
    drain(database)
    assert_legacy_parity(database)
    assert projected(database)["total_items"] == 4
    assert projected(database)["error_count"] == 4


def test_worker_defers_and_throttles_live_rebuilds_outside_the_partition_lock(
    database, monkeypatch
):
    """A live run's first rebuild publishes with its partition transaction;
    later rebuilds run after commit in their own transaction, at most once per
    interval, and still converge. Terminal publication stays transactional."""
    with Session(database) as db:
        run(db)
        item(db, "a")
        db.commit()
    worker = service.DashboardSummaryWorker(
        sessionmaker(database, autoflush=False), live_refresh_interval=3600
    )
    worker.tick()
    assert projected(database)["total_items"] == 1
    calls = []
    inner = service.refresh_live_summary

    def spy(db, run_id, **kw):
        # Called on a fresh session after the partition transaction committed.
        assert not db.dirty and not db.new
        calls.append(run_id)
        return inner(db, run_id, **kw)

    monkeypatch.setattr(service, "refresh_live_summary", spy)
    with Session(database) as db:
        item(db, "b", latency_ms=30.0)
        db.commit()
    worker.tick()
    with Session(database) as db:
        partition = db.get(Partition, "r")
        # Events and watermark committed; the rebuild waits for the interval.
        assert partition.last_applied_version == partition.last_enqueued_version
        assert db.get(Summary, "r").count == 2
    assert projected(database)["total_items"] == 1
    assert calls == []
    worker.live_refresh_interval = 0
    worker.tick()
    assert calls == ["r"]
    assert projected(database)["total_items"] == 2
    assert projected(database)["median_latency_ms"] == 20.0
    assert_legacy_parity(database)
    with Session(database) as db:
        db.get(Run, "r").status = RunWorkflowStatus.COMPLETED
        item(db, "c")
        db.commit()
    worker.live_refresh_interval = 3600
    worker.tick()
    assert projected(database)["total_items"] == 3
    assert projected(database)["status"] == "COMPLETED"
    assert "r" not in worker._live_refresh
    assert_legacy_parity(database)


def test_live_rebuild_skips_a_busy_row_and_retries_without_an_error(
    database, monkeypatch, caplog
):
    """A bucket or summary row held by another transaction is not waited for:
    the rebuild is skipped for this tick (debug log, counter), stays pending
    and succeeds on a later tick. Any other failure is still logged as one."""
    import logging

    with Session(database) as db:
        run(db)
        item(db, "a")
        db.commit()
    worker = service.DashboardSummaryWorker(
        sessionmaker(database, autoflush=False), live_refresh_interval=0
    )
    worker.tick()
    with Session(database) as db:
        item(db, "b")
        db.commit()
    inner = service.refresh_live_summary
    busy = {"left": 1}

    def flaky(db, run_id, **kw):
        assert kw.get("skip_locked") is True
        if busy["left"]:
            busy["left"] -= 1
            raise service.RowBusy("summary row held")
        return inner(db, run_id, **kw)

    monkeypatch.setattr(service, "refresh_live_summary", flaky)
    with caplog.at_level(logging.DEBUG, logger=worker._logger.name):
        worker.tick()
    assert worker.live_refresh_busy == 1
    assert worker._live_refresh["r"][1] is True, "still pending"
    assert not [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert any("skipped" in r.getMessage() for r in caplog.records)
    assert projected(database)["total_items"] == 1
    caplog.clear()
    worker.tick()
    assert worker.live_refresh_busy == 1
    assert worker._live_refresh["r"][1] is False
    assert projected(database)["total_items"] == 2
    # a failure that is not a busy row is still an error
    monkeypatch.setattr(
        service,
        "refresh_live_summary",
        lambda db, run_id, **kw: (_ for _ in ()).throw(RuntimeError("boom")),
    )
    with Session(database) as db:
        item(db, "c")
        db.commit()
    with caplog.at_level(logging.DEBUG, logger=worker._logger.name):
        worker.tick()
    assert [r for r in caplog.records if r.levelno >= logging.ERROR]
    assert worker.live_refresh_busy == 1


def test_is_lock_busy_classifies_sqlstates():
    from sqlalchemy.exc import OperationalError

    class Pg:
        def __init__(self, code):
            self.pgcode = code

    class Pg3:
        def __init__(self, code):
            self.sqlstate = code

    assert service.is_lock_busy(OperationalError("s", {}, Pg("55P03")))
    assert service.is_lock_busy(OperationalError("s", {}, Pg("40P01")))
    assert service.is_lock_busy(OperationalError("s", {}, Pg3("55P03")))
    assert service.is_lock_busy(service.RowBusy("held"))
    assert not service.is_lock_busy(OperationalError("s", {}, Pg("23505")))
    assert not service.is_lock_busy(RuntimeError("55P03"))


def test_live_rebuild_does_not_wait_for_a_held_summary_row_on_postgres(database):
    """PostgreSQL: with the summary row locked by another session the rebuild
    returns at once (SKIP LOCKED, so no server ERROR is logged) instead of
    waiting for ``lock_timeout``.

    The row is held only while the deferred rebuild runs: the partition step
    before it increments the same row with a plain UPDATE, which (by design)
    waits for the holder up to ``lock_timeout``."""
    if database.dialect.name != "postgresql":
        pytest.skip("SKIP LOCKED is a PostgreSQL feature")
    import time as _time

    with Session(database) as db:
        run(db)
        item(db, "a")
        db.commit()
    worker = service.DashboardSummaryWorker(
        sessionmaker(database, autoflush=False), live_refresh_interval=3600
    )
    worker.tick()
    with Session(database) as db:
        item(db, "b")
        db.commit()
    worker.tick()  # applies "b"; the rebuild is deferred (interval not elapsed)
    assert worker._live_refresh["r"][1] is True, "rebuild pending"
    worker.live_refresh_interval = 0
    holder = Session(database)
    holder.execute(
        select(Summary).where(Summary.run_key == "r").with_for_update()
    ).scalar_one()
    try:
        started = _time.monotonic()
        worker.tick()
        elapsed = _time.monotonic() - started
    finally:
        holder.rollback()
        holder.close()
    assert elapsed < 2.0, elapsed
    assert worker.live_refresh_busy == 1
    assert worker._live_refresh["r"][1] is True
    worker.tick()
    assert worker._live_refresh["r"][1] is False
    assert projected(database)["total_items"] == 2


def test_new_live_run_is_listed_while_ingest_holds_its_partition_row(database):
    """A new live run is in the runs list before the worker wins its partition.

    Every ingest write locks the run's ``dashboard_partition_state`` row until
    it commits, and the worker takes that row with ``SKIP LOCKED``. With
    overlapping ingest batches the row of a busy repeat run was never free, so
    the run had no dimension row (absent from the Runs view and the dashboard,
    present in the admin live list) until its writes paused after pass 1.
    """
    if database.dialect.name != "postgresql":
        pytest.skip("Requires independent transactions and row locks")
    from qym_platform.api.dashboard import _base_conditions, _query

    with Session(database) as db:
        run(db, samples=3, run_config={"samples": 3})
        db.commit()
    worker = service.DashboardSummaryWorker(sessionmaker(database, autoflush=False))
    ingest = Session(database)
    try:
        item(ingest, "a")
        ingest.flush()  # the outbox upsert now holds the partition row
        for _ in range(3):
            worker.tick()
        with Session(database) as db:
            assert db.get(Partition, "r").last_applied_version == 0
            assert db.get(Dimension, "r") is not None, "run has no dimension row"
            listed = db.scalars(
                _query(Dimension.run_key).where(*_base_conditions({"id": "p"}))
            ).all()
            assert listed == ["r"]
            assert db.get(Summary, "r").projection_revision == 0  # "pending"
        ingest.commit()
    finally:
        ingest.close()
    worker.tick()
    assert projected(database)["total_items"] == 1
    assert_legacy_parity(database)


def test_projected_median_matches_python_median(database):
    import random
    import statistics

    rng = random.Random(7)
    for count in (1, 2, 5, 8):
        run_id = f"median-{count}"
        latencies = [rng.uniform(0.1, 9000.0) for _ in range(count)]
        with Session(database) as db:
            run(db, run_id, status=RunWorkflowStatus.COMPLETED)
            for n, latency in enumerate(latencies):
                item(db, str(n), run_id=run_id, latency_ms=latency)
            db.commit()
        drain(database)
        assert projected(database, run_id)["median_latency_ms"] == statistics.median(
            latencies
        )


def test_backfill_resumes_and_live_corrections_win(database):
    with Session(database) as db:
        db.info["dashboard_projection_worker"] = True
        run(db)
        for i in range(8):
            item(db, str(i), latency_ms=i)
            db.add(
                RunItemScore(
                    run_id="r",
                    item_id=str(i),
                    metric_name="score",
                    score_numeric=i / 10,
                )
            )
        db.commit()
    with Session(database) as db:
        assert service.bootstrap_partitions(db) == 1
        service.backfill_partition(db, "r", chunk_size=2)
        service.process_partition(db, "r")
        db.commit()
        assert db.get(Partition, "r").backfill_cursor == 2
    with Session(database) as db:
        obj = db.scalar(select(RunItem).where(RunItem.item_id == "0"))
        obj.latency_ms = 100
        db.delete(db.scalar(select(RunItem).where(RunItem.item_id == "7")))
        item(db, "new", latency_ms=40)
        db.commit()
    drain(database, max_events=2)
    assert_legacy_parity(database)
    with Session(database) as db:
        assert db.get(Partition, "r").backfill_complete
        assert db.get(Summary, "r").count == 8
        assert (
            sum(db.scalars(select(Bucket.count).where(Bucket.granularity == "hour")))
            == 8
        )


def test_partition_revisions_and_leases_do_not_hide_other_runs(database):
    with Session(database) as db:
        run(db)
        item(db)
        run(db, "second")
        item(db, run_id="second")
        db.commit()
    with Session(database) as db:
        service.process_partition(db, "second")
        db.commit()
        before = service.dashboard_freshness(db, ["p"])
        part = db.get(Partition, "r")
        part.lease_owner = "other-worker"
        part.lease_until = datetime.utcnow() + timedelta(seconds=60)
        db.commit()
        assert service.process_partition(db, "r", owner="my-worker") == 0
        part.lease_until = datetime.utcnow() - timedelta(seconds=1)
        db.commit()
        service.process_partition(db, "r", owner="my-worker")
        db.commit()
        after = service.dashboard_freshness(db, ["p"])
        assert after["revision"] > before["revision"]
        assert not after["freshness"]["updating"]
        assert service.dashboard_freshness(db, ["unrelated"])["revision"] == 0


def test_concurrent_same_bucket_atomic_deltas(database):
    if database.dialect.name != "postgresql":
        pytest.skip("SQLite single-connection fixture is intentionally serial")
    with Session(database) as db:
        for n in range(8):
            run(db, str(n))
            item(db, run_id=str(n), latency_ms=n + 1)
        db.commit()
    barrier = threading.Barrier(8)

    def process(n):
        barrier.wait(timeout=5)
        with Session(database) as db:
            service.process_partition(db, str(n))
            db.commit()

    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(process, range(8)))
    with Session(database) as db:
        bucket = db.scalar(select(Bucket).where(Bucket.granularity == "hour"))
        assert bucket.count == 8
        assert bucket.latency_sum == 36
        assert (bucket.latency_min, bucket.latency_max) == (1, 8)
        assert (
            sum(
                db.scalars(
                    select(Histogram.count).where(
                        Histogram.granularity == "hour",
                        Histogram.value_kind == "latency",
                    )
                )
            )
            == 8
        )


def test_worker_owns_sessions_and_stop_is_idempotent(database):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
    worker = service.DashboardSummaryWorker(
        sessionmaker(database, autoflush=False), interval=0.01
    )
    assert worker.tick() == 2
    assert worker.tick() == 0
    worker.start()
    worker.start()
    assert worker.stop(timeout=3)
    assert worker.stop(timeout=3)
    assert projected(database)["total_items"] == 1


def test_outbox_insert_batches_and_event_cause_identity(database):
    with Session(database) as db:
        run(db)
        db.commit()
        statements = []

        def capture(conn, cursor, statement, parameters, context, executemany):
            if statement.lower().startswith("insert into dashboard_change_events"):
                statements.append(statement)

        event.listen(database, "before_cursor_execute", capture)
        try:
            for i in range(100):
                item(db, str(i), item_metadata={"root_cause": f"cause-{i}"})
            db.commit()
        finally:
            event.remove(database, "before_cursor_execute", capture)
        assert len(statements) <= 2
        pairs = db.execute(
            select(Change.record_key, EventCause.cause_key).join(
                EventCause, EventCause.source_version == Change.source_version
            )
        ).all()
        import hashlib

        assert dict(pairs) == {
            f"r:{i}": hashlib.sha256(f"cause-{i}".encode()).hexdigest()
            for i in range(100)
        }


def test_source_commit_order_still_advances_publication_revision(database):
    with Session(database) as db:
        run(db)
        item(db, "first")
        item(db, "second")
        db.commit()
    with Session(database) as db:
        changes = list(
            db.scalars(
                select(Change)
                .where(Change.record_kind == "item")
                .order_by(Change.source_version)
            )
        )
        older_id = changes[0].source_version
        # Simulate an older source transaction that is not visible at first.
        changes[0].published_at = datetime.utcnow()
        service.process_partition(db, "r")
        db.commit()
        revision = service.dashboard_freshness(db, ["p"])["revision"]
        db.get(Change, older_id).published_at = None
        db.commit()
        service.process_partition(db, "r")
        db.commit()
        assert db.get(Summary, "r").count == 2
        assert service.dashboard_freshness(db, ["p"])["revision"] > revision


def test_background_liveness_expiry_and_heartbeat_restore(database):
    from qym_platform.services.run_lifecycle import mark_run_running

    start = datetime.utcnow()
    with Session(database) as db:
        run(db, last_event_at=start)
        item(db)
        db.commit()
    drain(database)
    with Session(database) as db:
        assert (
            service.reconcile_expired_dashboard_runs(
                db, now=start + timedelta(seconds=61), timeout_seconds=60
            )
            == 1
        )
        db.commit()
    drain(database)
    assert projected(database)["status"] == "STOPPED"
    with Session(database) as db:
        obj = db.get(Run, "r")
        mark_run_running(obj)
        obj.last_event_at = start + timedelta(seconds=62)
        db.commit()
    drain(database)
    assert projected(database)["status"] == "RUNNING"


def test_dataset_alias_repoint_refreshes_both_old_and_new_dimensions(database):
    with Session(database) as db:
        db.add(
            Dataset(
                id="d",
                project_id="p",
                name="Dataset",
                slug="dataset",
                created_by_user_id="u",
            )
        )
        db.flush()
        for id_, label in (("v1", "v1"), ("v2", "v2")):
            db.add(
                DatasetVersion(
                    id=id_, dataset_id="d", version=label, created_by_user_id="u"
                )
            )
        db.flush()
        alias = DatasetAlias(
            dataset_id="d",
            alias="production",
            dataset_version_id="v1",
            updated_by_user_id="u",
        )
        db.add(alias)
        run(db, dataset_version_id="v1")
        run(db, "second", dataset_version_id="v2")
        db.commit()
    drain(database)
    assert projected(database)["dataset_aliases"] == ["production"]
    # The version's status goes with the row: the runs list colours the version by it.
    assert projected(database)["dataset_version_status"] == "draft"
    with Session(database) as db:
        db.get(DatasetVersion, "v1").status = DatasetVersionStatus.PUBLISHED
        db.commit()
    drain(database)
    assert projected(database)["dataset_version_status"] == "published"
    assert projected(database, "second")["dataset_version_status"] == "draft"
    with Session(database) as db:
        db.scalar(select(DatasetAlias)).dataset_version_id = "v2"
        db.commit()
    drain(database)
    assert projected(database)["dataset_aliases"] == []
    assert projected(database, "second")["dataset_aliases"] == ["production"]
    # A row published before the status existed is stale: the worker publishes it again.
    with Session(database) as db:
        dimension = db.get(Dimension, "r")
        dimension.descriptor = {
            k: v for k, v in dimension.descriptor.items() if k != "dataset_version_status"
        }
        db.commit()
    with Session(database) as db:
        assert service.reconcile_summary_shapes(db) == 1
        db.commit()
    drain(database)
    assert projected(database)["dataset_version_status"] == "published"
    with Session(database) as db:
        assert service.reconcile_summary_shapes(db) == 0
    with Session(database) as db:
        assert db.get(Dimension, "r").dataset == "dataset␟v1"
        assert db.get(Dimension, "second").dataset == "dataset␟v2"


def test_explicit_repair_recovers_late_event_without_losing_evidence(database):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
        db.scalar(select(Change).where(Change.record_kind == "item")).created_at = (
            datetime.utcnow() - timedelta(days=31)
        )
        db.commit()
    drain(database)
    with Session(database) as db:
        assert service.request_dashboard_repair(db, "r")
        db.commit()
    drain(database, max_events=1)
    assert_legacy_parity(database)
    with Session(database) as db:
        assert db.scalar(select(func.count()).select_from(DeadLetter)) == 1
        assert db.get(Partition, "r").queue_state == "ready"
        assert (
            sum(db.scalars(select(Bucket.count).where(Bucket.granularity == "hour")))
            == 1
        )


def test_migration_frozen_schema_and_existing_history_seed(database):
    import importlib.util

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    path = (
        Path(__file__).parents[2]
        / "packages/platform/qym_platform/migrations/versions/0048_durable_dashboard_summaries.py"
    )
    assert "qym_platform.db" not in path.read_text()
    spec = importlib.util.spec_from_file_location("dashboard_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
    # 0056 adds a column to a table 0048 owns; replay it so the rebuilt schema is current.
    later = importlib.util.spec_from_file_location(
        "dashboard_hidden_at",
        path.parent / "0056_dimension_hidden_at.py",
    )
    later_migration = importlib.util.module_from_spec(later)
    later.loader.exec_module(later_migration)
    # 0069's overview tables reference 0048's summaries: replay them around it.
    overview = importlib.util.spec_from_file_location(
        "dashboard_overview_store",
        path.parent / "0069_dashboard_overview_store.py",
    )
    overview_migration = importlib.util.module_from_spec(overview)
    overview.loader.exec_module(overview_migration)
    # 0071 adds the runs search text column to 0048's dimensions table.
    search = importlib.util.spec_from_file_location(
        "dashboard_runs_search_text",
        path.parent / "0071_runs_search_text.py",
    )
    search_migration = importlib.util.module_from_spec(search)
    search.loader.exec_module(search_migration)
    with database.begin() as connection:
        migration.op = Operations(MigrationContext.configure(connection))
        overview_migration.op = later_migration.op = search_migration.op = migration.op
        overview_migration.downgrade()
        migration.downgrade()
        migration.upgrade()
        later_migration.upgrade()
        overview_migration.upgrade()
        search_migration.upgrade()
    with Session(database) as db:
        assert db.get(Partition, "r").queue_state == "backfill"
        assert not db.get(Partition, "r").backfill_complete
    drain(database, max_events=1)
    assert_legacy_parity(database)


def test_execution_error_migration_refreshes_existing_numeric_records(database):
    import importlib.util

    from alembic.migration import MigrationContext
    from alembic.operations import Operations

    with Session(database) as db:
        for run_id, samples in (("classic", 1), ("repeat", 2)):
            run(db, run_id, metrics=["accuracy"], samples=samples)
            item(db, run_id=run_id)
            score_model = RunItemScore if samples == 1 else RunItemPassScore
            score_args = {} if samples == 1 else {"pass_number": 1}
            db.add(score_model(
                run_id=run_id, item_id="i", metric_name="accuracy",
                score_numeric=0, meta={"status": "error", "error": "Judge failed"},
                **score_args,
            ))
            if samples > 1:
                db.add(RunItemAttempt(
                    run_id=run_id, item_id="i", pass_number=1, attempt_number=3,
                    status="completed", is_last_attempt=True, latency_ms=10,
                ))
        db.commit()
    drain(database)
    before = {run_id: projected(database, run_id) for run_id in ("classic", "repeat")}
    with Session(database) as db:
        # Before this PR, score snapshots did not retain execution errors and
        # attempts did not retain retry_count. Reproduce those stored records.
        db.execute(update(Record).values(error=0, retry_count=0))
        for run_id in before:
            service.refresh_run_summary(db, run_id, db.get(Partition, run_id).last_applied_version)
        db.commit()
    assert projected(database, "classic")["execution_error_count"] == 0
    assert projected(database, "repeat")["total_retries"] == 0

    path = Path(__file__).parents[2] / (
        "packages/platform/qym_platform/migrations/versions/"
        "0049_refresh_dashboard_execution_errors.py"
    )
    spec = importlib.util.spec_from_file_location("error_count_migration", path)
    migration = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(migration)
    with database.begin() as connection:
        migration.op = Operations(MigrationContext.configure(connection))
        migration.upgrade()
    drain(database, max_events=1)
    for run_id, expected in before.items():
        actual = projected(database, run_id)
        assert actual["execution_error_count"] == expected["execution_error_count"] == 1
        for key in ("total_items", "metric_averages", "total_retries", "error_count"):
            assert actual[key] == expected[key]
    assert projected(database, "repeat")["total_retries"] == 2


def test_concurrent_backfill_and_live_update_preserve_lock_order(database):
    if database.dialect.name != "postgresql":
        pytest.skip("requires independent row-level locks")
    with Session(database) as db:
        db.info["dashboard_projection_worker"] = True
        run(db)
        item(db)
        db.commit()
    with Session(database) as db:
        service.bootstrap_partitions(db)
        db.commit()
    locked = threading.Event()
    release = threading.Event()

    def mutate():
        with Session(database) as db:
            obj = db.scalar(select(RunItem).with_for_update())
            obj.latency_ms = 90
            locked.set()
            assert release.wait(5)
            db.commit()

    def backfill():
        assert locked.wait(5)
        with Session(database) as db:
            service.backfill_partition(db, "r", chunk_size=1)
            service.process_partition(db, "r")
            db.commit()

    with ThreadPoolExecutor(max_workers=2) as pool:
        writer = pool.submit(mutate)
        filler = pool.submit(backfill)
        assert locked.wait(5)
        release.set()
        writer.result(timeout=10)
        filler.result(timeout=10)
    drain(database, max_events=1)
    assert_legacy_parity(database)
    assert projected(database)["avg_latency_ms"] == 90


def test_concurrent_opposite_timestamp_moves_do_not_deadlock(database):
    if database.dialect.name != "postgresql":
        pytest.skip("requires independent row-level locks")
    first, second = datetime(2026, 9, 1, 12), datetime(2026, 9, 2, 12)
    with Session(database) as db:
        run(db, started_at=first)
        item(db, latency_ms=10)
        run(db, "second", started_at=second)
        item(db, run_id="second", latency_ms=20)
        db.commit()
    drain(database)
    with Session(database) as db:
        db.get(Run, "r").started_at = second
        db.get(Run, "second").started_at = first
        db.commit()
    barrier = threading.Barrier(2)

    def process(run_id):
        barrier.wait(5)
        with Session(database) as db:
            service.process_partition(db, run_id)
            db.commit()

    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(process, key) for key in ("r", "second")]
        for future in futures:
            future.result(timeout=10)
    with Session(database) as db:
        assert (
            sum(db.scalars(select(Bucket.count).where(Bucket.granularity == "hour")))
            == 2
        )


def test_terminal_backlog_does_not_publish_completed_partial_totals(database):
    with Session(database) as db:
        run(db)
        item(db, "first")
        db.commit()
    drain(database)
    previous = projected(database)
    with Session(database) as db:
        for n in range(12):
            item(db, str(n), latency_ms=n)
        obj = db.get(Run, "r")
        obj.status = RunWorkflowStatus.COMPLETED
        obj.ended_at = datetime.utcnow()
        db.commit()
    with Session(database) as db:
        service.process_partition(db, "r", max_events=3)
        db.commit()
        assert service.dashboard_freshness(db, ["p"])["freshness"]["updating"]
    # The status is mirrored into the row by the source transaction (the run
    # page already says COMPLETED); the numbers wait for the whole backlog.
    partial = projected(database)
    assert partial["status"] == "COMPLETED"
    assert {k: v for k, v in partial.items() if k not in ("status", "status_reason")} == {
        k: v for k, v in previous.items() if k not in ("status", "status_reason")
    }
    assert partial["total_items"] == previous["total_items"] == 1
    drain(database, max_events=3)
    assert projected(database)["status"] == "COMPLETED"
    assert projected(database)["total_items"] == 13
    assert_legacy_parity(database)


def test_new_terminal_backfill_waits_until_consistent_publication(database):
    with Session(database) as db:
        db.info["dashboard_projection_worker"] = True
        run(db, status=RunWorkflowStatus.COMPLETED)
        for n in range(12):
            item(db, str(n))
        db.commit()
    with Session(database) as db:
        service.bootstrap_partitions(db)
        service.backfill_partition(db, "r", chunk_size=3)
        service.process_partition(db, "r", max_events=1)
        db.commit()
        # Listed immediately with a pending summary; numbers arrive once consistent.
        assert db.get(Dimension, "r") is not None
        assert db.get(Summary, "r").projection_revision == 0
    drain(database, max_events=3)
    assert projected(database)["total_items"] == 12
    assert_legacy_parity(database)


def test_retention_requires_watermark_and_preserves_sequence(database):
    with Session(database) as db:
        run(db)
        item(db, item_metadata={"root_cause": "old"})
        db.commit()
    drain(database)
    with Session(database) as db:
        db.delete(db.scalar(select(RunItem)))
        db.commit()
    drain(database)
    old = datetime.utcnow() - timedelta(days=31)
    with Session(database) as db:
        previous = db.scalar(select(func.max(Change.source_version)))
        db.execute(update(Change).values(created_at=old))
        db.execute(
            update(Record).where(Record.present.is_(False)).values(updated_at=old)
        )
        part = db.get(Partition, "r")
        part.queue_state = "repair_required"
        db.commit()
        assert service.prune_dashboard_state(db) == 0
        assert service.prune_dashboard_events(db) == 0
        part.queue_state = "ready"
        part.last_applied_version = 0
        db.commit()
        assert service.prune_dashboard_events(db) == 0
        part.last_applied_version = part.last_enqueued_version
        db.commit()
        assert service.prune_dashboard_state(db) == 1
        assert service.prune_dashboard_events(db) == 3
        db.commit()
        assert db.scalar(select(func.count()).select_from(EventCause)) == 0
        item(db, "new")
        db.commit()
        assert db.scalar(select(func.max(Change.source_version))) > previous
    drain(database)
    assert projected(database)["total_items"] == 1



def test_retention_prunes_published_events_of_a_deleted_run_at_any_age(database):
    """C074: a deleted run's published events go at the next prune, without the
    30-day wait; a restore rebuilds from source, so nothing reads them again."""
    with Session(database) as db:
        run(db)
        item(db)
        run(db, run_id="kept")
        item(db, "k", run_id="kept")
        db.commit()
    drain(database)
    with Session(database) as db:
        deleted_events = db.scalar(
            select(func.count()).select_from(Change).where(Change.partition_key == "r")
        )
        assert deleted_events > 0
        db.get(Partition, "r").queue_state = "deleted"
        db.execute(
            update(Change)
            .where(Change.partition_key == "r")
            .values(published_at=datetime.utcnow())
        )
        db.commit()
        assert service.prune_dashboard_events(db) == deleted_events
        db.commit()
        left = {
            key: n
            for key, n in db.execute(
                select(Change.partition_key, func.count()).group_by(Change.partition_key)
            )
        }
        # The deleted run's events are gone; a ready run's recent events stay.
        assert "r" not in left
        assert left.get("kept", 0) > 0


def test_retention_keeps_unpublished_and_leased_events_of_a_deleted_run(database):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()
    drain(database)
    with Session(database) as db:
        part = db.get(Partition, "r")
        part.queue_state = "deleted"
        db.execute(update(Change).values(published_at=None))
        db.commit()
        assert service.prune_dashboard_events(db) == 0
        db.execute(update(Change).values(published_at=datetime.utcnow()))
        part.lease_until = datetime.utcnow() + timedelta(seconds=30)
        db.commit()
        assert service.prune_dashboard_events(db) == 0


def test_worker_prunes_the_outbox_at_most_once_a_minute(database, monkeypatch):
    calls = []
    monkeypatch.setattr(service, "prune_dashboard_events", lambda db, **kw: calls.append(kw) or 0)
    worker = service.DashboardSummaryWorker(sessionmaker(bind=database), interval=0)
    worker.tick()
    worker.tick()
    assert len(calls) == 1
    worker._next_event_prune = 0.0
    worker.tick()
    assert len(calls) == 2

def test_normal_worker_batches_numerical_sql(database):
    with Session(database) as db:
        run(db)
        for n in range(100):
            item(db, str(n), latency_ms=n)
        db.commit()
    statements = []

    def capture(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement.lower())

    event.listen(database, "before_cursor_execute", capture)
    try:
        drain(database)
    finally:
        event.remove(database, "before_cursor_execute", capture)
    assert len(statements) < 180
    assert (
        sum(
            statement.startswith("insert into dashboard_record_state")
            for statement in statements
        )
        <= 2
    )
    assert sum(statement.startswith("savepoint") for statement in statements) <= 2


@pytest.mark.parametrize(
    "status",
    [RunWorkflowStatus.COMPLETED, RunWorkflowStatus.APPROVED, RunWorkflowStatus.DRAFT],
)
def test_worker_historical_terminal_waits_for_all_source_kinds(database, status):
    with Session(database) as db:
        db.info["dashboard_projection_worker"] = True
        run(db, status=status)
        for n in range(12):
            item(db, str(n))
            db.add(
                RunItemScore(
                    run_id="r", item_id=str(n), metric_name="score", score_numeric=0.75
                )
            )
        db.commit()
    with Session(database) as db:
        service.bootstrap_partitions(db)
        db.commit()
    worker = service.DashboardSummaryWorker(
        sessionmaker(database, autoflush=False), max_events=3
    )
    for _ in range(30):
        worker.tick()
        with Session(database) as db:
            partition = db.get(Partition, "r")
            if not partition.backfill_complete:
                # Listed immediately with a pending summary; numbers arrive once consistent.
                assert db.get(Dimension, "r") is not None
                assert db.get(Summary, "r").projection_revision == 0
                assert service.dashboard_freshness(db, ["p"])["freshness"]["updating"]
            elif partition.queue_state == "ready":
                break
    else:
        raise AssertionError("historical backfill did not complete")
    assert projected(database)["status"] == status.value
    assert projected(database)["metric_averages"]["score"] == 0.75
    assert projected(database)["total_items"] == 12
    assert_legacy_parity(database)


def test_worker_repeated_publication_failure_deadletters_and_retains_source(
    database, monkeypatch
):
    with Session(database) as db:
        run(db)
        item(db)
        db.commit()

    def fail(*args, **kwargs):
        raise RuntimeError("publication failed")

    monkeypatch.setattr(service, "refresh_run_summary", fail)
    worker = service.DashboardSummaryWorker(sessionmaker(database, autoflush=False))
    for _ in range(5):
        worker.tick()
    with Session(database) as db:
        assert db.get(Partition, "r").queue_state == "repair_required"
        assert db.get(Partition, "r").retry_count == 5
        assert db.scalar(select(func.count()).select_from(DeadLetter)) == 2
        assert db.scalar(select(func.count()).select_from(RunItem)) == 1
        assert service.dashboard_freshness(db, ["p"])["freshness"]["updating"]


def test_missing_model_identity_matches_legacy_flattening(database):
    with Session(database) as db:
        run(db, model=None)
        db.commit()
    drain(database)
    with Session(database) as db:
        assert db.get(Dimension, "r").model == "nomodel|||plain"
        assert db.get(Dimension, "r").descriptor["model_name"] == ""


def test_source_flush_snapshots_membership_sets_once():
    from qym_platform.services.dashboard_outbox import _before_flush
    from sqlalchemy.util import IdentitySet

    class SessionProbe:
        def __init__(self):
            self.info = {}
            self.new_reads = self.deleted_reads = 0
            self._new = IdentitySet(
                RunItem(run_id="r", item_id=str(n)) for n in range(1000)
            )
            self.dirty = IdentitySet()

        @property
        def new(self):
            self.new_reads += 1
            return IdentitySet(self._new)

        @property
        def deleted(self):
            self.deleted_reads += 1
            return IdentitySet()

        def is_modified(self, obj, **kwargs):
            raise AssertionError("New objects need no dirty-state inspection")

    session = SessionProbe()
    _before_flush(session, None, None)
    assert session.new_reads == session.deleted_reads == 1
    assert len(session.info["dashboard_source_changes"]) == 1000
