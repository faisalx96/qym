from __future__ import annotations

import csv
import io
import json
import math
import sys
from collections import defaultdict

csv.field_size_limit(sys.maxsize)
from datetime import timedelta
from typing import Any, Dict, List, Optional
from qym_platform.log import get_logger


def _sanitize_for_json(obj: Any) -> Any:
    """Replace NaN/Infinity with None so PostgreSQL JSON accepts the data."""
    if isinstance(obj, float) and (math.isnan(obj) or math.isinf(obj)):
        return None
    if isinstance(obj, dict):
        return {k: _sanitize_for_json(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_sanitize_for_json(v) for v in obj]
    return obj


logger = get_logger(__name__)

from fastapi import APIRouter, Depends, File, Form, Header, HTTPException, Request, UploadFile

from qym_platform.uploads import read_upload
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import func, insert, inspect, or_, select
from sqlalchemy.exc import DataError, DBAPIError, IntegrityError, StatementError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from qym_platform.auth import (
    Principal,
    require_api_key_principal,
    require_api_key_scope,
)
from qym_platform.datetime_utils import to_storage_utc, utc_now_naive
from qym_platform.db.models import (
    Project,
    Run,
    RunCreateKey,
    Dataset,
    DatasetAlias,
    DatasetItem,
    DatasetVersion,
    RunDataset,
    RunEvent,
    RunItem,
    RunItemScore,
    RunMetricSpec,
    RunOrigin,
    RunTraceAggregate,
    RunWorkflowStatus,
    Span,
)
from qym_platform.db.models import RunItemAttempt, RunItemPassScore
from qym_platform.deps import get_db
from qym_platform.events import (
    ItemAttemptStartedPayload,
    ItemAttemptFinishedPayload,
    ItemCompletedPayload,
    ItemFailedPayload,
    ItemStartedPayload,
    MetadataUpdatePayload,
    MetricScoredPayload,
    PassCompletedPayload,
    RunCompletedPayload,
    RunHeartbeatPayload,
    RunEventV1,
    RunStartedPayload,
    SpanCompletedPayload,
)
from qym_platform.item_identity import (
    build_identity_fingerprint,
    looks_like_positional_item_id,
)
from qym_platform.services.metric_semantics import declared_direction
from qym_platform.services.score_edits import SCORE_EDIT_META_KEYS
from qym_platform.services.repeat_passes import (
    completed_pass_numbers,
    leading_completed_passes,
)
from qym_platform.services.run_means import (
    errors_left_out,
    is_task_error_pass,
    reduce_pass_scores,
    scored_pass_meta,
    task_error_pass_meta,
)
from qym_platform.services.ingest_completeness import (
    INGEST_INCOMPLETE_KEY,
    INGEST_REJECTED_KEY,
    completed_by_client,
    ingest_incomplete_flag,
    record_rejected_events,
    record_reported_rejections,
)
from qym_platform.services.run_lifecycle import (
    RUN_STATUS_REASON_ADMIN_FORCE_STOP,
    is_run_force_stopped,
    is_run_in_review,
    mark_run_running,
    mark_run_terminal,
    touch_run_event,
)
from qym_platform.settings import PlatformSettings
from qym_platform.services.dashboard_outbox import (
    enqueue_inserted_events,
    enqueue_snapshots,
    snapshot,
)
from qym_platform.services.eval_run_linking import (
    link_official_run,
    merge_run_metadata,
    strip_launch_token,
)
from qym_platform.services.run_versioning import normalize_versioning_details
from qym_platform.services.run_datasets import (
    RunDatasetEntry,
    position_of,
    resolve_entry_ids,
    store_run_datasets,
    validate_entries,
)
from qym_platform.services.eval_run_scores import (
    SCORABLE_RUN_STATUSES,
    sync_run_scores,
)
from qym_platform.services.event_storage import (
    ingest_settings,
    oversized_span_attributes,
    span_columns_from_attributes,
    structural_event_payload,
)
from qym_platform.services.span_semconv import (
    add_openinference_keys,
    kind_was_derived,
    span_output_value,
)

router = APIRouter(prefix="/v1", tags=["ingestion"])

_TRACE_LATENCY_FIELDS = {
    "llm": ("llm_duration_ms_total", "llm_duration_ms_count", "avg_llm_ms"),
    "tool": ("tool_duration_ms_total", "tool_duration_ms_count", "avg_tool_ms"),
    "retriever": (
        "retriever_duration_ms_total",
        "retriever_duration_ms_count",
        "avg_retriever_ms",
    ),
    "evaluator": (
        "evaluator_duration_ms_total",
        "evaluator_duration_ms_count",
        "avg_evaluator_ms",
    ),
    "top_level_chain": (
        "top_level_chain_duration_ms_total",
        "top_level_chain_duration_ms_count",
        "avg_top_level_chain_ms",
    ),
}


def _extract_reasoning_signal(attrs: Dict[str, Any]) -> Dict[str, Any]:
    """Return reasoning presence/tokens for a serialized LLM span."""
    has_reasoning_text = False
    reasoning_tokens = 0

    for key, value in (attrs or {}).items():
        if not value:
            continue
        if key.endswith(".reasoning"):
            has_reasoning_text = True
            break

    token_candidates = [
        attrs.get("llm.token_count.completion_details.reasoning"),
        attrs.get("gen_ai.usage.completion_tokens_details.reasoning_tokens"),
        attrs.get("gen_ai.usage.output_tokens_details.reasoning"),
        attrs.get("gen_ai.usage.reasoning_tokens"),
    ]
    for raw_value in token_candidates:
        if raw_value in (None, "", 0, "0"):
            continue
        try:
            reasoning_tokens = max(reasoning_tokens, int(float(raw_value)))
        except (ValueError, TypeError):
            continue

    output_value = span_output_value(attrs)
    if isinstance(output_value, str) and output_value:
        try:
            parsed = json.loads(output_value)
        except (TypeError, ValueError, json.JSONDecodeError):
            parsed = None
        if isinstance(parsed, dict):
            usage = parsed.get("usage")
            if isinstance(usage, dict):
                completion_details = usage.get("completion_tokens_details")
                if isinstance(completion_details, dict):
                    raw_reasoning_tokens = completion_details.get("reasoning_tokens")
                    if raw_reasoning_tokens not in (None, "", 0, "0"):
                        try:
                            reasoning_tokens = max(
                                reasoning_tokens, int(float(raw_reasoning_tokens))
                            )
                        except (ValueError, TypeError):
                            pass
            choices = parsed.get("choices")
            if isinstance(choices, list):
                for choice in choices:
                    if not isinstance(choice, dict):
                        continue
                    message = choice.get("message")
                    if isinstance(message, dict) and message.get("reasoning"):
                        has_reasoning_text = True
                        break

    has_reasoning_tokens = reasoning_tokens > 0
    return {
        "has_reasoning": has_reasoning_text or has_reasoning_tokens,
        "has_reasoning_tokens": has_reasoning_tokens,
        "reasoning_tokens": reasoning_tokens,
    }


def _empty_trace_bucket() -> Dict[str, Any]:
    bucket = {
        "span_count": 0,
        "tokens": 0,
        "cost": 0.0,
        "llm_calls": 0,
        "tool_calls": 0,
        "tool_errors": 0,
        "malformed_tool_calls": 0,
        "noisy_reasoning": 0,
        "provider_errors": 0,
        "has_reasoning": False,
        "has_reasoning_tokens": False,
        "reasoning_tokens": 0,
        "outer_scope_parent_span_ms": {},
        "outer_scope_parent_span_counts": {},
    }
    for total_key, count_key, _avg_key in _TRACE_LATENCY_FIELDS.values():
        bucket[total_key] = 0.0
        bucket[count_key] = 0
    return bucket


def _span_oi_kind(attrs: Dict[str, Any]) -> str:
    raw = str(
        (attrs or {}).get("openinference.span.kind", "")
        or (attrs or {}).get("ai.openinference.span.kind", "")
    ).upper()
    if raw == "RETRIEVE":
        return "RETRIEVER"
    return raw


def _span_usage_scope(attrs: Dict[str, Any]) -> str:
    return str((attrs or {}).get("qym.usage_scope", "") or "").lower()


def _trace_latency_average(bucket: Dict[str, Any], bucket_name: str) -> Optional[float]:
    total_key, count_key, _avg_key = _TRACE_LATENCY_FIELDS[bucket_name]
    total = float(bucket.get(total_key) or 0.0)
    count = int(bucket.get(count_key) or 0)
    if count <= 0:
        return None
    return total / count


def _trace_latency_average_from_buckets(
    item_buckets: list[dict[str, Any]], bucket_name: str
) -> Optional[float]:
    total_key, count_key, _avg_key = _TRACE_LATENCY_FIELDS[bucket_name]
    total = sum(float(bucket.get(total_key) or 0.0) for bucket in item_buckets)
    count = sum(int(bucket.get(count_key) or 0) for bucket in item_buckets)
    if count <= 0:
        return None
    return total / count


def _named_latency_averages_from_buckets(
    item_buckets: list[dict[str, Any]],
) -> list[dict[str, Any]]:
    totals: dict[str, float] = defaultdict(float)
    counts: dict[str, int] = defaultdict(int)
    first_seen_order: dict[str, int] = {}

    for bucket in item_buckets:
        bucket_totals = bucket.get("outer_scope_parent_span_ms") or {}
        bucket_counts = bucket.get("outer_scope_parent_span_counts") or {}
        if not isinstance(bucket_totals, dict) or not isinstance(bucket_counts, dict):
            continue
        for name, total in bucket_totals.items():
            count = int(bucket_counts.get(name) or 0)
            if count <= 0:
                continue
            try:
                duration = float(total)
            except (TypeError, ValueError):
                continue
            if not math.isfinite(duration) or duration < 0:
                continue
            if name not in first_seen_order:
                first_seen_order[name] = len(first_seen_order)
            totals[name] += duration
            counts[name] += count

    averages: list[dict[str, Any]] = []
    for name, total in totals.items():
        count = counts.get(name, 0)
        if count <= 0:
            continue
        averages.append({"name": name, "avg_ms": total / count, "count": count})
    averages.sort(key=lambda item: first_seen_order.get(str(item.get("name")), 0))
    return averages


def _accumulate_trace_latency(
    bucket: Dict[str, Any], bucket_name: str, duration_ms: Any
) -> None:
    try:
        duration = float(duration_ms)
    except (TypeError, ValueError):
        return
    if not math.isfinite(duration) or duration < 0:
        return
    total_key, count_key, _avg_key = _TRACE_LATENCY_FIELDS[bucket_name]
    bucket[total_key] += duration
    bucket[count_key] += 1


def _accumulate_named_outer_scope_parent_latency(
    bucket: Dict[str, Any], name: str, duration_ms: Any
) -> None:
    name = str(name or "").strip()
    if not name:
        return
    try:
        duration = float(duration_ms)
    except (TypeError, ValueError):
        return
    if not math.isfinite(duration) or duration < 0:
        return
    totals = bucket.setdefault("outer_scope_parent_span_ms", {})
    counts = bucket.setdefault("outer_scope_parent_span_counts", {})
    if not isinstance(totals, dict) or not isinstance(counts, dict):
        return
    totals[name] = float(totals.get(name) or 0.0) + duration
    counts[name] = int(counts.get(name) or 0) + 1


def _public_trace_bucket(bucket: Dict[str, Any]) -> Dict[str, Any]:
    public = {
        "tokens": int(bucket.get("tokens") or 0),
        "cost": float(bucket.get("cost") or 0.0),
        "llm_calls": int(bucket.get("llm_calls") or 0),
        "tool_calls": int(bucket.get("tool_calls") or 0),
        "tool_errors": int(bucket.get("tool_errors") or 0),
        "malformed_tool_calls": int(bucket.get("malformed_tool_calls") or 0),
        "noisy_reasoning": int(bucket.get("noisy_reasoning") or 0),
        "provider_errors": int(bucket.get("provider_errors") or 0),
        "has_reasoning": bool(bucket.get("has_reasoning")),
        "has_reasoning_tokens": bool(bucket.get("has_reasoning_tokens")),
        "reasoning_tokens": int(bucket.get("reasoning_tokens") or 0),
    }
    for bucket_name, (_total_key, _count_key, avg_key) in _TRACE_LATENCY_FIELDS.items():
        public[avg_key] = _trace_latency_average(bucket, bucket_name)
    public["outer_scope_parent_spans"] = _named_latency_averages_from_buckets([bucket])
    return public


def _tool_call_attempts(bucket: Dict[str, Any]) -> int:
    """Return attempted tool calls, including malformed assistant responses."""
    return int(bucket.get("tool_calls") or 0) + int(
        bucket.get("malformed_tool_calls") or 0
    )


def _apply_response_classification(
    bucket: Dict[str, Any], attrs: Dict[str, Any]
) -> None:
    classification = attrs.get("qym.response.classification")
    if classification == "malformed_tool_call":
        bucket["malformed_tool_calls"] += 1
        bucket["tool_errors"] += 1
    elif classification == "noisy_reasoning":
        bucket["noisy_reasoning"] += 1
    elif classification == "provider_error":
        bucket["provider_errors"] += 1


def _trace_bucket_from_aggregate(agg: RunTraceAggregate) -> Dict[str, Any]:
    raw = getattr(agg, "raw_bucket", None)
    if isinstance(raw, dict) and raw:
        # Full fidelity: the stored bucket keeps latency totals/counts and
        # named outer-scope buckets that the scalar columns cannot express.
        bucket = _empty_trace_bucket()
        bucket.update(raw)
        return bucket
    bucket = {
        "span_count": int(agg.span_count or 0),
        "tokens": int(agg.tokens or 0),
        "cost": float(agg.cost or 0.0),
        "llm_calls": int(agg.llm_calls or 0),
        "tool_calls": int(agg.tool_calls or 0),
        "tool_errors": int(agg.tool_errors or 0),
        "malformed_tool_calls": int(getattr(agg, "malformed_tool_calls", 0) or 0),
        "noisy_reasoning": int(getattr(agg, "noisy_reasoning", 0) or 0),
        "provider_errors": int(getattr(agg, "provider_errors", 0) or 0),
        "has_reasoning": bool(agg.has_reasoning),
        "has_reasoning_tokens": bool(agg.has_reasoning_tokens),
        "reasoning_tokens": int(agg.reasoning_tokens or 0),
    }
    for total_key, count_key, _avg_key in _TRACE_LATENCY_FIELDS.values():
        bucket[total_key] = 0.0
        bucket[count_key] = 0
    return bucket


def _apply_span_to_bucket(
    bucket: Dict[str, Any],
    *,
    attributes: Dict[str, Any],
    status: Optional[str],
    duration_ms: Any = None,
    parent_oi_kind: Optional[str] = None,
    exclude_usage: bool = False,
) -> None:
    bucket["span_count"] += 1
    attrs = attributes or {}
    if exclude_usage or _span_usage_scope(attrs) == "metric":
        return

    oi_kind = _span_oi_kind(attrs)
    if oi_kind == "LLM":
        bucket["llm_calls"] += 1
        _accumulate_trace_latency(bucket, "llm", duration_ms)
        tokens = attrs.get("llm.token_count.total") or attrs.get(
            "gen_ai.usage.total_tokens"
        )
        if tokens is not None:
            try:
                bucket["tokens"] += int(float(tokens))
            except (ValueError, TypeError):
                pass
        cost = attrs.get("llm.cost.total")
        if cost is not None:
            try:
                bucket["cost"] += float(cost)
            except (ValueError, TypeError):
                pass
        reasoning_signal = _extract_reasoning_signal(attrs)
        bucket["has_reasoning"] = bucket["has_reasoning"] or bool(
            reasoning_signal["has_reasoning"]
        )
        bucket["has_reasoning_tokens"] = bucket["has_reasoning_tokens"] or bool(
            reasoning_signal["has_reasoning_tokens"]
        )
        bucket["reasoning_tokens"] += int(reasoning_signal["reasoning_tokens"] or 0)
    elif oi_kind == "TOOL":
        bucket["tool_calls"] += 1
        _accumulate_trace_latency(bucket, "tool", duration_ms)
        if (status or "").upper() == "ERROR":
            bucket["tool_errors"] += 1
    elif oi_kind == "RETRIEVER":
        _accumulate_trace_latency(bucket, "retriever", duration_ms)
    elif oi_kind == "EVALUATOR":
        _accumulate_trace_latency(bucket, "evaluator", duration_ms)
    elif (
        oi_kind == "CHAIN"
        and parent_oi_kind != "CHAIN"
        and not kind_was_derived(attrs)
    ):
        # A chain derived from another convention sits inside qym's item span,
        # so it is a step, not the trace: the trace latency stays the root's.
        _accumulate_trace_latency(bucket, "top_level_chain", duration_ms)

    if oi_kind != "TOOL":
        _apply_response_classification(bucket, attrs)


def _build_trace_buckets_from_spans(spans: list[Span]) -> Dict[str, Dict[str, Any]]:
    spans_by_trace: Dict[str, list[Span]] = defaultdict(list)
    for span in spans:
        spans_by_trace[span.trace_id].append(span)

    trace_buckets: Dict[str, Dict[str, Any]] = {}
    for trace_id, trace_spans in spans_by_trace.items():
        bucket = _empty_trace_bucket()
        spans_by_id = {span.span_id: span for span in trace_spans}
        metric_root_ids = {
            span.span_id
            for span in trace_spans
            if span.name == "eval_metrics"
            or _span_usage_scope(span.attributes or {}) == "metric"
        }
        metric_descendant_ids: set[str] = set()

        def _is_metric_descendant(span: Span) -> bool:
            parent_id = span.parent_span_id
            seen: set[str] = set()
            while parent_id:
                if parent_id in metric_root_ids:
                    return True
                if parent_id in seen:
                    return False
                seen.add(parent_id)
                parent = spans_by_id.get(parent_id)
                if parent is None:
                    return False
                parent_id = parent.parent_span_id
            return False

        for span in trace_spans:
            if _span_usage_scope(
                span.attributes or {}
            ) == "metric" or _is_metric_descendant(span):
                metric_descendant_ids.add(span.span_id)

        roots = [
            span
            for span in trace_spans
            if not span.parent_span_id or span.parent_span_id not in spans_by_id
        ]
        non_metric_roots = [
            span for span in roots if span.span_id not in metric_descendant_ids
        ]
        if len(non_metric_roots) == 1:
            root = non_metric_roots[0]
            outer_scope_parent_spans = [
                span
                for span in trace_spans
                if span.parent_span_id == root.span_id
                and span.span_id not in metric_descendant_ids
                and span.span_id not in metric_root_ids
            ]
        else:
            outer_scope_parent_spans = [
                span for span in non_metric_roots if span.span_id not in metric_root_ids
            ]
        for span in outer_scope_parent_spans:
            oi_kind = _span_oi_kind(span.attributes or {})
            if oi_kind in {"LLM", "TOOL", "RETRIEVER"}:
                continue
            _accumulate_named_outer_scope_parent_latency(
                bucket, span.name, span.duration_ms
            )

        for span in trace_spans:
            parent = spans_by_id.get(span.parent_span_id or "")
            parent_oi_kind = _span_oi_kind(parent.attributes or {}) if parent else None
            _apply_span_to_bucket(
                bucket,
                attributes=span.attributes or {},
                status=span.status,
                duration_ms=span.duration_ms,
                parent_oi_kind=parent_oi_kind,
                exclude_usage=span.span_id in metric_descendant_ids,
            )
        trace_buckets[trace_id] = bucket
    return trace_buckets


def _build_run_trace_stats(item_buckets: list[dict[str, Any]]) -> Dict[str, Any]:
    if not item_buckets:
        return {"has_spans": False}

    n = len(item_buckets)
    total_tool_errors = sum(int(b.get("tool_errors") or 0) for b in item_buckets)
    total_tool_attempts = sum(_tool_call_attempts(b) for b in item_buckets)
    tool_success_rate = (
        (1 - total_tool_errors / total_tool_attempts)
        if total_tool_attempts > 0
        else None
    )
    trace_stats = {
        "avg_tokens": sum(int(b.get("tokens") or 0) for b in item_buckets) / n,
        "avg_llm_calls": sum(int(b.get("llm_calls") or 0) for b in item_buckets) / n,
        "avg_tool_calls": sum(int(b.get("tool_calls") or 0) for b in item_buckets) / n,
        "tool_success_rate": tool_success_rate,
        "total_malformed_tool_calls": sum(
            int(b.get("malformed_tool_calls") or 0) for b in item_buckets
        ),
        "total_noisy_reasoning": sum(
            int(b.get("noisy_reasoning") or 0) for b in item_buckets
        ),
        "total_provider_errors": sum(
            int(b.get("provider_errors") or 0) for b in item_buckets
        ),
        "has_reasoning": any(bool(b.get("has_reasoning")) for b in item_buckets),
        "has_reasoning_tokens": any(
            bool(b.get("has_reasoning_tokens")) for b in item_buckets
        ),
        "avg_reasoning_tokens": sum(
            int(b.get("reasoning_tokens") or 0) for b in item_buckets
        )
        / n,
        "has_spans": True,
    }
    for bucket_name, (_total_key, _count_key, avg_key) in _TRACE_LATENCY_FIELDS.items():
        trace_stats[avg_key] = _trace_latency_average_from_buckets(
            item_buckets, bucket_name
        )
    trace_stats["outer_scope_parent_spans"] = _named_latency_averages_from_buckets(
        item_buckets
    )
    return trace_stats


def _refresh_live_trace_stats(
    db: Session,
    run: Run,
    touched_trace_ids: Optional[set[str]] = None,
    touched_item_ids: Optional[set[str]] = None,
    defer_on_backoff: bool = False,
) -> bool:
    """Refresh only affected contributions; backfill existing runs once.

    Returns ``False`` when a recent failure's back-off deferred the refresh
    (the touched sets are remembered for the next attempt).
    """
    from qym_platform.services.trace_statistics import refresh_trace_statistics

    return refresh_trace_statistics(
        db,
        run,
        touched_trace_ids=touched_trace_ids,
        touched_item_ids=touched_item_ids,
        defer_on_backoff=defer_on_backoff,
    )


def _store_trace_stats(db: Session, run: Run) -> None:
    """Rebuild trace statistics and their ledger from every span of the run.

    Column-projected and streamed, but it reads the whole run: maintenance and
    tests only. Ingest refreshes incrementally, including at run_completed.
    """
    _refresh_live_trace_stats(db, run)


class CreateRunRequest(BaseModel):
    external_run_id: Optional[str] = None
    task: str
    dataset: str
    model: Optional[str] = None
    metrics: list[str] = Field(default_factory=list)
    metric_specs: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    dataset_id: Optional[str] = None
    dataset_version_id: Optional[str] = None
    dataset_alias: Optional[str] = None
    # Union runs: one entry per dataset version when two or more were evaluated.
    datasets: Optional[List[RunDatasetEntry]] = None
    run_metadata: Dict[str, Any] = Field(default_factory=dict)
    run_config: Dict[str, Any] = Field(default_factory=dict)
    # Free-form versioning keys (services/run_versioning.normalize_versioning_details).
    # ``Any`` so a malformed value gets our 422 message, not a validation echo.
    versioning_details: Any = None


_PAYLOAD_TYPE = {
    "run_started": RunStartedPayload,
    "item_started": ItemStartedPayload,
    "item_attempt_started": ItemAttemptStartedPayload,
    "item_attempt_finished": ItemAttemptFinishedPayload,
    "metric_scored": MetricScoredPayload,
    "item_completed": ItemCompletedPayload,
    "item_failed": ItemFailedPayload,
    "pass_completed": PassCompletedPayload,
    "run_completed": RunCompletedPayload,
    "run_heartbeat": RunHeartbeatPayload,
    "metadata_update": MetadataUpdatePayload,
    "span_completed": SpanCompletedPayload,
}

# Batches made only of these cannot change a run's scores (eval_run_scores).
_SCORE_NEUTRAL_EVENTS = frozenset({"run_heartbeat", "span_completed"})
# A heartbeat-only batch is tiny; anything bigger takes the regular path.
_HEARTBEAT_FAST_PATH_MAX_BYTES = 64 * 1024

# Per-event rejections are reported in full by count; the response lists only
# the first few so a batch of garbage cannot produce a huge reply.
MAX_REJECTION_DETAILS = 100
_MAX_REJECTION_ERROR_CHARS = 300
# Isolating a value the database refuses re-applies the batch in halves, up
# to 2N-1 transactions for N events, each taking the run lock. SDKs send at
# most 200 events per batch; bigger batches (only very old SDKs drained their
# whole queue into one) are refused instead of split, which bounds the cost.
MAX_ISOLATED_BATCH_EVENTS = 400
# run_events.sequence and the item/attempt counters are 32-bit INTEGER columns
# on Postgres. Larger values would fail the whole batch at INSERT time.
_MAX_DB_INT = 2_147_483_647
_INT_PAYLOAD_FIELDS = (
    "index",
    "pass_number",
    "attempt_number",
    "retry_count",
    "samples",
)


class _EventRejected(ValueError):
    """One event is invalid; the rest of its batch still applies."""


def _rejection_reason(exc: BaseException) -> str:
    """Describe a per-event failure without echoing the submitted values."""
    if isinstance(exc, ValidationError):
        parts = []
        for error in exc.errors()[:5]:
            loc = ".".join(str(part) for part in error.get("loc") or ())
            parts.append(f"{loc}: {error.get('msg')}" if loc else str(error.get("msg")))
        reason = "; ".join(parts) or "invalid event"
    elif isinstance(exc, json.JSONDecodeError):
        reason = f"invalid JSON: {exc.msg}"
    elif isinstance(exc, HTTPException):
        reason = str(exc.detail)
    else:
        reason = str(exc) or type(exc).__name__
    return reason[:_MAX_REJECTION_ERROR_CHARS]


def _rejection_row(
    line_no: int, source: Any, reason: str, raw: Any = None
) -> Dict[str, Any]:
    """One ``rejected_events`` entry, from a parsed event or its raw JSON."""
    if isinstance(source, RunEventV1):
        event_id = str(source.event_id)
        sequence, kind = source.sequence, source.type
    else:
        raw = source
        fields = source if isinstance(source, dict) else {}
        event_id, sequence, kind = (
            fields.get("event_id"),
            fields.get("sequence"),
            fields.get("type"),
        )
        event_id = event_id[:64] if isinstance(event_id, str) else None
        sequence = sequence if type(sequence) is int else None
        kind = kind[:64] if isinstance(kind, str) else None
    payload = raw.get("payload") if isinstance(raw, dict) else None
    item_id = payload.get("item_id") if isinstance(payload, dict) else None
    return {
        "line": line_no,
        "event_id": event_id,
        "sequence": sequence,
        "type": kind,
        # Names the refused event on the run page (incomplete-ingest flag).
        "item_id": item_id[:200] if isinstance(item_id, str) and item_id else None,
        "error": reason,
    }


def _is_event_store_error(exc: BaseException) -> bool:
    """True when the database refused a value carried by the batch itself.

    Text longer than its column, a NUL character or an out-of-range number
    fails the same way on every retry. Lost connections, deadlocks and
    timeouts (OperationalError) can succeed on retry and stay a 5xx.
    """
    if isinstance(exc, (DataError, IntegrityError)):
        return True
    # psycopg2 refuses some values (NUL in a string) before sending them.
    return (
        isinstance(exc, StatementError)
        and not isinstance(exc, DBAPIError)
        and isinstance(exc.orig, (ValueError, TypeError))
    )


def _store_error_reason(exc: BaseException) -> str:
    detail = str(getattr(exc, "orig", None) or exc).strip().splitlines()
    reason = detail[0] if detail else type(exc).__name__
    return f"the database refused a value in this event: {reason}"[
        :_MAX_REJECTION_ERROR_CHARS
    ]


def _ingest_response(result: Dict[str, Any]) -> JSONResponse:
    body: Dict[str, Any] = {
        "ok": True,
        "applied": result["applied"],
        "skipped": result["skipped"],
        "rejected": result["rejected"],
        "rejected_events": result["rejected_events"][:MAX_REJECTION_DETAILS],
    }
    if body["rejected"] and not body["applied"] and not body["skipped"]:
        # Nothing in the request was usable: a client error, never a 5xx
        # (clients retry 5xx). Old SDKs isolate a 4xx batch per event.
        body["ok"] = False
        body["detail"] = f"All {body['rejected']} events were rejected"
        return JSONResponse(body, status_code=422)
    return JSONResponse(body)


def _check_int_ranges(evt: RunEventV1, payload: Any) -> None:
    if evt.sequence > _MAX_DB_INT:
        raise _EventRejected(f"sequence {evt.sequence} is out of range")
    for name in _INT_PAYLOAD_FIELDS:
        value = getattr(payload, name, None)
        if isinstance(value, int) and abs(value) > _MAX_DB_INT:
            raise _EventRejected(f"payload.{name} {value} is out of range")


def _int_or_none(value: Any) -> Optional[int]:
    try:
        parsed = int(value)
    except (TypeError, ValueError):
        return None
    return parsed


def _refresh_ingest_flag(
    db: Session, run: Run, expected: Optional[int] = None
) -> None:
    """Set or clear ``ingest_incomplete``: items that never arrived, refused events.

    Callers flush first, outside any exception handler: a value the database
    refuses must fail the batch so it can be isolated, not be swallowed here.
    """
    current = dict(run.run_metadata) if isinstance(run.run_metadata, dict) else {}
    previous = current.get(INGEST_INCOMPLETE_KEY)
    if expected is None and isinstance(previous, dict):
        expected = _int_or_none(previous.get("expected_items"))
    if expected is None:
        expected = _int_or_none(current.get("total_items"))
    received = int(
        db.query(func.count(RunItem.item_id))
        .filter(RunItem.run_id == run.id)
        .scalar()
        or 0
    )
    flag = ingest_incomplete_flag(current, expected=expected, received=received)
    if flag == previous:
        return
    if flag is None:
        current.pop(INGEST_INCOMPLETE_KEY, None)
    else:
        current[INGEST_INCOMPLETE_KEY] = flag
        logger.warning(
            "Run %s is flagged as incomplete: %d/%s items, %d refused event(s)",
            run.id,
            received,
            expected if expected is not None else "?",
            int(flag.get("rejected_events") or 0),
        )
    run.run_metadata = _sanitize_for_json(current)


def _record_refused_events(
    run_id: str, rows: list, bind, lines: Dict[int, str]
) -> None:
    """Tally events the database refused; the transaction that tried them rolled back."""
    if not rows:
        return
    try:
        with Session(bind=bind, autoflush=False) as db:
            run = (
                db.query(Run)
                .filter(Run.id == run_id)
                .with_for_update()
                .populate_existing()
                .first()
            )
            if (
                run is None
                or run.deleted_at is not None
                or is_run_force_stopped(run)
                or not record_rejected_events(run, rows, lines)
            ):
                return
            if completed_by_client(run):
                _refresh_ingest_flag(db, run)
            db.commit()
    except Exception:
        logger.warning(
            "Failed to record refused events for run %s", run_id, exc_info=True
        )


def _build_item_meta(ts_ms, retry_count=0):
    md = {}
    if ts_ms:
        md["task_started_at_ms"] = ts_ms
    if retry_count > 0:
        md["retry_count"] = retry_count
    return md


def _samples_from_config(run_config: Optional[Dict[str, Any]]) -> int:
    """Repeat runs: read samples=k from the run config (1 = classic run)."""
    try:
        return max(1, int((run_config or {}).get("samples") or 1))
    except (TypeError, ValueError):
        return 1


def _normalized_metric_spec(raw: Dict[str, Any]) -> Dict[str, Any]:
    score_type = str(raw.get("score_type") or "legacy")
    # A missing direction is stored as NULL: the metric declared none and is
    # shown neutrally. SDKs before 2026-09 always sent a default "maximize".
    direction = str(raw["direction"]) if raw.get("direction") is not None else None
    sample_reducer = str(raw.get("sample_reducer") or "mean")
    run_reducer = str(raw.get("run_reducer") or "mean")
    if score_type not in {"boolean", "percentage", "count", "number", "legacy"}:
        raise HTTPException(
            status_code=422, detail=f"Invalid metric score_type: {score_type}"
        )
    if direction not in {None, "maximize", "minimize"}:
        raise HTTPException(
            status_code=422, detail=f"Invalid metric direction: {direction}"
        )
    if sample_reducer not in {"mean", "sum", "min", "max"} or run_reducer not in {
        "mean",
        "sum",
        "min",
        "max",
    }:
        raise HTTPException(status_code=422, detail="Invalid metric reducer")
    if sample_reducer != "mean" or run_reducer != "mean":
        raise HTTPException(
            status_code=422,
            detail="Only the mean metric reducer is currently supported",
        )
    threshold = raw.get("pass_threshold")
    precision = raw.get("precision")
    return {
        "schema_version": int(raw.get("schema_version") or 1),
        "score_type": score_type,
        "direction": direction,
        "pass_threshold": float(threshold) if threshold is not None else None,
        "sample_reducer": sample_reducer,
        "run_reducer": run_reducer,
        "unit": str(raw["unit"])[:80] if raw.get("unit") is not None else None,
        "precision": int(precision) if precision is not None else None,
        "is_primary": raw.get("primary") is True,
    }


def _metric_spec_unchanged(stored: RunMetricSpec, normalized: Dict[str, Any]) -> bool:
    """Whether a re-sent spec matches the stored one.

    Rows stored before direction and primary became optional hold the old
    defaults (schema 1, "maximize", no primary flag); a newer SDK resuming
    such a run sends schema 2 and ``None`` / ``False`` for them, which is the
    same declaration.
    """
    for key, value in normalized.items():
        current = getattr(stored, key)
        if key == "schema_version" and current == 1 and value == 2:
            continue
        if key == "direction" and value is None and current == "maximize":
            continue
        if key == "is_primary" and current is None:
            continue
        if current != value:
            return False
    return True


def _store_metric_specs(
    db: Session, run: Run, metric_specs: Dict[str, Dict[str, Any]]
) -> None:
    """Create a run's immutable metric schema, rejecting later conflicts."""
    if not metric_specs:
        return
    existing = {
        row.metric_name: row
        for row in db.query(RunMetricSpec).filter(RunMetricSpec.run_id == run.id).all()
    }
    positions = {name: index for index, name in enumerate(run.metrics or [])}
    for name, raw in metric_specs.items():
        if name not in positions:
            raise HTTPException(
                status_code=422,
                detail=f"Metric spec provided for unknown metric: {name}",
            )
        normalized = _normalized_metric_spec(raw)
        current = existing.get(name)
        if current:
            if not _metric_spec_unchanged(current, normalized):
                raise HTTPException(
                    status_code=409, detail=f"Metric spec changed during run: {name}"
                )
            continue
        db.add(
            RunMetricSpec(
                run_id=run.id,
                metric_name=name,
                position=positions[name],
                **normalized,
            )
        )


# Event types whose stored payload may carry client run metadata.
_METADATA_EVENT_TYPES = frozenset({"run_started", "run_completed", "metadata_update"})


def _event_log_payload(event_type: str, payload: Any) -> Any:
    """The event-log copy of a payload, never holding a launch token."""
    if event_type in _METADATA_EVENT_TYPES:
        return strip_launch_token(payload)
    return payload


def require_ingest_open() -> None:
    """During a maintenance window SDK clients buffer and retry; tell them to."""
    if ingest_settings().maintenance_mode:
        raise HTTPException(
            status_code=503,
            detail="Platform is in maintenance mode; retry later",
            headers={"Retry-After": "60"},
        )


@router.post("/runs")
def create_run(
    req: CreateRunRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_api_key_principal),
    _open: None = Depends(require_ingest_open),
    idempotency_key: Optional[str] = Header(None, alias="Idempotency-Key"),
) -> Dict[str, Any]:
    require_api_key_scope(principal, "runs:write")
    if not principal.project_id:
        raise HTTPException(status_code=403, detail="API key is not bound to a project")
    key = (idempotency_key or "").strip() or None
    if key is not None and len(key) > 200:
        raise HTTPException(status_code=422, detail="Idempotency-Key must be at most 200 characters")
    if key is not None:
        # C190: a retried create (same key) gets the run the first call made, not a second run.
        earlier = _run_for_create_key(db, principal.project_id, key)
        if earlier is not None:
            return _create_run_response(db, earlier)
    try:
        versioning_details = normalize_versioning_details(
            strip_launch_token(req.versioning_details)
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from None
    dataset_id = req.dataset_id
    dataset_version_id = req.dataset_version_id
    entries = validate_entries(req.datasets)
    resolved_entries: Optional[List[Dict[str, Optional[str]]]] = None
    if entries:
        resolved_entries = resolve_entry_ids(db, principal.project_id, entries)
        if len(entries) >= 2:
            # The id fields of a union run are the first entry's.
            dataset_id = resolved_entries[0]["dataset_id"]
            dataset_version_id = resolved_entries[0]["dataset_version_id"]
        else:
            dataset_id = dataset_id or resolved_entries[0]["dataset_id"]
            dataset_version_id = (
                dataset_version_id or resolved_entries[0]["dataset_version_id"]
            )
    if not dataset_version_id and (dataset_id or req.dataset_alias):
        dq = db.query(Dataset).filter(
            Dataset.project_id == principal.project_id, Dataset.deleted_at.is_(None)
        )
        dataset_obj = None
        if dataset_id:
            dataset_obj = dq.filter(Dataset.id == dataset_id).first()
        else:
            dataset_obj = dq.filter(
                (Dataset.slug == req.dataset) | (Dataset.name == req.dataset)
            ).first()
        if dataset_obj:
            alias_name = req.dataset_alias or "production"
            alias = (
                db.query(DatasetAlias)
                .filter(
                    DatasetAlias.dataset_id == dataset_obj.id,
                    DatasetAlias.alias == alias_name,
                )
                .first()
            )
            if alias:
                dataset_id = dataset_obj.id
                dataset_version_id = alias.dataset_version_id
    run = Run(
        project_id=principal.project_id,
        external_run_id=req.external_run_id,
        created_by_user_id=principal.user.id,
        owner_user_id=principal.user.id,
        task=req.task,
        dataset=req.dataset[:200],
        dataset_id=dataset_id,
        dataset_version_id=dataset_version_id,
        model=req.model,
        metrics=req.metrics,
        # The launch token is read once (below) and never stored.
        run_metadata=strip_launch_token(req.run_metadata),
        run_config=strip_launch_token(req.run_config),
        versioning_details=versioning_details or None,
        samples=_samples_from_config(req.run_config),
        status=RunWorkflowStatus.RUNNING,
        started_at=utc_now_naive(),
        last_event_at=utc_now_naive(),
    )
    db.add(run)
    db.flush()
    if resolved_entries is not None:
        store_run_datasets(db, run, entries, resolved_entries)
    # Plan §11: official only when the launch token verifies; same transaction.
    link_official_run(db, run, req.run_metadata)
    _store_metric_specs(db, run, req.metric_specs)
    if key is not None:
        # Same transaction as the run: of two concurrent creates with one key, only one commits.
        db.query(RunCreateKey).filter(
            RunCreateKey.created_at < utc_now_naive() - CREATE_KEY_TTL
        ).delete(synchronize_session=False)
        db.add(
            RunCreateKey(
                project_id=principal.project_id,
                idempotency_key=key,
                run_id=run.id,
                created_at=utc_now_naive(),
            )
        )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        earlier = _run_for_create_key(db, principal.project_id, key) if key is not None else None
        if earlier is None:
            raise
        return _create_run_response(db, earlier)
    db.refresh(run)
    logger.info(
        "Run %s created (project=%s, origin=%s)",
        run.id,
        run.project_id,
        getattr(run, "origin", None) or "-",
    )

    return _create_run_response(db, run)


CREATE_KEY_TTL = timedelta(hours=24)


def _run_for_create_key(db: Session, project_id: str, key: str) -> Optional[Run]:
    """The run an Idempotency-Key created in the last 24 hours, if it still exists."""
    row = db.get(RunCreateKey, (project_id, key))
    if row is None or row.created_at < utc_now_naive() - CREATE_KEY_TTL:
        return None
    return Run.active(db).filter(Run.id == row.run_id).first()


def _create_run_response(db: Session, run: Run) -> Dict[str, Any]:
    # supports_pass_events: capability flag for repeat runs (samples=k) — new
    # SDKs check it before streaming pass-aware events to old platforms.
    return {
        "run_id": run.id,
        "live_url": _run_live_url(db, run),
        "supports_pass_events": True,
        "supports_metric_specs": True,
    }


def _max_event_line_chars() -> int:
    """Largest single NDJSON event line: half the batch body limit."""
    return max(1, ingest_settings().max_ingest_body_bytes // 2)


def _ingest_body_limit_detail(limit: int) -> str:
    return (
        f"The event batch exceeds the {limit} byte limit "
        "(QYM_MAX_INGEST_BODY_BYTES); send smaller batches."
    )


async def _read_ingest_body(request: Request, limit: int) -> bytes:
    """The request body, or HTTP 413 once it is larger than ``limit``.

    ``Content-Length`` is checked first; the stream is still counted while it
    is read, so a chunked or lying client cannot buffer more than the limit.
    """
    length = request.headers.get("content-length")
    if length is not None:
        try:
            declared = int(length)
        except ValueError:
            raise HTTPException(status_code=400, detail="Invalid Content-Length header")
        if declared > limit:
            raise HTTPException(
                status_code=413, detail=_ingest_body_limit_detail(limit)
            )
    chunks: list[bytes] = []
    size = 0
    async for chunk in request.stream():
        size += len(chunk)
        if size > limit:
            raise HTTPException(
                status_code=413, detail=_ingest_body_limit_detail(limit)
            )
        chunks.append(chunk)
    return b"".join(chunks)


@router.post("/runs/{run_id}/events")
async def ingest_events(
    run_id: str,
    request: Request,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_api_key_principal),
    _open: None = Depends(require_ingest_open),
) -> JSONResponse:
    body = await _read_ingest_body(request, ingest_settings().max_ingest_body_bytes)
    # Authentication has already completed. Only immutable identity data crosses
    # into the worker; its Session is created, used and closed on that thread.
    identity = inspect(principal.user).identity
    user_id = identity[0] if identity else principal.user.id
    worker_principal = Principal(
        user=type(principal.user)(id=user_id),
        auth_type=principal.auth_type,
        scopes=principal.scopes,
        provider=principal.provider,
        project_id=principal.project_id,
    )
    return await run_in_threadpool(
        _ingest_events_worker, run_id, body, db.get_bind(), worker_principal, db
    )


def _ingest_events_worker(
    run_id, body, bind, principal, request_db=None
) -> JSONResponse:
    # Authentication is finished. Return its checked-out connection before
    # requesting another; otherwise concurrent ingests can exhaust the pool.
    if request_db is not None:
        request_db.close()
    with Session(bind=bind, autoflush=False) as db:
        try:
            return _ingest_events_sync(run_id, body, db, principal)
        except Exception as exc:
            if not _is_event_store_error(exc):
                raise
            db.rollback()
            error = exc
    logger.warning(
        "Database refused part of an ingest batch for run %s; isolating the "
        "refused events: %s",
        run_id,
        _store_error_reason(error),
        exc_info=error,
    )
    # A refused value fails its batch the same way on every retry, and
    # clients retry a 5xx forever. Apply the batch again in halves, each in
    # its own transaction, until only the refused events are left out.
    lines = body.decode("utf-8").split("\n")
    filled = sum(1 for line in lines if line.strip())
    if filled > MAX_ISOLATED_BATCH_EVENTS:
        # A 4xx, not a 5xx: SDKs then resend the events one by one, which
        # applies the valid ones and rejects only the refused value.
        return JSONResponse(
            {
                "ok": False,
                "applied": 0,
                "skipped": 0,
                "detail": (
                    f"The database refused a value in this batch of {filled} "
                    f"events. Batches of more than {MAX_ISOLATED_BATCH_EVENTS} "
                    "events are not split to find it; resend it in smaller "
                    "batches."
                ),
            },
            status_code=413,
        )
    return _ingest_response(
        _split_line_range(run_id, lines, 0, len(lines), bind, principal, error)
    )


def _ingest_line_range(
    run_id: str, lines: list[str], start: int, stop: int, bind, principal
) -> Dict[str, Any]:
    """Apply ``lines[start:stop]`` in one transaction; isolate refused values."""
    with Session(bind=bind, autoflush=False) as db:
        try:
            response = _ingest_events_sync(
                run_id,
                "\n".join(lines[start:stop]).encode("utf-8"),
                db,
                principal,
                line_offset=start,
            )
            return json.loads(response.body)
        except Exception as exc:
            if not _is_event_store_error(exc):
                raise
            db.rollback()
            error = exc
    return _split_line_range(run_id, lines, start, stop, bind, principal, error)


def _split_line_range(
    run_id: str,
    lines: list[str],
    start: int,
    stop: int,
    bind,
    principal,
    error: BaseException,
) -> Dict[str, Any]:
    filled = [index for index in range(start, stop) if lines[index].strip()]
    if len(filled) <= 1:
        rows = []
        for index in filled:
            try:
                raw = json.loads(lines[index])
            except ValueError:
                raw = None
            rows.append(_rejection_row(index + 1, raw, _store_error_reason(error)))
        _record_refused_events(
            run_id, rows, bind, {index + 1: lines[index] for index in filled}
        )
        return {
            "applied": 0,
            "skipped": 0,
            "rejected": len(rows),
            "rejected_events": rows,
        }
    middle = filled[len(filled) // 2]
    parts = [
        _ingest_line_range(run_id, lines, start, middle, bind, principal),
        _ingest_line_range(run_id, lines, middle, stop, bind, principal),
    ]
    return {
        "applied": sum(part["applied"] for part in parts),
        "skipped": sum(part["skipped"] for part in parts),
        "rejected": sum(part["rejected"] for part in parts),
        "rejected_events": [
            row for part in parts for row in part["rejected_events"]
        ][:MAX_REJECTION_DETAILS],
    }


def _iter_lines(text: str):
    """NDJSON lines, split on "\\n" only, without materializing a list."""
    start = 0
    while start <= len(text):
        end = text.find("\n", start)
        if end < 0:
            end = len(text)
        yield text[start:end]
        start = end + 1


def _heartbeat_fast_path(
    run_id: str, body: bytes, db: Session, principal: Principal
) -> Optional[JSONResponse]:
    """Apply a heartbeat-only batch with one short guarded UPDATE.

    Heartbeats only move ``last_event_at``. They skip the batch machinery and
    never wait for the run lock: when another batch holds it, that batch is
    refreshing liveness itself. Anything unusual (another event type, an
    invalid line, a run that is not plainly RUNNING, a refused principal)
    returns ``None`` and takes the regular path, which owns those contracts.
    """
    if len(body) > _HEARTBEAT_FAST_PATH_MAX_BYTES or b"run_heartbeat" not in body:
        return None
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return None
    event_rows = []
    for line in _iter_lines(text):
        if not line.strip():
            continue
        try:
            raw = json.loads(line)
            evt = RunEventV1.model_validate(raw)
            RunHeartbeatPayload.model_validate(raw.get("payload") or {})
        except Exception:
            return None
        if (
            evt.type != "run_heartbeat"
            or str(evt.run_id) != run_id
            or evt.sequence > _MAX_DB_INT
        ):
            return None
        event_rows.append(
            dict(
                run_id=run_id,
                event_id=str(evt.event_id),
                sequence=evt.sequence,
                type=evt.type,
                sent_at=evt.sent_at,
                payload=_sanitize_for_json(raw.get("payload") or {}),
            )
        )
    if not event_rows:
        return None
    row = (
        db.query(
            Run.owner_user_id,
            Run.created_by_user_id,
            Run.origin,
            Run.project_id,
            Run.status,
            Run.status_reason,
            Run.deleted_at,
        )
        .filter(Run.id == run_id)
        .first()
    )
    if (
        row is None
        or row.status != RunWorkflowStatus.RUNNING
        or row.status_reason == RUN_STATUS_REASON_ADMIN_FORCE_STOP
        or row.deleted_at is not None
        or (principal.project_id and row.project_id != principal.project_id)
        or not (
            row.owner_user_id == principal.user.id
            or (
                row.origin == RunOrigin.OFFICIAL
                and row.created_by_user_id == principal.user.id
            )
        )
    ):
        return None
    now = utc_now_naive()
    guard = (
        Run.id == run_id,
        Run.status == RunWorkflowStatus.RUNNING,
        Run.deleted_at.is_(None),
        or_(
            Run.status_reason.is_(None),
            Run.status_reason != RUN_STATUS_REASON_ADMIN_FORCE_STOP,
        ),
    )
    runs = Run.__table__
    # Core statement: no ORM flush hooks, and no lock wait (SKIP LOCKED).
    result = db.execute(
        runs.update()
        .where(
            runs.c.id.in_(
                select(Run.id).where(*guard).with_for_update(skip_locked=True)
            ),
            or_(runs.c.last_event_at.is_(None), runs.c.last_event_at < now),
        )
        .values(last_event_at=now)
    )
    applied = len(event_rows)
    if result.rowcount:
        # This transaction now holds the run row, so the event-log insert's
        # foreign-key check cannot wait on another batch. Redelivered
        # heartbeats are skipped by the unique constraints.
        if db.get_bind().dialect.name == "postgresql":
            from sqlalchemy.dialects.postgresql import insert as dialect_insert
        else:
            from sqlalchemy.dialects.sqlite import insert as dialect_insert
        inserted = db.execute(
            dialect_insert(RunEvent.__table__)
            .values(event_rows)
            .on_conflict_do_nothing()
        ).rowcount
        if inserted is not None and inserted >= 0:
            applied = inserted
        # The dashboard notification the ORM path would have queued.
        enqueue_snapshots(
            db.connection(), [snapshot(Run(id=run_id, project_id=row.project_id))]
        )
    elif db.query(Run.id).filter(*guard).first() is None:
        # The run changed state since it was read: the regular path decides.
        db.rollback()
        return None
    # Otherwise another batch holds the run row and refreshes liveness itself.
    db.commit()
    return _ingest_response(
        {
            "applied": applied,
            "skipped": len(event_rows) - applied,
            "rejected": 0,
            "rejected_events": [],
        }
    )


def _ingest_events_sync(
    run_id: str,
    body: bytes,
    db: Session,
    principal: Principal,
    line_offset: int = 0,
) -> JSONResponse:
    """Apply one ordered batch using an exclusively owned synchronous session."""
    require_api_key_scope(principal, "runs:write")
    fast = _heartbeat_fast_path(run_id, body, db, principal)
    if fast is not None:
        return fast
    # Serialize batches for one run. Different runs can ingest concurrently;
    # duplicates cannot race the event-identity or mutable projection checks.
    run = (
        db.query(Run)
        .filter(Run.id == run_id)
        .with_for_update()
        .populate_existing()
        .first()
    )
    if not run:
        raise HTTPException(status_code=404, detail="Run not found")
    # An official run is owned by the experiment creator. It is normally streamed
    # with the creator's own per-experiment ``qym_api_key`` (owner == creator); a
    # worker that uploads with the environment's own ingest key is its
    # ``created_by_user_id`` and may stream it too.
    if run.owner_user_id != principal.user.id and not (
        run.origin == RunOrigin.OFFICIAL
        and run.created_by_user_id == principal.user.id
    ):
        raise HTTPException(status_code=403, detail="Forbidden")
    if principal.project_id and run.project_id != principal.project_id:
        raise HTTPException(status_code=403, detail="Forbidden")
    if is_run_force_stopped(run):
        raise HTTPException(
            status_code=410,
            detail="Run was force stopped by an administrator; further updates are rejected",
            headers={"X-Qym-Run-State": "force_stopped"},
        )
    if run.deleted_at is not None:
        raise HTTPException(
            status_code=410,
            detail=f"Run was deleted on {run.deleted_at.isoformat()}",
            headers={"X-Qym-Run-State": "deleted"},
        )

    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        raise HTTPException(status_code=400, detail="Invalid encoding")

    # Every line gets its own verdict: an invalid event is rejected and
    # reported, and the valid rest of the batch still applies. Failing the
    # whole request instead would make the SDK resend the same poison batch.
    rejections: list[Dict[str, Any]] = []

    def _reject(line_no: int, source: Any, reason: str, raw: Any = None) -> None:
        rejections.append(_rejection_row(line_no, source, reason, raw))

    parsed = []
    # Tally inputs (see record_rejected_events): the text of lines refused
    # before they had an event id, and lines that belong to another run.
    unidentified_lines: Dict[int, str] = {}
    foreign_lines = set()
    # NDJSON lines end at "\n" only. str.splitlines() would also split inside
    # a JSON string at U+2028, U+2029 or U+0085, which JSON leaves unescaped.
    line_limit = _max_event_line_chars()
    for line_no, line in enumerate(_iter_lines(text), start=1 + line_offset):
        if not line.strip():
            continue
        if len(line) > line_limit:
            # Refused before parsing: one huge event must not be expanded
            # into Python objects many times its size.
            _reject(line_no, None, f"event exceeds the {line_limit} character limit")
            unidentified_lines[line_no] = line[:4096]
            continue
        raw = None
        try:
            raw = json.loads(line)
            evt = RunEventV1.model_validate(raw)
        except Exception as exc:
            _reject(line_no, raw, _rejection_reason(exc))
            unidentified_lines[line_no] = line
            continue
        if str(evt.run_id) != run_id:
            _reject(
                line_no, evt, "run_id does not match the run in the request path", raw
            )
            foreign_lines.add(line_no)
            continue
        raw["__bytes"] = len(line)
        parsed.append((line_no, raw, evt))
    # The decoded text is no longer needed; only parsed events are kept.
    text = line = None

    # Fetch identities once per bounded chunk, including IDs absent from the DB.
    # Missing entries remain cached too, avoiding a SELECT for every new row.
    # The same size bounds the rows of one run_events or spans INSERT
    # (QYM_INGEST_WRITE_BATCH_SIZE).
    write_batch_size = ingest_settings().ingest_write_batch_size

    def _chunks(values, size=None):
        values = list(values)
        size = size or write_batch_size
        return (values[pos : pos + size] for pos in range(0, len(values), size))

    known_events = set()
    for chunk in _chunks({str(evt.event_id) for _, _, evt in parsed}):
        known_events.update(
            row[0]
            for row in db.query(RunEvent.event_id).filter(
                RunEvent.run_id == run_id, RunEvent.event_id.in_(chunk)
            )
        )
    # (run_id, sequence) is unique. A new event reusing a stored or in-batch
    # sequence is rejected here rather than failing the bulk INSERT below.
    sequence_owners: Dict[int, str] = {}
    fresh_sequences = {
        evt.sequence
        for _, _, evt in parsed
        if evt.type != "span_completed"
        and str(evt.event_id) not in known_events
        and evt.sequence <= _MAX_DB_INT
    }
    for chunk in _chunks(fresh_sequences):
        sequence_owners.update(
            (row[0], row[1])
            for row in db.query(RunEvent.sequence, RunEvent.event_id).filter(
                RunEvent.run_id == run_id, RunEvent.sequence.in_(chunk)
            )
        )
    metric_spec_cache = {
        spec.metric_name: spec
        for spec in db.query(RunMetricSpec).filter(RunMetricSpec.run_id == run_id).all()
    }

    def _validate_metric_score(payload: MetricScoredPayload) -> None:
        spec = metric_spec_cache.get(payload.metric_name)
        if not spec or spec.score_type == "legacy":
            return
        value = payload.score_value
        numeric = payload.score_numeric
        if numeric is None or not math.isfinite(float(numeric)):
            raise _EventRejected("Metric score must be finite")
        if spec.score_type == "boolean":
            if value is not None and not (
                isinstance(value, bool)
                or (isinstance(value, (int, float)) and float(value) in {0.0, 1.0})
            ):
                raise _EventRejected(
                    f"Boolean metric {payload.metric_name} must emit bool, 0, or 1"
                )
            if float(numeric) not in {0.0, 1.0}:
                raise _EventRejected("Boolean score must be 0 or 1")
        elif spec.score_type == "percentage" and not 0.0 <= float(numeric) <= 1.0:
            raise _EventRejected("Percentage score must be between 0 and 1")
        elif spec.score_type == "count":
            if float(numeric) < 0 or not float(numeric).is_integer():
                raise _EventRejected("Count score must be a non-negative integer")

    def _validate_metric_specs(payload: RunStartedPayload) -> None:
        # Mirrors _store_metric_specs, which applies the specs later.
        for name, raw_spec in (payload.metric_specs or {}).items():
            if name not in (payload.metrics or []):
                raise _EventRejected(f"Metric spec provided for unknown metric: {name}")
            try:
                normalized = _normalized_metric_spec(raw_spec)
            except (TypeError, ValueError) as exc:
                raise _EventRejected(f"Invalid metric spec for {name}: {exc}")
            current = metric_spec_cache.get(name)
            if current and not _metric_spec_unchanged(current, normalized):
                raise _EventRejected(f"Metric spec changed during run: {name}")

    accepted = []
    skipped = 0
    for line_no, raw, evt in parsed:
        event_id = str(evt.event_id)
        if event_id in known_events:
            skipped += 1
            continue
        payload_cls = _PAYLOAD_TYPE.get(evt.type)
        try:
            payload = (
                payload_cls.model_validate(raw.get("payload") or {})
                if payload_cls
                else evt.payload
            )
            _check_int_ranges(evt, payload)
            if isinstance(payload, MetricScoredPayload):
                _validate_metric_score(payload)
            elif isinstance(payload, RunStartedPayload):
                _validate_metric_specs(payload)
                validate_entries(payload.datasets)
        except (ValidationError, _EventRejected, HTTPException) as exc:
            _reject(line_no, evt, _rejection_reason(exc), raw)
            continue
        if evt.type != "span_completed":
            owner = sequence_owners.setdefault(evt.sequence, event_id)
            if owner != event_id:
                _reject(
                    line_no,
                    evt,
                    f"sequence {evt.sequence} is already used by event {owner}",
                    raw,
                )
                continue
        known_events.add(event_id)
        accepted.append((raw, evt, payload))
    del parsed
    if rejections:
        logger.warning(
            "Rejected %d event(s) for run %s; first: line %s: %s",
            len(rejections),
            run_id,
            rejections[0]["line"],
            rejections[0]["error"],
        )

    # Spans are stored once, in ``spans``; ``run_events`` keeps the run's
    # structural history only. A redelivered span therefore dedupes on
    # (run_id, span_id) rather than on event_id.
    span_ids = {
        payload.span_id
        for _, _, payload in accepted
        if isinstance(payload, SpanCompletedPayload)
    }
    known_spans = set()
    if span_ids:
        try:
            with db.begin_nested():
                for chunk in _chunks(span_ids):
                    known_spans.update(
                        row[0]
                        for row in db.query(Span.span_id).filter(
                            Span.run_id == run_id, Span.span_id.in_(chunk)
                        )
                    )
        except Exception:
            # Missing span migrations must not reject item/score events.
            logger.warning("Could not prefetch spans for run %s", run_id, exc_info=True)
    if known_spans:
        deduped = []
        for entry in accepted:
            payload = entry[2]
            if isinstance(payload, SpanCompletedPayload) and payload.span_id in known_spans:
                skipped += 1
                continue
            deduped.append(entry)
        accepted = deduped

    if is_run_in_review(run):
        # A reviewed run is frozen. Heartbeats are harmless no-ops (a late one
        # must not move it back to RUNNING); redelivered events were already
        # skipped above. Any new data would change what the reviewer saw.
        writes = [evt.type for _, evt, _ in accepted if evt.type != "run_heartbeat"]
        if writes:
            status = run.status.value
            raise HTTPException(
                status_code=409,
                detail=(
                    f"Run is under review ({status}); its results stay frozen "
                    "until a project manager withdraws the review decision"
                ),
                headers={"X-Qym-Run-State": "in_review", "X-Qym-Run-Status": status},
            )
        # Same response contract as any other batch: invalid lines keep their
        # per-event verdicts, and an all-invalid batch is a 422.
        return _ingest_response(
            {
                "applied": 0,
                "skipped": skipped + len(accepted),
                "rejected": len(rejections),
                "rejected_events": rejections,
            }
        )

    # Tally refused events on the run before applying the batch, so a
    # run_completed in it flags them, whichever SDK sent the run: old SDKs
    # complete a run without reading these verdicts. Events naming another
    # run are not this run's data.
    rejections_recorded = record_rejected_events(
        run,
        [row for row in rejections if row["line"] not in foreign_lines],
        unidentified_lines,
    )

    storage = ingest_settings()
    event_rows = [
        dict(
            run_id=run_id,
            event_id=str(evt.event_id),
            sequence=evt.sequence,
            type=evt.type,
            sent_at=evt.sent_at,
            payload=_sanitize_for_json(
                _event_log_payload(
                    evt.type,
                    structural_event_payload(evt.type, raw.get("payload") or {})
                    if storage.event_log_mode == "structural"
                    else (raw.get("payload") or {}),
                )
            ),
        )
        for raw, evt, _ in accepted
        if evt.type != "span_completed"
    ]
    for chunk in _chunks(event_rows):
        db.execute(insert(RunEvent), chunk)
    # The bulk insert skips the dashboard flush hooks; project item failures
    # and retries now, as the ORM path and backfill do.
    enqueue_inserted_events(db.connection(), event_rows)

    item_ids = {
        payload.item_id for _, _, payload in accepted if hasattr(payload, "item_id")
    }
    item_cache: Dict[str, Optional[RunItem]] = dict.fromkeys(item_ids)
    attempt_cache: Dict[tuple[str, int, int], Optional[RunItemAttempt]] = {}
    score_cache: Dict[tuple[str, str], Optional[RunItemScore]] = {}
    pass_score_cache: Dict[tuple[str, str, int], Optional[RunItemPassScore]] = {}
    for chunk in _chunks(item_ids):
        for item in db.query(RunItem).filter(
            RunItem.run_id == run_id, RunItem.item_id.in_(chunk)
        ):
            item_cache[item.item_id] = item
        for row in db.query(RunItemAttempt).filter(
            RunItemAttempt.run_id == run_id, RunItemAttempt.item_id.in_(chunk)
        ):
            attempt_cache[(row.item_id, row.pass_number, row.attempt_number)] = row
        for row in db.query(RunItemScore).filter(
            RunItemScore.run_id == run_id, RunItemScore.item_id.in_(chunk)
        ):
            score_cache[(row.item_id, row.metric_name)] = row
        for row in db.query(RunItemPassScore).filter(
            RunItemPassScore.run_id == run_id, RunItemPassScore.item_id.in_(chunk)
        ):
            pass_score_cache[(row.item_id, row.metric_name, row.pass_number)] = row

    dataset_item_cache = {}
    # Union runs: the dataset version of each position (one query per batch, none
    # for a single-dataset run), and the raw ids the namespaced item ids carry.
    union_version_ids: List[Optional[str]] = []
    if int(run.dataset_count or 1) > 1:
        union_version_ids = [
            row[0]
            for row in db.query(RunDataset.dataset_version_id)
            .filter(RunDataset.run_id == run_id)
            .order_by(RunDataset.position)
        ]
    union_started = [
        entries
        for entries in (
            validate_entries(payload.datasets)
            for _, _, payload in accepted
            if isinstance(payload, RunStartedPayload)
        )
        if len(entries) >= 2
    ]
    raw_item_ids = {
        payload.item_metadata["qym_item_id"]
        for _, _, payload in accepted
        if isinstance(payload, ItemStartedPayload)
        and isinstance(payload.item_metadata.get("qym_item_id"), str)
        and (union_version_ids or union_started)
    }
    version_ids = {run.dataset_version_id} | {
        payload.dataset_version_id
        for _, _, payload in accepted
        if isinstance(payload, RunStartedPayload)
    }
    version_ids.update(union_version_ids)
    for entries in union_started:
        version_ids.update(e.dataset_version_id for e in entries)
    version_ids.discard(None)
    for chunk in _chunks(item_ids | raw_item_ids):
        if version_ids:
            for row in db.query(DatasetItem).filter(
                DatasetItem.dataset_version_id.in_(version_ids),
                DatasetItem.item_id.in_(chunk),
            ):
                dataset_item_cache[(row.dataset_version_id, row.item_id)] = row

    # Dataset references are foreign keys. One that names a deleted row (a
    # draft item removed mid-run) would fail the whole batch at flush, so an
    # unknown reference is ignored and the rest of its event still applies.
    def _existing(column, values):
        found = set()
        for chunk in _chunks({value for value in values if value is not None}):
            found.update(row[0] for row in db.query(column).filter(column.in_(chunk)))
        return found

    known_dataset_item_pks = _existing(
        DatasetItem.id,
        (
            payload.dataset_item_pk
            for _, _, payload in accepted
            if isinstance(payload, ItemStartedPayload)
        ),
    )
    run_started_payloads = [
        payload for _, _, payload in accepted if isinstance(payload, RunStartedPayload)
    ]
    known_dataset_ids = _existing(
        Dataset.id, (payload.dataset_id for payload in run_started_payloads)
    )
    known_dataset_version_ids = _existing(
        DatasetVersion.id,
        (payload.dataset_version_id for payload in run_started_payloads),
    )

    pending_spans = []
    # Some legacy payloads omit retry_count on the item outcome. Preserve the
    # current batch's output when a later event identifies another final retry.
    completed_output_cache: Dict[tuple[str, int], Any] = {}
    attempts_by_pass = defaultdict(dict)
    for (item_id, pass_number, attempt_number), attempt in attempt_cache.items():
        attempts_by_pass[(item_id, pass_number)][attempt_number] = attempt
    def _aggregate_score_meta(
        observations: int, existing: Optional[Dict[str, Any]] = None
    ) -> Dict[str, Any]:
        """Describe a reduced score without borrowing one pass's verdict."""
        meta: Dict[str, Any] = {
            "sample_reducer": "mean",
            "samples_observed": int(observations),
        }
        # Preserve human-edit provenance if an event arrives after a score was
        # reviewed.  Judge metadata belongs on RunItemPassScore, not here.
        for key, value in (existing or {}).items():
            if key in SCORE_EDIT_META_KEYS or key.startswith("pass_"):
                meta[key] = value
        return meta

    def _get_item(item_id: str) -> Optional[RunItem]:
        return item_cache.get(item_id)

    def _remember_item(item: RunItem) -> RunItem:
        item_cache[item.item_id] = item
        return item

    def _get_score(item_id: str, metric_name: str) -> Optional[RunItemScore]:
        return score_cache.get((item_id, metric_name))

    def _remember_score(score: RunItemScore) -> RunItemScore:
        score_cache[(score.item_id, score.metric_name)] = score
        return score

    def _get_attempt(
        item_id: str, pass_number: int, attempt_number: int
    ) -> Optional[RunItemAttempt]:
        return attempt_cache.get((item_id, pass_number, attempt_number))

    def _remember_attempt(attempt: RunItemAttempt) -> RunItemAttempt:
        attempt_cache[
            (attempt.item_id, attempt.pass_number, attempt.attempt_number)
        ] = attempt
        attempts_by_pass[(attempt.item_id, attempt.pass_number)][
            attempt.attempt_number
        ] = attempt
        return attempt

    def _store_pass_completion(
        payload: ItemCompletedPayload, task_started_at_ms: Optional[int]
    ) -> None:
        # SDK <=1.5.2 sends the item outcome before the final attempt. Persist
        # its output now: those two events can arrive in different requests,
        # and structural event storage discards the redundant output body.
        attempts = attempts_by_pass[(payload.item_id, payload.pass_number)]
        attempt_number = max(max(attempts, default=1), payload.retry_count + 1)
        attempt = attempts.get(attempt_number)
        if attempt is None:
            attempt = _remember_attempt(
                RunItemAttempt(
                    run_id=run_id,
                    item_id=payload.item_id,
                    pass_number=payload.pass_number,
                    attempt_number=attempt_number,
                )
            )
            db.add(attempt)
        if not attempt.is_last_attempt:
            attempt.status = "completed"
            attempt.latency_ms = payload.latency_ms
            if task_started_at_ms is not None:
                attempt.task_started_at_ms = task_started_at_ms
            if payload.trace_id is not None:
                attempt.trace_id = payload.trace_id
            if payload.trace_url is not None:
                attempt.trace_url = payload.trace_url
            attempt.error = None
            attempt.is_last_attempt = True
        attempt.output = _sanitize_for_json(payload.output)
        for other in attempts.values():
            if other is not attempt:
                other.is_last_attempt = False

    def _finish_unfinished_pass(payload: ItemFailedPayload) -> None:
        # Cancellation has no attempt-finished event, and older SDKs report
        # retry_count=0 even when a later retry is the one interrupted.
        attempts = attempts_by_pass[(payload.item_id, payload.pass_number)]
        if not attempts:
            return
        attempt = attempts[max(attempts)]
        if attempt.is_last_attempt:
            return
        attempt.status = "failed"
        attempt.error = payload.error
        attempt.is_last_attempt = True
        for name in ("latency_ms", "task_started_at_ms", "trace_id", "trace_url"):
            value = getattr(payload, name)
            if value is not None:
                setattr(attempt, name, value)
        for other in attempts.values():
            if other is not attempt:
                other.is_last_attempt = False

    def _get_pass_score(
        item_id: str, metric_name: str, pass_number: int
    ) -> Optional[RunItemPassScore]:
        return pass_score_cache.get((item_id, metric_name, pass_number))

    passes_by_metric = defaultdict(dict)
    for (item_id, metric_name, pass_number), row in pass_score_cache.items():
        passes_by_metric[(item_id, metric_name)][pass_number] = row

    def _remember_pass_score(row):
        pass_score_cache[(row.item_id, row.metric_name, row.pass_number)] = row
        passes_by_metric[(row.item_id, row.metric_name)][row.pass_number] = row

    # Directions declared by a run_started event in this batch; its specs are
    # stored after metric_spec_cache was read.
    started_directions: Dict[str, Optional[str]] = {}

    def _metric_direction(metric_name):
        if metric_name in started_directions:
            return started_directions[metric_name]
        return declared_direction(metric_spec_cache.get(metric_name))

    def _reduce_pass_scores(item_id, metric_name):
        # A pass whose scorer or task failed counts as 0, or is left out when
        # lower is better (services/run_means.py).
        return reduce_pass_scores(
            passes_by_metric[(item_id, metric_name)].values(),
            _metric_direction(metric_name),
        )

    def _record_failed_pass(item_id: str, pass_number: int) -> None:
        # A failed pass scores 0 for every metric (mirrors the SDK's
        # reduction rule) so Pass^k and the reduced mean stay honest.
        for metric_name in list(run.metrics or []):
            pass_score = _get_pass_score(item_id, metric_name, pass_number)
            if not pass_score:
                pass_score = RunItemPassScore(
                    run_id=run_id,
                    item_id=item_id,
                    metric_name=metric_name,
                    pass_number=pass_number,
                    score_numeric=0.0,
                    label="error",
                    meta=task_error_pass_meta(None),
                )
                _remember_pass_score(pass_score)
                db.add(pass_score)
            else:
                pass_score.score_numeric = 0.0
                pass_score.label = "error"
                # A metric scored before the task failed (a cancel
                # mid-scoring) leaves its metadata: keep it, but mark the
                # pass as a failed task (run_means.is_task_error_pass).
                pass_score.meta = task_error_pass_meta(pass_score.meta)
            reduced, reduced_observations = _reduce_pass_scores(item_id, metric_name)
            score = _get_score(item_id, metric_name)
            if score:
                score.score_numeric = reduced
                score.score_raw = reduced
                score.meta = _aggregate_score_meta(
                    int(reduced_observations or 0),
                    score.meta if isinstance(score.meta, dict) else None,
                )
                score.label = None
                score.explanation = None
            elif reduced is not None:
                db.add(
                    _remember_score(
                        RunItemScore(
                            run_id=run_id,
                            item_id=item_id,
                            metric_name=metric_name,
                            score_numeric=reduced,
                            score_raw=reduced,
                            meta=_aggregate_score_meta(int(reduced_observations or 0)),
                            label=None,
                            explanation=None,
                        )
                    )
                )

    def _record_final_attempt_outcome(payload: ItemAttemptFinishedPayload) -> None:
        # A final attempt is evidence of the item's (or the pass's) outcome.
        # When the item event that reports it (item_failed, item_completed)
        # did not arrive, because the platform rejected it or it comes later,
        # the attempt stands in for it, so a failed task never counts as a
        # clean result. The item event, when it comes, is authoritative.
        failed = payload.status == "failed"
        if run.samples > 1:
            passes = [
                _get_pass_score(payload.item_id, metric_name, payload.pass_number)
                for metric_name in list(run.metrics or [])
            ]
            # item_failed may have stored the pass as a failed task already.
            if failed and not all(
                row is not None
                and is_task_error_pass(row.label, row.meta, row.explanation)
                for row in passes
            ):
                _record_failed_pass(payload.item_id, payload.pass_number)
            return
        if not failed and payload.output is None:
            # No output to show: without its item_completed the item stays
            # not received (run_means.item_not_received).
            return
        item = _get_item(payload.item_id)
        if item is None:
            item = _remember_item(
                RunItem(
                    run_id=run_id,
                    item_id=payload.item_id,
                    index=payload.index if payload.index is not None else 0,
                    input={},
                    expected=None,
                    item_metadata=_build_item_meta(
                        payload.task_started_at_ms, payload.attempt_number - 1
                    ),
                )
            )
            db.add(item)
        elif (
            item.error is not None
            or item.output is not None
            or item.latency_ms is not None
        ):
            return
        if failed:
            item.error = payload.error or "Task failed on its final attempt"
        else:
            item.output = _sanitize_for_json(payload.output)
        item.latency_ms = payload.latency_ms
        item.retry_count = payload.attempt_number - 1
        if payload.trace_id is not None:
            item.trace_id = payload.trace_id
        if payload.trace_url is not None:
            item.trace_url = payload.trace_url

    applied = 0
    trace_stats_dirty = False
    touched_trace_ids: set[str] = set()
    touched_item_ids: set[str] = set()

    # begin_nested() first flushes pending rows outside its savepoint, so the
    # savepoint blocks below cannot absorb a flush failure: it would resurface
    # as PendingRollbackError at commit. Each block flushes before its try so
    # a value the database refuses raises its own error, which the worker
    # isolates to the event that carried it.
    def _mark_trace_summary_stale():
        # Never delete the ledger here: without it every later batch would
        # rebuild the whole run under the run lock, and a rebuild that hit the
        # statement timeout once would keep hitting it. The marker remembers
        # what this batch touched and backs off before the next attempt.
        from qym_platform.services.trace_statistics import (
            mark_trace_statistics_stale,
        )

        db.flush()
        try:
            with db.begin_nested():
                mark_trace_statistics_stale(
                    db,
                    run_id,
                    touched_trace_ids=touched_trace_ids,
                    touched_item_ids=touched_item_ids,
                )
        except Exception:
            # A deployment missing the trace migration must still accept
            # items and scores.
            logger.warning(
                "Could not mark trace summary stale for run %s", run_id, exc_info=True
            )

    def _flush_pending_spans():
        nonlocal trace_stats_dirty
        if not pending_spans:
            return
        rows = list(pending_spans)
        pending_spans.clear()
        db.flush()
        try:
            with db.begin_nested():
                for chunk in _chunks(rows):
                    db.execute(insert(Span), chunk)
            inserted = rows
        except Exception:
            # The common path uses one bulk write/savepoint. Isolate individual
            # failures only when needed so a bad span cannot discard good ones.
            logger.warning(
                "Bulk span insert failed for run %s; storing %d spans one by one",
                run_id,
                len(rows),
                exc_info=True,
            )
            inserted = []
            for row in rows:
                try:
                    with db.begin_nested():
                        db.execute(insert(Span), [row])
                    inserted.append(row)
                except Exception as exc:
                    logger.warning("Span storage failed for run %s: %s", run_id, exc)
        for row in inserted:
            if row["trace_id"]:
                touched_trace_ids.add(row["trace_id"])
                trace_stats_dirty = True

    # True while the last event applied is a run_completed that just
    # refreshed the ingest flag: the late-event check below would repeat it.
    ingest_flag_fresh = False
    for raw, evt, payload in accepted:
        ingest_flag_fresh = False
        if hasattr(payload, "item_id"):
            touched_item_ids.add(payload.item_id)
        logger.debug(
            "Ingest run=%s type=%s payload_type=%s",
            run_id,
            evt.type,
            type(payload).__name__,
        )
        # Liveness uses the platform's receive time, not the worker's ``sent_at``:
        # a skewed worker clock or events that waited in the SDK queue must not
        # make a live run look stale (lease_timeout).
        touch_run_event(run, utc_now_naive())

        if isinstance(payload, RunStartedPayload):
            run.external_run_id = payload.external_run_id
            run.task = payload.task
            run.dataset = payload.dataset
            if payload.dataset_id in known_dataset_ids:
                run.dataset_id = payload.dataset_id
            if payload.dataset_version_id in known_dataset_version_ids:
                run.dataset_version_id = payload.dataset_version_id
            run.model = payload.model
            run.metrics = payload.metrics
            started_entries = validate_entries(payload.datasets)
            if len(started_entries) >= 2 and int(run.dataset_count or 1) <= 1:
                # A create that timed out, or a client that only streams events,
                # still fills the table; a replay finds the rows and changes nothing.
                stored = store_run_datasets(db, run, started_entries)
                union_version_ids = [row.dataset_version_id for row in stored]
            _store_metric_specs(db, run, payload.metric_specs)
            for name, raw_spec in (payload.metric_specs or {}).items():
                if name not in metric_spec_cache:
                    started_directions[name] = declared_direction(
                        _normalized_metric_spec(raw_spec)
                    )
            # Replaces client metadata, but the qym_* keys fixed at create_run stay
            # and the launch token is never re-introduced.
            md = _sanitize_for_json(
                merge_run_metadata(
                    run.run_metadata, payload.run_metadata or {}, replace=True
                )
            )
            if payload.total_items is not None:
                md["total_items"] = int(payload.total_items)
            # Refusals already tallied (possibly from this very batch) stay.
            tally = (
                run.run_metadata.get(INGEST_REJECTED_KEY)
                if isinstance(run.run_metadata, dict)
                else None
            )
            if isinstance(tally, dict):
                md[INGEST_REJECTED_KEY] = tally
            run.run_metadata = md
            run.run_config = _sanitize_for_json(strip_launch_token(payload.run_config))
            run.samples = _samples_from_config(payload.run_config)
            run.started_at = to_storage_utc(payload.started_at)
            mark_run_running(run)
            logger.debug("Run %s status -> RUNNING", run_id)

        elif isinstance(payload, RunHeartbeatPayload):
            mark_run_running(run)
            logger.debug("Run %s heartbeat observed", run_id)

        elif isinstance(payload, ItemStartedPayload):
            mark_run_running(run)
            item = _get_item(payload.item_id)
            dataset_item_pk = (
                payload.dataset_item_pk
                if payload.dataset_item_pk in known_dataset_item_pks
                else None
            )
            dataset_position = position_of(
                payload.item_metadata, int(run.dataset_count or 1)
            )
            if dataset_item_pk is None and dataset_position is not None:
                raw_id = payload.item_metadata.get("qym_item_id")
                version_id = (
                    union_version_ids[dataset_position]
                    if dataset_position < len(union_version_ids)
                    else None
                )
                dataset_item = dataset_item_cache.get((version_id, raw_id))
                if dataset_item:
                    dataset_item_pk = dataset_item.id
            elif dataset_item_pk is None and run.dataset_version_id:
                dataset_item = dataset_item_cache.get(
                    (run.dataset_version_id, payload.item_id)
                )
                if dataset_item:
                    dataset_item_pk = dataset_item.id
            if not item:
                item = _remember_item(
                    RunItem(
                        run_id=run_id,
                        dataset_item_pk=dataset_item_pk,
                        dataset_position=dataset_position,
                        item_id=payload.item_id,
                        index=payload.index,
                        input=_sanitize_for_json(payload.input),
                        expected=_sanitize_for_json(payload.expected),
                        item_metadata=_sanitize_for_json(payload.item_metadata),
                    )
                )
                db.add(item)
            else:
                item.dataset_item_pk = dataset_item_pk
                if dataset_position is not None:
                    item.dataset_position = dataset_position
                item.index = payload.index
                item.input = _sanitize_for_json(payload.input)
                item.expected = _sanitize_for_json(payload.expected)
                item.item_metadata = _sanitize_for_json(payload.item_metadata)

        elif isinstance(payload, ItemAttemptStartedPayload):
            mark_run_running(run)
            item = _get_item(payload.item_id)
            if not item:
                item = _remember_item(
                    RunItem(
                        run_id=run_id,
                        item_id=payload.item_id,
                        index=payload.index if payload.index is not None else 0,
                        input={},
                        expected=None,
                        item_metadata=_build_item_meta(payload.task_started_at_ms),
                        trace_id=payload.trace_id,
                        trace_url=payload.trace_url,
                    )
                )
                db.add(item)
            else:
                if item.index == 0 and payload.index is not None and payload.index != 0:
                    item.index = payload.index
                item.trace_id = payload.trace_id
                item.trace_url = payload.trace_url
                md = dict(item.item_metadata or {})
                if payload.task_started_at_ms:
                    md["task_started_at_ms"] = payload.task_started_at_ms
                if md != (item.item_metadata or {}):
                    item.item_metadata = _sanitize_for_json(md)
            # A RUNNING attempt row lets pass pages show in-flight work without
            # replaying the event log; item_attempt_finished completes the row.
            if _get_attempt(payload.item_id, payload.pass_number, payload.attempt_number) is None:
                started_attempt = _remember_attempt(
                    RunItemAttempt(
                        run_id=run_id,
                        item_id=payload.item_id,
                        pass_number=payload.pass_number,
                        attempt_number=payload.attempt_number,
                        status="RUNNING",
                        task_started_at_ms=payload.task_started_at_ms,
                        trace_id=payload.trace_id,
                        trace_url=payload.trace_url,
                        is_last_attempt=False,
                    )
                )
                db.add(started_attempt)
            # Item -> trace mapping changed; refresh stats once after the loop.
            trace_stats_dirty = True

        elif isinstance(payload, ItemAttemptFinishedPayload):
            mark_run_running(run)
            attempt_output = _sanitize_for_json(payload.output)
            if attempt_output is None and run.samples > 1:
                attempt_output = completed_output_cache.get(
                    (payload.item_id, payload.pass_number)
                )
            attempt = _get_attempt(
                payload.item_id, payload.pass_number, payload.attempt_number
            )
            if not attempt:
                attempt = _remember_attempt(
                    RunItemAttempt(
                        run_id=run_id,
                        item_id=payload.item_id,
                        pass_number=payload.pass_number,
                        attempt_number=payload.attempt_number,
                        status=payload.status,
                        latency_ms=payload.latency_ms,
                        task_started_at_ms=payload.task_started_at_ms,
                        trace_id=payload.trace_id,
                        trace_url=payload.trace_url,
                        output=attempt_output,
                        error=payload.error,
                        is_last_attempt=payload.is_last_attempt,
                    )
                )
                db.add(attempt)
            else:
                attempt.status = payload.status
                for name in ("latency_ms", "task_started_at_ms", "trace_id", "trace_url"):
                    value = getattr(payload, name)
                    if value is not None:
                        setattr(attempt, name, value)
                if attempt_output is not None:
                    attempt.output = attempt_output
                attempt.error = payload.error
                attempt.is_last_attempt = payload.is_last_attempt
            if payload.is_last_attempt:
                # is_last_attempt is exclusive WITHIN a pass (repeat runs keep
                # one final attempt per pass).
                for (iid, pass_no, attempt_no), other in attempt_cache.items():
                    if (
                        iid == payload.item_id
                        and pass_no == payload.pass_number
                        and attempt_no != payload.attempt_number
                    ):
                        other.is_last_attempt = False
                _record_final_attempt_outcome(payload)

        elif isinstance(payload, MetricScoredPayload):
            mark_run_running(run)
            reduced_numeric = payload.score_numeric
            reduced_observations = 1 if payload.score_numeric is not None else 0
            if run.samples > 1:
                # Repeat runs: record the per-pass score, then reduce
                # run_item_scores to the mean over the passes seen so far —
                # its one-row-per-(item, metric) contract stays intact.
                pass_score = _get_pass_score(
                    payload.item_id, payload.metric_name, payload.pass_number
                )
                if not pass_score:
                    pass_score = RunItemPassScore(
                        run_id=run_id,
                        item_id=payload.item_id,
                        metric_name=payload.metric_name,
                        pass_number=payload.pass_number,
                        score_numeric=payload.score_numeric,
                        label=payload.label,
                        meta=scored_pass_meta(
                            payload.label, _sanitize_for_json(payload.meta)
                        ),
                        explanation=payload.explanation,
                    )
                    _remember_pass_score(pass_score)
                    db.add(pass_score)
                else:
                    pass_score.score_numeric = payload.score_numeric
                    pass_score.label = payload.label
                    pass_score.meta = scored_pass_meta(
                        payload.label, _sanitize_for_json(payload.meta)
                    )
                    pass_score.explanation = payload.explanation
                reduced_numeric, reduced_observations = _reduce_pass_scores(
                    payload.item_id, payload.metric_name
                )
                # A lower-is-better item whose every pass errored has no value.
                if reduced_numeric is None and not errors_left_out(
                    _metric_direction(payload.metric_name)
                ):
                    reduced_numeric = payload.score_numeric

            score = _get_score(payload.item_id, payload.metric_name)
            aggregate_meta = _aggregate_score_meta(
                int(reduced_observations or 0),
                score.meta if score and isinstance(score.meta, dict) else None,
            )
            stored_raw = (
                reduced_numeric
                if run.samples > 1
                else _sanitize_for_json(payload.score_raw)
            )
            stored_meta = (
                aggregate_meta if run.samples > 1 else _sanitize_for_json(payload.meta)
            )
            stored_label = None if run.samples > 1 else payload.label
            stored_explanation = None if run.samples > 1 else payload.explanation
            if not score:
                score = _remember_score(
                    RunItemScore(
                        run_id=run_id,
                        item_id=payload.item_id,
                        metric_name=payload.metric_name,
                        score_numeric=reduced_numeric,
                        score_raw=stored_raw,
                        meta=stored_meta,
                        label=stored_label,
                        explanation=stored_explanation,
                    )
                )
                db.add(score)
            else:
                score.score_numeric = reduced_numeric
                score.score_raw = stored_raw
                score.meta = stored_meta
                score.label = stored_label
                score.explanation = stored_explanation

        elif isinstance(payload, ItemCompletedPayload):
            mark_run_running(run)
            completed_output_cache[(payload.item_id, payload.pass_number)] = (
                _sanitize_for_json(payload.output)
            )
            # Determine task_started_at_ms: prefer explicit value from SDK,
            # fall back to event sent_at minus latency_ms for older SDKs.
            ts_ms = payload.task_started_at_ms
            if ts_ms is None and payload.latency_ms and evt.sent_at:
                try:
                    ts_ms = int(evt.sent_at.timestamp() * 1000 - payload.latency_ms)
                except Exception:
                    logger.debug("Could not derive task start for run %s", run_id, exc_info=True)

            item = _get_item(payload.item_id)
            payload_metadata = (
                dict(payload.item_metadata)
                if isinstance(payload.item_metadata, dict)
                else {}
            )
            if payload.task_metadata and "task_metadata" not in payload_metadata:
                payload_metadata["task_metadata"] = dict(payload.task_metadata)
            if not item:
                md = _build_item_meta(ts_ms, payload.retry_count)
                md.update(payload_metadata)
                item = _remember_item(
                    RunItem(
                        run_id=run_id,
                        item_id=payload.item_id,
                        index=payload.index if payload.index is not None else 0,
                        input={},
                        expected=None,
                        output=_sanitize_for_json(payload.output),
                        error=None,
                        latency_ms=payload.latency_ms,
                        retry_count=payload.retry_count,
                        trace_id=payload.trace_id,
                        trace_url=payload.trace_url,
                        item_metadata=_sanitize_for_json(md),
                    )
                )
                db.add(item)
            else:
                # Update index if it was 0 (placeholder) and we now have the real index
                if item.index == 0 and payload.index is not None and payload.index != 0:
                    item.index = payload.index
                item.output = _sanitize_for_json(payload.output)
                item.error = None
                item.latency_ms = payload.latency_ms
                item.retry_count = payload.retry_count
                item.trace_id = payload.trace_id
                item.trace_url = payload.trace_url
                # Merge metadata into item_metadata
                md = dict(item.item_metadata or {})
                md.update(payload_metadata)
                if ts_ms:
                    md["task_started_at_ms"] = ts_ms
                if payload.retry_count > 0:
                    md["retry_count"] = payload.retry_count
                else:
                    md.pop("retry_count", None)
                if md != (item.item_metadata or {}):
                    item.item_metadata = _sanitize_for_json(md)
            if run.samples > 1:
                _store_pass_completion(payload, ts_ms)
            trace_stats_dirty = True

        elif isinstance(payload, PassCompletedPayload):
            mark_run_running(run)
            # Passes can complete out of order: a pass whose tasks all fail has
            # nothing to score, so it completes while the pass before it is
            # still being scored. Keep each completed pass, and count
            # last_completed_pass (the live "pass j/k") from pass 1 with no gap,
            # so it never moves back and never covers an unscored pass.
            md = dict(run.run_metadata or {})
            done = completed_pass_numbers(md)
            done.add(int(payload.pass_number))
            md["completed_passes"] = sorted(done)
            md["last_completed_pass"] = leading_completed_passes(done)
            md["samples"] = int(payload.samples)
            run.run_metadata = _sanitize_for_json(md)

        elif isinstance(payload, ItemFailedPayload):
            mark_run_running(run)
            item = _get_item(payload.item_id)
            if not item:
                item = _remember_item(
                    RunItem(
                        run_id=run_id,
                        item_id=payload.item_id,
                        index=payload.index if payload.index is not None else 0,
                        input={},
                        expected=None,
                        output=None,
                        error=payload.error,
                        latency_ms=payload.latency_ms,
                        retry_count=payload.retry_count,
                        trace_id=payload.trace_id,
                        trace_url=payload.trace_url,
                        item_metadata=_build_item_meta(
                            payload.task_started_at_ms, payload.retry_count
                        ),
                    )
                )
                db.add(item)
            else:
                # Update index if it was 0 (placeholder) and we now have the real index
                if item.index == 0 and payload.index is not None and payload.index != 0:
                    item.index = payload.index
                item.error = payload.error
                item.latency_ms = payload.latency_ms
                item.retry_count = payload.retry_count
                item.trace_id = payload.trace_id
                item.trace_url = payload.trace_url
                md = dict(item.item_metadata or {})
                if payload.task_started_at_ms:
                    md["task_started_at_ms"] = payload.task_started_at_ms
                if payload.retry_count > 0:
                    md["retry_count"] = payload.retry_count
                else:
                    md.pop("retry_count", None)
                if md != (item.item_metadata or {}):
                    item.item_metadata = _sanitize_for_json(md)
            if run.samples > 1:
                _finish_unfinished_pass(payload)
                _record_failed_pass(payload.item_id, payload.pass_number)
            trace_stats_dirty = True

        elif isinstance(payload, RunCompletedPayload):
            _FINAL_STATUS = {
                "COMPLETED": RunWorkflowStatus.COMPLETED,
                "FAILED": RunWorkflowStatus.FAILED,
                "STOPPED": RunWorkflowStatus.STOPPED,
            }
            mark_run_terminal(
                run,
                _FINAL_STATUS.get(payload.final_status, RunWorkflowStatus.FAILED),
                ended_at=payload.ended_at,
            )
            logger.info("Run %s status -> %s", run_id, payload.final_status)
            # Allow the client to attach final metadata (e.g., langfuse_url) at completion time.
            try:
                md = (
                    payload.summary.get("run_metadata")
                    if isinstance(payload.summary, dict)
                    else None
                )
                if isinstance(md, dict) and md:
                    # Never re-adds the launch token or changes qym_* (plan §11.6).
                    run.run_metadata = _sanitize_for_json(
                        merge_run_metadata(run.run_metadata, md)
                    )
            except Exception:
                logger.warning(
                    "Could not merge final run metadata for run %s", run_id, exc_info=True
                )

            # Bring trace stats up to date with this batch. Incremental, like
            # live batches: earlier batches already maintained the ledger, so
            # completion never re-reads every item and span under the run lock.
            # A run without a ledger yet gets the bounded one-time backfill.
            db.flush()
            try:
                _flush_pending_spans()
                db.flush()  # ensure all spans from this batch are visible
                with db.begin_nested():
                    _refresh_live_trace_stats(
                        db,
                        run,
                        touched_trace_ids=touched_trace_ids,
                        touched_item_ids=touched_item_ids,
                        defer_on_backoff=True,
                    )
            except Exception:
                logger.warning(
                    "Failed to compute trace stats for run %s", run_id, exc_info=True
                )
                _mark_trace_summary_stale()
            # Consumed (or remembered by the stale marker) either way.
            trace_stats_dirty = False
            touched_trace_ids.clear()
            touched_item_ids.clear()

            # Safety net: the summary says how many items the run produced.
            # If fewer item rows made it through the event stream, flag the
            # run so the UI can say "incomplete data" instead of quietly
            # presenting a partial run as the whole thing.
            # Refused events flag the run the same way: new SDKs complete a run
            # whose only losses are refusals and report how many there were.
            db.flush()
            try:
                expected = None
                if isinstance(payload.summary, dict):
                    expected = _int_or_none(payload.summary.get("total_items"))
                    record_reported_rejections(
                        run, payload.summary.get("rejected_events")
                    )
                if expected is None and isinstance(run.run_metadata, dict):
                    expected = _int_or_none(run.run_metadata.get("total_items"))
                _refresh_ingest_flag(db, run, expected)
                ingest_flag_fresh = True
            except Exception:
                logger.warning(
                    "Failed to check ingest completeness for run %s",
                    run_id,
                    exc_info=True,
                )

        elif isinstance(payload, MetadataUpdatePayload):
            mark_run_running(run)
            # Update run metadata mid-flight (e.g., langfuse_url once available)
            current = run.run_metadata if isinstance(run.run_metadata, dict) else {}
            updates = {}
            if payload.langfuse_url:
                updates["langfuse_url"] = payload.langfuse_url
            if payload.langfuse_dataset_id:
                updates["langfuse_dataset_id"] = payload.langfuse_dataset_id
            if payload.langfuse_run_id:
                updates["langfuse_run_id"] = payload.langfuse_run_id
            if payload.extra:
                updates.update(payload.extra)
            if updates:
                run.run_metadata = _sanitize_for_json(
                    merge_run_metadata(current, updates)
                )

        elif isinstance(payload, SpanCompletedPayload):
            mark_run_running(run)
            if payload.span_id not in known_spans:
                known_spans.add(payload.span_id)
                attributes = add_openinference_keys(payload.attributes, payload.name)
                events, links = payload.events, payload.links
                if int(raw.get("__bytes") or 0) > storage.span_max_bytes:
                    attributes = oversized_span_attributes(attributes, int(raw["__bytes"]))
                    events, links = [], []
                    logger.warning(
                        "Span %s for run %s exceeds %d bytes; stored without bulk attributes",
                        payload.span_id, run_id, storage.span_max_bytes,
                    )
                pending_spans.append(
                    dict(
                        run_id=run_id,
                        run_created_at=run.created_at,
                        **span_columns_from_attributes(attributes),
                        trace_id=payload.trace_id,
                        span_id=payload.span_id,
                        parent_span_id=payload.parent_span_id,
                        name=payload.name,
                        kind=payload.kind,
                        start_time_ns=payload.start_time_ns,
                        end_time_ns=payload.end_time_ns,
                        duration_ms=payload.duration_ms,
                        status=payload.status,
                        attributes=_sanitize_for_json(attributes),
                        events=_sanitize_for_json(events),
                        links=_sanitize_for_json(links),
                    )
                )

        applied += 1

    _flush_pending_spans()

    # Late-arriving item events (e.g. a retried batch landing after
    # run_completed was already applied) must keep the incomplete-ingest
    # flag honest — a re-sent run_completed would be deduped by event_id.
    # So must events refused after completion.
    current_md = run.run_metadata if isinstance(run.run_metadata, dict) else {}
    if not ingest_flag_fresh and (
        isinstance(current_md.get(INGEST_INCOMPLETE_KEY), dict)
        or (rejections_recorded and completed_by_client(run))
    ):
        db.flush()
        try:
            _refresh_ingest_flag(db, run)
        except Exception:
            logger.warning(
                "Failed to update ingest completeness for run %s",
                run_id,
                exc_info=True,
            )

    if trace_stats_dirty:
        # One refresh per batch. Wrapped in a savepoint so a stats failure
        # (e.g. pending migration) never rolls back the items and scores.
        db.flush()
        try:
            with db.begin_nested():
                _refresh_live_trace_stats(
                    db,
                    run,
                    touched_trace_ids=touched_trace_ids,
                    touched_item_ids=touched_item_ids,
                    defer_on_backoff=True,
                )
        except Exception as e:
            logger.warning("Live trace aggregation failed for run %s: %s", run_id, e, exc_info=True)
            _mark_trace_summary_stale()

    # Best-run index (plan §4.7): run_completed, or scores arriving after it, on an
    # official run. Writes only once the job is terminal too; the dispatcher's hook
    # covers the other order. It re-aggregates the whole run, so batches that
    # cannot change scores (late spans, heartbeats) skip it.
    if (
        applied
        and run.origin == RunOrigin.OFFICIAL
        and run.status in SCORABLE_RUN_STATUSES
        and any(evt.type not in _SCORE_NEUTRAL_EVENTS for _, evt, _ in accepted)
    ):
        sync_run_scores(db, run)

    db.commit()
    return _ingest_response(
        {
            "applied": applied,
            "skipped": skipped,
            "rejected": len(rejections),
            "rejected_events": rejections,
        }
    )


def _run_live_url(db: Session, run: Run) -> str:
    """The run page URL in the UI: the canonical project URL, or /run/<id> for a run with no project slug (C209)."""
    settings = PlatformSettings()
    project = db.query(Project).filter(Project.id == run.project_id).first()
    if project and project.slug:
        path = f"/projects/{project.slug}/runs/{run.id}"
    else:
        path = f"/run/{run.id}"
    return f"{settings.public_ui_base}{path}"


@router.post("/runs:upload")
async def upload_run(
    file: UploadFile = File(...),
    task: str = Form(...),
    dataset: str = Form(...),
    model: Optional[str] = Form(default=None),
    external_run_id: Optional[str] = Form(default=None),
    datasets: Optional[str] = Form(default=None),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_api_key_principal),
) -> Dict[str, Any]:
    """Upload a saved results file (CSV/JSON/XLSX) and ingest into DB."""
    require_api_key_scope(principal, "runs:write")
    if not principal.project_id:
        raise HTTPException(status_code=403, detail="API key is not bound to a project")
    filename = (file.filename or "").lower()
    entries = _parse_upload_datasets(datasets)
    raw = await read_upload(file)
    if not raw:
        raise HTTPException(status_code=400, detail="Empty upload")
    # Parsing and the ORM writes are synchronous: run them on the threadpool so
    # a large upload cannot stall the event loop (and every other client's
    # heartbeats) for its whole duration.
    return await run_in_threadpool(
        _upload_run_sync,
        raw,
        filename,
        task,
        dataset,
        model,
        external_run_id,
        db,
        principal,
        entries,
    )


def _parse_upload_datasets(text: Optional[str]) -> List[RunDatasetEntry]:
    """The optional ``datasets`` form field: a JSON array of run dataset entries."""
    if not text or not text.strip():
        return []
    try:
        parsed = json.loads(text)
        if not isinstance(parsed, list):
            raise ValueError("datasets must be a JSON array")
        entries = [RunDatasetEntry.model_validate(item) for item in parsed]
    except (ValueError, ValidationError) as exc:
        raise HTTPException(
            status_code=422, detail=f"invalid datasets: {_rejection_reason(exc)}"
        ) from None
    return validate_entries(entries)


# Uploaded rows are flushed and detached in chunks so the identity map stays
# bounded however many rows the file holds.
_UPLOAD_FLUSH_ROWS = 500


def _release_upload_rows(db: Session) -> None:
    db.flush()
    for obj in list(db.identity_map.values()):
        if isinstance(obj, (RunItem, RunItemScore, RunItemPassScore, RunItemAttempt)):
            db.expunge(obj)


def _upload_run_sync(
    raw: bytes,
    filename: str,
    task: str,
    dataset: str,
    model: Optional[str],
    external_run_id: Optional[str],
    db: Session,
    principal: Principal,
    entries: Optional[List[RunDatasetEntry]] = None,
) -> Dict[str, Any]:
    # Create run as completed by default (file upload is post-hoc)
    run = Run(
        project_id=principal.project_id,
        external_run_id=external_run_id,
        created_by_user_id=principal.user.id,
        owner_user_id=principal.user.id,
        task=task,
        dataset=dataset,
        model=model,
        metrics=[],
        run_metadata={},
        run_config={},
        status=RunWorkflowStatus.COMPLETED,
        started_at=utc_now_naive(),
        ended_at=utc_now_naive(),
    )
    db.add(run)
    db.flush()
    if entries and len(entries) >= 2:
        store_run_datasets(db, run, entries)
        run.dataset = dataset[:200]
    db.commit()
    db.refresh(run)

    if filename.endswith(".json"):
        data = json.loads(raw.decode("utf-8"))
        source_run = data.get("run")
        source_snapshot = data.get("snapshot")
        is_platform_snapshot = isinstance(source_run, dict) and isinstance(
            source_snapshot, dict
        )

        if is_platform_snapshot:
            snapshot_rows = (
                source_snapshot.get("rows") or source_snapshot.get("items") or []
            )
            metrics = list(
                source_run.get("metric_names")
                or source_snapshot.get("metric_names")
                or []
            )
            run.external_run_id = (
                external_run_id
                or source_run.get("external_run_id")
                or source_run.get("run_name")
            )
            run.task = str(source_run.get("task_name") or task)
            run.dataset = str(source_run.get("dataset_name") or dataset)
            run.model = source_run.get("model_name") or model
            run.metrics = metrics
            # Uploaded runs are always local; never store a copied launch token.
            run.run_metadata = _sanitize_for_json(
                strip_launch_token(source_run.get("metadata") or {})
            )
            run.run_config = _sanitize_for_json(
                strip_launch_token(source_run.get("config") or {})
            )
            try:
                run.versioning_details = (
                    normalize_versioning_details(
                        strip_launch_token(source_run.get("versioning_details"))
                    )
                    or None
                )
            except ValueError:
                # A post-hoc upload keeps its rows; bad details are left out.
                run.versioning_details = None
            try:
                run.samples = max(1, int(source_run.get("samples") or 1))
            except (TypeError, ValueError):
                run.samples = 1
            if run.samples > 1:
                run.run_config = {**run.run_config, "samples": run.samples}
                run.run_metadata = {
                    **run.run_metadata,
                    "samples": run.samples,
                    "last_completed_pass": source_run.get("last_completed_pass")
                    or run.samples,
                }

            for fallback_index, row in enumerate(snapshot_rows):
                if fallback_index and fallback_index % _UPLOAD_FLUSH_ROWS == 0:
                    _release_upload_rows(db)
                if not isinstance(row, dict):
                    continue
                item_id = str(row.get("item_id") or fallback_index)
                try:
                    item_index = int(row.get("index"))
                except (TypeError, ValueError):
                    item_index = fallback_index
                error = str(row.get("error") or "") or None
                input_value = row.get("input_full", row.get("input"))
                expected_value = row.get("expected_full", row.get("expected"))
                output_value = row.get("output_full", row.get("output"))
                if (
                    error
                    and isinstance(output_value, str)
                    and output_value.startswith("ERROR:")
                ):
                    output_value = None
                try:
                    latency_ms = float(row.get("latency_ms") or 0.0)
                except (TypeError, ValueError):
                    latency_ms = 0.0
                item_metadata = row.get("item_metadata") or {}
                if not isinstance(item_metadata, dict):
                    item_metadata = {}
                db.add(
                    RunItem(
                        run_id=run.id,
                        item_id=item_id,
                        index=item_index,
                        input=input_value,
                        expected=expected_value,
                        output=output_value,
                        error=error,
                        latency_ms=latency_ms,
                        retry_count=int(row.get("retry_count") or 0),
                        trace_id=row.get("trace_id") or None,
                        trace_url=row.get("trace_url") or None,
                        item_metadata=_sanitize_for_json(item_metadata),
                        dataset_position=position_of(item_metadata, run.dataset_count),
                    )
                )

                metric_values = row.get("metric_values") or []
                metric_meta = row.get("metric_meta") or {}
                pass_scores = row.get("pass_scores") or {}
                pass_metric_meta = row.get("pass_metric_meta") or {}
                for metric_index, metric in enumerate(metrics):
                    raw_score = (
                        metric_values[metric_index]
                        if metric_index < len(metric_values)
                        else None
                    )
                    try:
                        score_numeric = (
                            float(raw_score) if raw_score not in (None, "") else None
                        )
                    except (TypeError, ValueError):
                        score_numeric = None
                    stored_meta = metric_meta.get(metric) or {}
                    db.add(
                        RunItemScore(
                            run_id=run.id,
                            item_id=item_id,
                            metric_name=metric,
                            score_numeric=score_numeric,
                            score_raw=raw_score,
                            meta=_sanitize_for_json(stored_meta),
                        )
                    )

                    if run.samples > 1:
                        metric_pass_scores = pass_scores.get(metric) or []
                        metric_pass_meta = pass_metric_meta.get(metric) or []
                        for pass_number in range(1, run.samples + 1):
                            pass_score = (
                                metric_pass_scores[pass_number - 1]
                                if pass_number <= len(metric_pass_scores)
                                else None
                            )
                            pass_meta = (
                                metric_pass_meta[pass_number - 1]
                                if pass_number <= len(metric_pass_meta)
                                else None
                            )
                            if pass_score is None and not pass_meta:
                                continue
                            try:
                                pass_score_numeric = (
                                    float(pass_score)
                                    if pass_score is not None
                                    else None
                                )
                            except (TypeError, ValueError):
                                pass_score_numeric = None
                            db.add(
                                RunItemPassScore(
                                    run_id=run.id,
                                    item_id=item_id,
                                    metric_name=metric,
                                    pass_number=pass_number,
                                    score_numeric=pass_score_numeric,
                                    meta=_sanitize_for_json(pass_meta or {}),
                                )
                            )

                if run.samples > 1:
                    pass_attempts = row.get("pass_attempts") or []
                    for pass_number, attempt in enumerate(pass_attempts, start=1):
                        if not isinstance(attempt, dict):
                            continue
                        attempt_error = str(attempt.get("error") or "") or None
                        attempt_output = attempt.get("output")
                        if (
                            attempt_error
                            and isinstance(attempt_output, str)
                            and attempt_output.startswith("ERROR:")
                        ):
                            attempt_output = None
                        db.add(
                            RunItemAttempt(
                                run_id=run.id,
                                item_id=item_id,
                                pass_number=pass_number,
                                attempt_number=1,
                                status=(
                                    "FAILED"
                                    if attempt_error
                                    or str(attempt.get("status") or "").lower()
                                    in {"error", "failed"}
                                    else "COMPLETED"
                                ),
                                latency_ms=attempt.get("latency_ms"),
                                task_started_at_ms=attempt.get("task_started_at_ms"),
                                trace_id=attempt.get("trace_id") or None,
                                trace_url=attempt.get("trace_url") or None,
                                output=attempt_output,
                                error=attempt_error,
                                is_last_attempt=True,
                            )
                        )
        else:
            metrics = list(data.get("metrics") or [])
            run.metrics = metrics
            run.dataset = str(data.get("dataset_name") or dataset)
            inputs = data.get("inputs") or {}
            metadatas = data.get("metadatas") or {}
            results = data.get("results") or {}
            errors = data.get("errors") or {}
            for idx, (item_id, inp) in enumerate(inputs.items()):
                if idx and idx % _UPLOAD_FLUSH_ROWS == 0:
                    _release_upload_rows(db)
                md = metadatas.get(item_id) or {}
                result = results.get(item_id)
                err = errors.get(item_id)
                if result:
                    out = result.get("output")
                    exp = result.get("expected")
                    latency_ms = float(result.get("time") or 0.0) * 1000.0
                    trace_id = result.get("trace_id")
                    item = RunItem(
                        run_id=run.id,
                        item_id=str(item_id),
                        index=idx,
                        input=inp,
                        expected=exp,
                        output=out,
                        error=None,
                        latency_ms=latency_ms,
                        trace_id=trace_id,
                        trace_url=result.get("trace_url"),
                        item_metadata=md if isinstance(md, dict) else {},
                        dataset_position=position_of(md, run.dataset_count),
                    )
                    db.add(item)
                    scores = result.get("scores") or {}
                    for metric in metrics:
                        value = scores.get(metric)
                        score_numeric = None
                        if isinstance(value, (int, float, bool)):
                            score_numeric = float(value)
                        elif isinstance(value, dict) and isinstance(
                            value.get("score"), (int, float, bool)
                        ):
                            score_numeric = float(value["score"])
                        meta = {}
                        if isinstance(value, dict) and isinstance(
                            value.get("metadata"), dict
                        ):
                            meta = value["metadata"]
                        db.add(
                            RunItemScore(
                                run_id=run.id,
                                item_id=str(item_id),
                                metric_name=str(metric),
                                score_numeric=score_numeric,
                                score_raw=value,
                                meta=meta,
                            )
                        )
                elif err:
                    err_msg = err.get("error") if isinstance(err, dict) else str(err)
                    db.add(
                        RunItem(
                            run_id=run.id,
                            item_id=str(item_id),
                            index=idx,
                            input=inp,
                            expected=None,
                            output=None,
                            error=str(err_msg),
                            latency_ms=None,
                            trace_id=(
                                err.get("trace_id") if isinstance(err, dict) else None
                            ),
                            trace_url=None,
                            item_metadata=md if isinstance(md, dict) else {},
                            dataset_position=position_of(md, run.dataset_count),
                        )
                    )
        db.commit()

    elif filename.endswith(".csv"):
        text = raw.decode("utf-8")
        reader = csv.DictReader(io.StringIO(text))
        fieldnames = list(reader.fieldnames or [])
        metrics = [
            c.replace("_score", "")
            for c in fieldnames
            if c.endswith("_score") and "__meta__" not in c
        ]
        run.metrics = metrics
        rows = list(reader)

        if rows:
            first = rows[0]
            if not run.external_run_id and first.get("run_name"):
                run.external_run_id = first["run_name"]
            if first.get("dataset_name"):
                run.dataset = first["dataset_name"]
            if first.get("run_metadata"):
                try:
                    run.run_metadata = _sanitize_for_json(
                        strip_launch_token(json.loads(first["run_metadata"]))
                    )
                except (json.JSONDecodeError, TypeError):
                    pass
            if first.get("run_config"):
                try:
                    run.run_config = _sanitize_for_json(json.loads(first["run_config"]))
                except (json.JSONDecodeError, TypeError):
                    pass

        def _row_metadata(row: Dict[str, Any]) -> Dict[str, Any]:
            raw_meta = row.get("item_metadata") or ""
            try:
                parsed_meta = json.loads(raw_meta) if raw_meta else {}
            except (json.JSONDecodeError, TypeError):
                parsed_meta = {}
            return parsed_meta if isinstance(parsed_meta, dict) else {}

        def _row_metric_meta(row: Dict[str, Any], metric: str) -> Dict[str, Any]:
            meta: Dict[str, Any] = {}
            for col in fieldnames:
                if not col.startswith(f"{metric}__meta__"):
                    continue
                key = col[len(f"{metric}__meta__") :]
                if key == "json":
                    raw_json = row.get(col, "")
                    if raw_json:
                        try:
                            parsed = json.loads(raw_json)
                            if isinstance(parsed, dict):
                                meta.update(_sanitize_for_json(parsed))
                            else:
                                meta[key] = raw_json
                        except (json.JSONDecodeError, TypeError):
                            meta[key] = raw_json
                else:
                    meta[key] = row.get(col)
            return meta

        def _row_score(
            row: Dict[str, Any], metric: str, is_error: bool
        ) -> Optional[float]:
            if is_error:
                return 0.0
            raw_value = row.get(f"{metric}_score")
            if raw_value in (None, "", "N/A"):
                return None
            try:
                return float(raw_value)
            except (TypeError, ValueError):
                normalized = str(raw_value).strip().lower()
                if normalized in {"true", "yes", "y", "✓"}:
                    return 1.0
                if normalized in {"false", "no", "n", "✗"}:
                    return 0.0
                return None

        def _pass_number(row: Dict[str, Any]) -> int:
            try:
                return max(1, int(float(row.get("pass_number") or 1)))
            except (TypeError, ValueError):
                return 1

        max_pass_number = max((_pass_number(row) for row in rows), default=1)
        is_multi_pass = "pass_number" in fieldnames and max_pass_number > 1

        if is_multi_pass:
            run.samples = max_pass_number
            run.run_config = {
                **(run.run_config if isinstance(run.run_config, dict) else {}),
                "samples": max_pass_number,
            }
            run.run_metadata = {
                **(run.run_metadata if isinstance(run.run_metadata, dict) else {}),
                "last_completed_pass": max_pass_number,
                "samples": max_pass_number,
            }

            items_by_id: Dict[str, RunItem] = {}
            item_latest_pass: Dict[str, int] = {}
            item_indices: Dict[str, int] = {}
            seen_item_passes: set[tuple[str, int]] = set()
            pass_scores: Dict[tuple[str, str], list[float]] = defaultdict(list)

            for row in rows:
                parsed_meta = _row_metadata(row)
                raw_item_id = str(row.get("item_id") or "").strip()
                if raw_item_id:
                    item_id = raw_item_id
                else:
                    fingerprint = build_identity_fingerprint(
                        input_value=row.get("input") or "",
                        expected_value=row.get("expected_output") or "",
                        metadata=parsed_meta,
                    )
                    item_id = f"csv_{fingerprint}"

                pass_number = _pass_number(row)
                item_pass = (item_id, pass_number)
                if item_pass in seen_item_passes:
                    raise HTTPException(
                        status_code=400,
                        detail=(
                            "Duplicate item/pass pair in CSV: "
                            f"item_id={item_id}, pass_number={pass_number}"
                        ),
                    )
                seen_item_passes.add(item_pass)

                output = str(row.get("output") or "")
                is_error = output.startswith("ERROR:") or output.startswith("ERROR ")
                error = output.split(":", 1)[-1].strip() if is_error else None
                try:
                    latency_ms = float(row.get("time") or 0.0) * 1000.0
                except (TypeError, ValueError):
                    latency_ms = 0.0
                raw_started = row.get("task_started_at_ms")
                try:
                    task_started_at_ms = (
                        int(float(raw_started))
                        if raw_started not in (None, "")
                        else None
                    )
                except (TypeError, ValueError):
                    task_started_at_ms = None

                item = items_by_id.get(item_id)
                if item is None:
                    item_indices[item_id] = len(item_indices)
                    item = RunItem(
                        run_id=run.id,
                        item_id=item_id,
                        index=item_indices[item_id],
                        input=row.get("input"),
                        expected=row.get("expected_output"),
                        output=None if is_error else row.get("output"),
                        error=error,
                        item_metadata=parsed_meta,
                        dataset_position=position_of(parsed_meta, run.dataset_count),
                        latency_ms=latency_ms,
                        trace_id=row.get("trace_id") or None,
                        trace_url=None,
                    )
                    items_by_id[item_id] = item
                    item_latest_pass[item_id] = pass_number
                    db.add(item)
                elif pass_number >= item_latest_pass[item_id]:
                    item_latest_pass[item_id] = pass_number
                    item.input = row.get("input")
                    item.expected = row.get("expected_output")
                    if not is_error:
                        item.output = row.get("output")
                    item.error = error
                    item.item_metadata = parsed_meta
                    item.latency_ms = latency_ms
                    item.trace_id = row.get("trace_id") or None

                db.add(
                    RunItemAttempt(
                        run_id=run.id,
                        item_id=item_id,
                        pass_number=pass_number,
                        attempt_number=1,
                        status="FAILED" if is_error else "COMPLETED",
                        latency_ms=latency_ms,
                        task_started_at_ms=task_started_at_ms,
                        trace_id=row.get("trace_id") or None,
                        trace_url=None,
                        output=None if is_error else row.get("output"),
                        error=error,
                        is_last_attempt=True,
                    )
                )

                for metric in metrics:
                    score_numeric = _row_score(row, metric, is_error)
                    metric_meta = _row_metric_meta(row, metric)
                    db.add(
                        RunItemPassScore(
                            run_id=run.id,
                            item_id=item_id,
                            metric_name=metric,
                            pass_number=pass_number,
                            score_numeric=score_numeric,
                            meta=metric_meta,
                        )
                    )
                    if score_numeric is not None:
                        pass_scores[(item_id, metric)].append(score_numeric)

            for item_id in items_by_id:
                for metric in metrics:
                    values = pass_scores.get((item_id, metric), [])
                    reduced = sum(values) / len(values) if values else None
                    db.add(
                        RunItemScore(
                            run_id=run.id,
                            item_id=item_id,
                            metric_name=metric,
                            score_numeric=reduced,
                            score_raw=reduced,
                            meta={
                                "sample_reducer": "mean",
                                "samples_observed": len(values),
                            },
                        )
                    )
        else:
            fingerprint_counts: Dict[str, int] = {}
            imported_item_ids: set[str] = set()
            duplicate_item_id_counts: Dict[str, int] = {}
            for idx, row in enumerate(rows):
                parsed_meta = _row_metadata(row)
                raw_item_id = str(row.get("item_id") or "").strip()
                if raw_item_id and not looks_like_positional_item_id(raw_item_id):
                    item_id = raw_item_id
                else:
                    fingerprint = build_identity_fingerprint(
                        input_value=row.get("input") or "",
                        expected_value=row.get("expected_output") or "",
                        metadata=parsed_meta,
                    )
                    fingerprint_counts[fingerprint] = (
                        fingerprint_counts.get(fingerprint, 0) + 1
                    )
                    item_id = (
                        f"csv_{fingerprint}__{fingerprint_counts[fingerprint]:04d}"
                    )

                # Legacy non-pass CSVs can contain repeated IDs. Preserve the
                # first and disambiguate later rows as separate imported items.
                if item_id in imported_item_ids:
                    duplicate_number = duplicate_item_id_counts.get(item_id, 1) + 1
                    candidate = f"{item_id}__duplicate_{duplicate_number:04d}"
                    while candidate in imported_item_ids:
                        duplicate_number += 1
                        candidate = f"{item_id}__duplicate_{duplicate_number:04d}"
                    duplicate_item_id_counts[item_id] = duplicate_number
                    item_id = candidate
                imported_item_ids.add(item_id)
                output = str(row.get("output") or "")
                is_error = output.startswith("ERROR:") or output.startswith("ERROR ")
                item = RunItem(
                    run_id=run.id,
                    item_id=item_id,
                    index=idx,
                    input=row.get("input"),
                    expected=row.get("expected_output"),
                    output=None if is_error else row.get("output"),
                    error=(output.split(":", 1)[-1].strip() if is_error else None),
                    item_metadata=parsed_meta,
                    dataset_position=position_of(parsed_meta, run.dataset_count),
                    latency_ms=(float(row.get("time") or 0.0) * 1000.0),
                    trace_id=row.get("trace_id") or None,
                    trace_url=None,
                )
                db.add(item)

                for metric in metrics:
                    raw_value = row.get(f"{metric}_score")
                    db.add(
                        RunItemScore(
                            run_id=run.id,
                            item_id=item_id,
                            metric_name=metric,
                            score_numeric=_row_score(row, metric, is_error),
                            score_raw=raw_value,
                            meta=_row_metric_meta(row, metric),
                        )
                    )
        db.commit()
    else:
        raise HTTPException(
            status_code=400, detail="Unsupported file type (use .csv or .json)"
        )

    logger.info(
        "Run %s uploaded from %s file (project=%s)",
        run.id,
        "JSON" if filename.endswith(".json") else "CSV",
        run.project_id,
    )
    return {"run_id": run.id, "live_url": _run_live_url(db, run)}
