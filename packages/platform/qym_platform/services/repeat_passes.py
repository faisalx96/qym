from __future__ import annotations

import re
from collections import defaultdict
from typing import Any, Dict, List, Optional

from qym_platform.datetime_utils import utc_now_naive
from qym_platform.log import get_logger
from qym_platform.services.score_edits import SCORE_EDIT_META_KEYS
from qym_platform.services.run_means import metric_directions, reduce_pass_scores
from qym_platform.db.models import (
    AuditLog,
    ReviewCorrection,
    Run,
    RunEvent,
    RunItem,
    RunItemAttempt,
    RunItemPassScore,
    RunItemScore,
    RunMetricAnalysis,
    RunTraceAggregate,
    RunWorkflowStatus,
    Span,
)
from qym_platform.services.span_scope import span_run_clause
from sqlalchemy import Integer, and_, cast, func, update
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Session

logger = get_logger(__name__)


class RepeatPassDeletionError(ValueError):
    def __init__(self, status_code: int, detail: str):
        self.status_code = status_code
        self.detail = detail
        super().__init__(detail)


def has_repeat_pass_context(run: Run) -> bool:
    """Keep a surviving repeat pass addressable after its siblings are removed."""
    metadata = run.run_metadata if isinstance(run.run_metadata, dict) else {}
    return int(run.samples or 1) > 1 or bool(metadata.get("has_repeat_pass_context"))


def pass_revision(run: Run) -> int:
    """Version the mapping from visible pass numbers to stored executions."""
    metadata = run.run_metadata if isinstance(run.run_metadata, dict) else {}
    value = metadata.get("pass_revision", 0)
    return value if type(value) is int and value >= 0 else 0


def completed_pass_numbers(metadata: Any) -> set[int]:
    """The passes whose own ``pass_completed`` event arrived, in any order.

    A pass can complete before an earlier one: when its tasks all fail, none of
    its items waits for metrics, while the earlier pass is still being scored.
    ``completed_passes`` keeps each one; a run ingested before that key existed
    has only ``last_completed_pass`` (every pass up to it).
    """
    md = metadata if isinstance(metadata, dict) else {}
    try:
        last = int(md.get("last_completed_pass") or 0)
    except (TypeError, ValueError):
        last = 0
    done = set(range(1, last + 1))
    raw = md.get("completed_passes")
    for value in raw if isinstance(raw, list) else []:
        try:
            number = int(value)
        except (TypeError, ValueError):
            continue
        if number >= 1:
            done.add(number)
    return done


def leading_completed_passes(done: Any) -> int:
    """How many passes from pass 1 on are completed with no gap (``last_completed_pass``)."""
    count = 0
    while count + 1 in done:
        count += 1
    return count


def pass_revision_matches(run: Run, expected: Any) -> bool:
    current = pass_revision(run)
    # Older clients may omit the token until pass numbers have changed.
    return (expected is None and current == 0) or (
        type(expected) is int and expected == current
    )


def lock_repeat_run(db: Session, run_id: str) -> Run:
    """Serialize pass deletion and recheck the current run before validation."""
    # A bulk request calls the deletion service repeatedly in one transaction.
    # Persist its previous pass removal before refreshing the locked run.
    db.flush()
    # FOR NO KEY UPDATE: it still serializes with ingest, reviews and other
    # saves (they conflict with it), but it does not block inserts of rows
    # that reference the run (FOR KEY SHARE). Editors lock an item and then
    # insert such rows; a plain FOR UPDATE here, taken before the item locks,
    # deadlocked against them on Postgres.
    run = (
        Run.active(db)
        .filter(Run.id == run_id)
        .populate_existing()
        .with_for_update(key_share=True)
        .one_or_none()
    )
    if run is None:
        raise RepeatPassDeletionError(404, "Run not found")
    return run


def _lock_run_items(db: Session, run_id: str) -> None:
    # Issue edits and review actions lock the item before its pass score. Take
    # the same boundary, in bulk-review order, before deleting or renumbering
    # any source rows. A waiting review then reloads its inactive correction.
    (
        db.query(RunItem.id)
        .filter(RunItem.run_id == run_id)
        .order_by(RunItem.item_id)
        .with_for_update()
        .all()
    )


def _remap_pass_reviews(db: Session, run_id: str, deleted_pass: int) -> int:
    """Retain deleted-pass evidence and move surviving review references."""
    source_scope = (
        ReviewCorrection.run_id == run_id,
        ReviewCorrection.pass_deleted_at.is_(None),
    )
    retired = (
        db.query(ReviewCorrection)
        .filter(*source_scope, ReviewCorrection.pass_number == deleted_pass)
        .update(
            {
                ReviewCorrection.is_active: False,
                ReviewCorrection.pass_deleted_at: utc_now_naive(),
            },
            synchronize_session=False,
        )
    )
    # Include superseded history of surviving passes. Changing the locator
    # must not alter its evidence, verdict, reviewer, or review timestamp.
    db.query(ReviewCorrection).filter(
        *source_scope, ReviewCorrection.pass_number > deleted_pass
    ).update(
        {ReviewCorrection.pass_number: ReviewCorrection.pass_number - 1},
        synchronize_session=False,
    )
    return int(retired or 0)


_PASS_META_KEY_RE = re.compile(r"^pass_(\d+)(_.+)$")


def _renumber_pass_edit_meta(
    stored_meta: Optional[Dict[str, Any]], deleted_pass: int
) -> Dict[str, Any]:
    result: Dict[str, Any] = {}
    for key, value in (stored_meta or {}).items():
        match = _PASS_META_KEY_RE.match(str(key))
        if not match:
            result[str(key)] = value
            continue
        pass_number = int(match.group(1))
        if pass_number == deleted_pass:
            continue
        if pass_number > deleted_pass:
            pass_number -= 1
        result[f"pass_{pass_number}{match.group(2)}"] = value
    return result


def _aggregate_meta(
    observed: int,
    stored_meta: Optional[Dict[str, Any]],
) -> Dict[str, Any]:
    meta: Dict[str, Any] = {
        "sample_reducer": "mean",
        "samples_observed": int(observed),
    }
    for key, value in (stored_meta or {}).items():
        if key in SCORE_EDIT_META_KEYS or key.startswith("pass_"):
            meta[key] = value
    return meta


def _recover_completed_outputs(
    db: Session, run_id: str, wanted: set[tuple[str, int]]
) -> Dict[tuple[str, int], Any]:
    recovered: Dict[tuple[str, int], Any] = {}
    if not wanted:
        return recovered
    rows = (
        db.query(RunEvent.payload)
        .filter(RunEvent.run_id == run_id, RunEvent.type == "item_completed")
        .order_by(RunEvent.sequence.asc())
        .all()
    )
    for (payload,) in rows:
        if not isinstance(payload, dict):
            continue
        item_id = str(payload.get("item_id") or "")
        try:
            pass_number = max(1, int(payload.get("pass_number") or 1))
        except (TypeError, ValueError):
            pass_number = 1
        key = (item_id, pass_number)
        if key in wanted and "output" in payload:
            recovered[key] = payload.get("output")
    return recovered


_TRACE_METADATA_BATCH = 500


def _refresh_trace_metadata(db: Session, run: Run) -> None:
    # Representative item/trace mappings changed outside ingestion. Invalidate
    # the private ledger atomically; the next live batch backfills it once.
    from qym_platform.db.models import (
        RunTraceContribution,
        RunTraceNamedContribution,
        RunTraceSummary,
    )

    for model in (RunTraceContribution, RunTraceNamedContribution, RunTraceSummary):
        db.query(model).filter(model.run_id == run.id).delete(synchronize_session=False)

    from qym_platform.api.ingest import (
        _build_run_trace_stats,
        _public_trace_bucket,
        _sanitize_for_json,
        _trace_bucket_from_aggregate,
    )

    aggregates = (
        db.query(RunTraceAggregate).filter(RunTraceAggregate.run_id == run.id).all()
    )
    run_metadata = dict(run.run_metadata) if isinstance(run.run_metadata, dict) else {}
    if "trace_stats" not in run_metadata and not aggregates:
        return

    buckets = {
        aggregate.trace_id: _trace_bucket_from_aggregate(aggregate)
        for aggregate in aggregates
    }
    run_buckets: List[Dict[str, Any]] = []
    # Only the columns read here (not inputs/outputs), and only changed
    # metadata is written back, by primary key in batches.
    db.flush()
    rows = db.query(
        RunItem.id,
        RunItem.trace_id,
        RunItem.item_metadata,
        and_(RunItem.error.isnot(None), RunItem.error != "").label("has_error"),
    ).filter(RunItem.run_id == run.id)
    updates: List[Dict[str, Any]] = []
    for row in rows:
        bucket = buckets.get(row.trace_id or "")
        item_metadata = (
            dict(row.item_metadata) if isinstance(row.item_metadata, dict) else {}
        )
        if bucket and int(bucket.get("span_count") or 0) > 0:
            item_metadata["trace_stats"] = _sanitize_for_json(
                _public_trace_bucket(bucket)
            )
            if not row.has_error:
                run_buckets.append(bucket)
        else:
            item_metadata.pop("trace_stats", None)
        item_metadata = _sanitize_for_json(item_metadata)
        if item_metadata != row.item_metadata:
            updates.append({"id": row.id, "item_metadata": item_metadata})
    for start in range(0, len(updates), _TRACE_METADATA_BATCH):
        db.execute(update(RunItem), updates[start : start + _TRACE_METADATA_BATCH])
    if updates:
        # RunItem objects a caller loaded must not keep the old metadata.
        for obj in list(db.identity_map.values()):
            if isinstance(obj, RunItem) and obj.run_id == run.id:
                db.expire(obj, ["item_metadata"])

    run_metadata["trace_stats"] = _build_run_trace_stats(run_buckets)
    run.run_metadata = _sanitize_for_json(run_metadata)


def _renumber_rows(db: Session, run_id: str, deleted_pass: int) -> None:
    # Use negative temporary values so unique constraints cannot collide while
    # old pass N+1 becomes new pass N.
    for model in (RunItemAttempt, RunItemPassScore):
        (
            db.query(model)
            .filter(model.run_id == run_id, model.pass_number > deleted_pass)
            .update(
                {model.pass_number: -model.pass_number},
                synchronize_session=False,
            )
        )
        db.flush()
        (
            db.query(model)
            .filter(model.run_id == run_id, model.pass_number < 0)
            .update(
                {model.pass_number: -model.pass_number - 1},
                synchronize_session=False,
            )
        )
        db.flush()


_RUN_LEVEL_EVENT_TYPES = ("run_started", "run_completed")


def _rewrite_events_sql(db: Session, run: Run, deleted_pass: int) -> int:
    """PostgreSQL: renumber pass_number inside JSON payloads without loading them.

    ORM bulk statements are used (not raw SQL) so the dashboard outbox hook can
    snapshot the affected rows and keep the projection consistent.
    """
    pass_text = RunEvent.payload.op("->>")("pass_number")
    numbered = pass_text.op("~")("^[0-9]+$")
    pass_int = cast(pass_text, Integer)
    scoped = (
        RunEvent.run_id == run.id,
        ~RunEvent.type.in_(_RUN_LEVEL_EVENT_TYPES),
        numbered,
    )
    deleted = (
        db.query(RunEvent)
        .filter(*scoped, pass_int == deleted_pass)
        .delete(synchronize_session=False)
    )
    db.query(RunEvent).filter(*scoped, pass_int > deleted_pass).update(
        {
            RunEvent.payload: func.jsonb_set(
                # Migration 0052 can defer large tables, leaving payload as JSON.
                cast(RunEvent.payload, JSONB),
                "{pass_number}",
                func.to_jsonb(pass_int - 1),
            )
        },
        synchronize_session=False,
    )
    return int(deleted or 0)


def _last_completed_after_delete(
    run: Run, samples: int, deleted_pass: int
) -> Optional[int]:
    """The run's last completed pass once ``deleted_pass`` is gone (None: unknown).

    Only the passes up to it count as completed. Passes after it keep their
    place: a stopped run's passes that never ran stay "not run" after a
    delete, instead of turning into completed passes with no data.
    """
    metadata = run.run_metadata if isinstance(run.run_metadata, dict) else {}
    raw = metadata.get("last_completed_pass")
    try:
        last = int(raw) if raw is not None else None
    except (TypeError, ValueError):
        last = None
    if last is None:
        if run.status != RunWorkflowStatus.COMPLETED:
            return None
        last = samples
    if last >= deleted_pass:
        last -= 1
    return max(0, min(last, samples - 1))


def _rewrite_events(
    db: Session,
    run: Run,
    deleted_pass: int,
    new_samples: int,
    last_completed: Optional[int] = None,
) -> int:
    if db.get_bind().dialect.name == "postgresql":
        deleted_events = _rewrite_events_sql(db, run, deleted_pass)
        # Only the two run-level rows carry nested samples/run_metadata fields.
        rows = (
            db.query(RunEvent)
            .filter(
                RunEvent.run_id == run.id, RunEvent.type.in_(_RUN_LEVEL_EVENT_TYPES)
            )
            .all()
        )
    else:
        deleted_events = 0
        rows = db.query(RunEvent).filter(RunEvent.run_id == run.id).all()
    for event in rows:
        payload = dict(event.payload) if isinstance(event.payload, dict) else {}
        try:
            event_pass = (
                int(payload["pass_number"])
                if payload.get("pass_number") is not None
                else None
            )
        except (TypeError, ValueError):
            event_pass = None

        if event_pass == deleted_pass:
            db.delete(event)
            deleted_events += 1
            continue
        if event_pass is not None and event_pass > deleted_pass:
            payload["pass_number"] = event_pass - 1

        if event.type == "run_started":
            event_config = (
                dict(payload.get("run_config"))
                if isinstance(payload.get("run_config"), dict)
                else {}
            )
            event_config["samples"] = new_samples
            payload["run_config"] = event_config
        elif event.type == "run_completed" and isinstance(payload.get("summary"), dict):
            summary = dict(payload["summary"])
            if "samples" in summary:
                summary["samples"] = new_samples
            summary_metadata = (
                dict(summary.get("run_metadata"))
                if isinstance(summary.get("run_metadata"), dict)
                else None
            )
            if summary_metadata is not None:
                summary_metadata["samples"] = new_samples
                if last_completed is not None:
                    summary_metadata["last_completed_pass"] = last_completed
                else:
                    summary_metadata.pop("last_completed_pass", None)
                summary["run_metadata"] = summary_metadata
            payload["summary"] = summary
        event.payload = payload
    return deleted_events


def _rereduce_scores(
    db: Session,
    run_id: str,
    deleted_pass: int,
    selected_score_keys: set[tuple[str, str]],
) -> None:
    pass_scores_by_key: Dict[tuple[str, str], List[RunItemPassScore]] = defaultdict(
        list
    )
    for pass_score in (
        db.query(RunItemPassScore).filter(RunItemPassScore.run_id == run_id).all()
    ):
        pass_scores_by_key[(pass_score.item_id, pass_score.metric_name)].append(
            pass_score
        )

    aggregate_scores = (
        db.query(RunItemScore).filter(RunItemScore.run_id == run_id).all()
    )
    aggregates_by_key = {
        (score.item_id, score.metric_name): score for score in aggregate_scores
    }
    directions = metric_directions(db, [run_id]).get(run_id, {})
    for key, siblings in pass_scores_by_key.items():
        aggregate = aggregates_by_key.get(key)
        if aggregate is None:
            aggregate = RunItemScore(
                run_id=run_id,
                item_id=key[0],
                metric_name=key[1],
            )
            db.add(aggregate)
        # The ingest rule (services/run_means.py): a pass whose scorer or
        # task failed counts as 0, or is left out when lower is better.
        reduced, observed = reduce_pass_scores(siblings, directions.get(key[1]))
        aggregate.score_numeric = reduced
        aggregate.score_raw = reduced
        aggregate.meta = _aggregate_meta(
            observed,
            _renumber_pass_edit_meta(aggregate.meta, deleted_pass),
        )
        aggregate.label = None
        aggregate.explanation = None

    for key in selected_score_keys - set(pass_scores_by_key):
        aggregate = aggregates_by_key.get(key)
        if aggregate is not None:
            db.delete(aggregate)
    db.flush()


def _refresh_representative_items(db: Session, run_id: str) -> None:
    db.expire_all()
    final_attempts = (
        db.query(RunItemAttempt)
        .filter(
            RunItemAttempt.run_id == run_id,
            RunItemAttempt.is_last_attempt.is_(True),
        )
        .all()
    )
    attempts_by_item: Dict[str, List[RunItemAttempt]] = defaultdict(list)
    for attempt in final_attempts:
        attempts_by_item[attempt.item_id].append(attempt)
    attempt_counts = {
        (item_id, pass_number): count
        for item_id, pass_number, count in (
            db.query(
                RunItemAttempt.item_id,
                RunItemAttempt.pass_number,
                func.count(RunItemAttempt.id),
            )
            .filter(RunItemAttempt.run_id == run_id)
            .group_by(RunItemAttempt.item_id, RunItemAttempt.pass_number)
            .all()
        )
    }

    for item in db.query(RunItem).filter(RunItem.run_id == run_id).all():
        item_attempts = attempts_by_item.get(item.item_id) or []
        if not item_attempts:
            continue
        latest = max(item_attempts, key=lambda attempt: int(attempt.pass_number))
        latest_failed = str(latest.status or "").lower() == "failed"
        if latest_failed:
            successful = [
                attempt
                for attempt in item_attempts
                if str(attempt.status or "").lower() != "failed"
                and attempt.output is not None
            ]
            item.output = (
                max(successful, key=lambda attempt: int(attempt.pass_number)).output
                if successful
                else None
            )
            item.error = latest.error or "Pass failed"
        else:
            item.output = latest.output
            item.error = None
        item.latency_ms = latest.latency_ms
        item.trace_id = latest.trace_id
        item.trace_url = latest.trace_url
        item.retry_count = max(
            0,
            int(attempt_counts.get((item.item_id, latest.pass_number), 1)) - 1,
        )
        item_metadata = (
            dict(item.item_metadata) if isinstance(item.item_metadata, dict) else {}
        )
        if latest.task_started_at_ms is not None:
            item_metadata["task_started_at_ms"] = latest.task_started_at_ms
        else:
            item_metadata.pop("task_started_at_ms", None)
        if item.retry_count:
            item_metadata["retry_count"] = item.retry_count
        else:
            item_metadata.pop("retry_count", None)
        item.item_metadata = item_metadata


def delete_repeat_pass(
    db: Session,
    run: Run,
    pass_number: int,
    *,
    actor_user_id: Optional[str],
) -> Dict[str, Any]:
    """Delete one complete pass and repair all derived repeat-run state."""
    run = lock_repeat_run(db, run.id)
    samples = int(run.samples or 1)
    if samples <= 1:
        raise RepeatPassDeletionError(400, "A run must retain at least one pass")
    if pass_number < 1 or pass_number > samples:
        raise RepeatPassDeletionError(400, "pass_number out of range for this run")
    if run.status == RunWorkflowStatus.RUNNING:
        raise RepeatPassDeletionError(
            409, "Cannot delete a pass while the run is active"
        )

    _lock_run_items(db, run.id)

    selected_attempts = (
        db.query(RunItemAttempt.trace_id)
        .filter(
            RunItemAttempt.run_id == run.id,
            RunItemAttempt.pass_number == pass_number,
        )
        .all()
    )
    selected_scores = (
        db.query(RunItemPassScore.item_id, RunItemPassScore.metric_name)
        .filter(
            RunItemPassScore.run_id == run.id,
            RunItemPassScore.pass_number == pass_number,
        )
        .all()
    )
    if not selected_attempts and not selected_scores:
        raise RepeatPassDeletionError(404, "Pass has no stored data")

    selected_score_keys = {
        (item_id, metric_name) for item_id, metric_name in selected_scores
    }
    selected_trace_ids = {
        str(trace_id) for (trace_id,) in selected_attempts if trace_id
    }

    remaining_final_attempts = (
        db.query(RunItemAttempt)
        .filter(
            RunItemAttempt.run_id == run.id,
            RunItemAttempt.pass_number != pass_number,
            RunItemAttempt.is_last_attempt.is_(True),
        )
        .all()
    )
    wanted_outputs = {
        (attempt.item_id, int(attempt.pass_number))
        for attempt in remaining_final_attempts
        if attempt.output is None and str(attempt.status or "").lower() != "failed"
    }
    recovered_outputs = _recover_completed_outputs(db, run.id, wanted_outputs)
    for attempt in remaining_final_attempts:
        key = (attempt.item_id, int(attempt.pass_number))
        if attempt.output is None and key in recovered_outputs:
            attempt.output = recovered_outputs[key]

    remaining_trace_ids = {
        str(trace_id)
        for (trace_id,) in (
            db.query(RunItemAttempt.trace_id)
            .filter(
                RunItemAttempt.run_id == run.id,
                RunItemAttempt.pass_number != pass_number,
                RunItemAttempt.trace_id.isnot(None),
            )
            .all()
        )
        if trace_id
    }
    exclusive_trace_ids = selected_trace_ids - remaining_trace_ids

    # Set-based deletes: the dashboard outbox hook snapshots bulk statements in
    # one query instead of one flush per row.
    deleted_attempts = (
        db.query(RunItemAttempt)
        .filter(
            RunItemAttempt.run_id == run.id, RunItemAttempt.pass_number == pass_number
        )
        .delete(synchronize_session=False)
    )
    deleted_scores = (
        db.query(RunItemPassScore)
        .filter(
            RunItemPassScore.run_id == run.id,
            RunItemPassScore.pass_number == pass_number,
        )
        .delete(synchronize_session=False)
    )
    db.flush()

    new_samples = samples - 1
    last_completed = _last_completed_after_delete(run, samples, pass_number)
    retired_reviews = _remap_pass_reviews(db, run.id, pass_number)
    _renumber_rows(db, run.id, pass_number)
    deleted_events = _rewrite_events(
        db, run, pass_number, new_samples, last_completed
    )
    if exclusive_trace_ids:
        (
            db.query(Span)
            .filter(span_run_clause(db, run.id, run.created_at), Span.trace_id.in_(exclusive_trace_ids))
            .delete(synchronize_session=False)
        )
        (
            db.query(RunTraceAggregate)
            .filter(
                RunTraceAggregate.run_id == run.id,
                RunTraceAggregate.trace_id.in_(exclusive_trace_ids),
            )
            .delete(synchronize_session=False)
        )
    db.query(RunMetricAnalysis).filter(RunMetricAnalysis.run_id == run.id).delete(
        synchronize_session=False
    )

    # Bulk updates also affect objects a caller may already have loaded.
    # Rereduction must use the new pass numbers, and review serialization must
    # see the tombstones before it can act on a shifted pass.
    db.flush()
    db.expire_all()
    _rereduce_scores(db, run.id, pass_number, selected_score_keys)
    _refresh_representative_items(db, run.id)

    run.samples = new_samples
    run_config = dict(run.run_config) if isinstance(run.run_config, dict) else {}
    run_config["samples"] = new_samples
    try:
        if int(run_config.get("report_k") or 0) > new_samples:
            run_config["report_k"] = new_samples
    except (TypeError, ValueError):
        pass
    run.run_config = run_config
    run_metadata = dict(run.run_metadata) if isinstance(run.run_metadata, dict) else {}
    run_metadata["samples"] = new_samples
    # Pass numbers have shifted: the completed passes are last_completed's.
    run_metadata.pop("completed_passes", None)
    if last_completed is not None:
        run_metadata["last_completed_pass"] = last_completed
    else:
        run_metadata.pop("last_completed_pass", None)
    run_metadata["has_repeat_pass_context"] = True
    run_metadata["pass_revision"] = pass_revision(run) + 1
    run.run_metadata = run_metadata
    run.updated_at = utc_now_naive()

    _refresh_trace_metadata(db, run)
    db.add(
        AuditLog(
            actor_user_id=actor_user_id,
            action="run.pass_deleted",
            entity_type="run",
            entity_id=run.id,
            before={"samples": samples, "pass_number": pass_number},
            after={
                "samples": new_samples,
                "deleted_attempts": deleted_attempts,
                "deleted_scores": deleted_scores,
                "deleted_events": deleted_events,
                "retired_reviews": retired_reviews,
                "pass_number_map": {
                    str(number): (
                        None
                        if number == pass_number
                        else number - 1 if number > pass_number else number
                    )
                    for number in range(1, samples + 1)
                },
            },
        )
    )
    logger.info(
        "pass %d of run %s deleted by user %s (%d attempts, %d scores, %d events, %d reviews retired)",
        pass_number,
        run.id,
        actor_user_id or "-",
        deleted_attempts,
        deleted_scores,
        deleted_events,
        retired_reviews,
    )
    return {
        "ok": True,
        "run_id": run.id,
        "deleted_pass": pass_number,
        "samples": new_samples,
        "deleted_attempts": deleted_attempts,
        "deleted_scores": deleted_scores,
    }
