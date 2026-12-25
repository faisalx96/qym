"""Queue, resume and store a Viz agent run. All clocks are qym receive times."""

from __future__ import annotations

import hashlib
import struct
import unicodedata
import zlib
from collections import Counter, OrderedDict
from datetime import datetime, timedelta
from functools import lru_cache
from threading import Lock
from typing import Any, Callable, Literal, NamedTuple, Optional

from pydantic import Field
from sqlalchemy import case, delete, func, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.sql import ColumnElement

from qym_platform.auth import Principal
from qym_platform.datetime_utils import to_api_timestamp, utc_now_naive
from qym_platform.db.models import (
    Dataset, DatasetItem, DatasetVersion, DatasetVersionStatus,
    PerformanceTarget, Project, VizAgentChart, VizAgentPage, VizAgentPageTemplate, VizAgentPicture,
    VizAgentReview, VizAgentRun, VizAgentWorker,
)
from qym_platform.permissions import can_view_dataset_items, dataset_access_levels, is_platform_admin
from qym_platform.services import (
    performance_control, performance_targets as targets,
    performance_views, viz_agent_settings as settings, viz_agent_workers as workers,
)
from qym_platform.services.live_ingest import parse_png
from qym_platform.services.performance_ingest import refusal
from qym_platform.services.performance_runs import PerformanceError
from qym_platform.services.performance_views import Access
from qym_platform.settings import PlatformSettings

MAX_QUESTIONS = 2000
RECORDED = "Recorded answers"
FINAL = ("finished", "stopped", "failed")


class StartRun(settings.Values):
    name: Optional[str] = Field(default=None, max_length=200)
    environment_kind: Literal["chat", "recorded"]
    target_id: Optional[str] = Field(default=None, max_length=36)
    dataset_version_id: str = Field(min_length=1, max_length=36)
    asks: settings.Count
    judge: bool
    readings: settings.Count
    confirm_production: bool = False


def visible_runs(db: Session, project_id: str, principal: Principal) -> ColumnElement[bool]:
    """Apply current item permissions to the dataset pinned by each run."""
    scope = VizAgentRun.project_id == project_id
    if is_platform_admin(principal):
        return scope
    protected = db.scalars(select(Dataset).where(
        Dataset.project_id == project_id,
        Dataset.private_test_set.is_(True) | (Dataset.access_mode == "restricted"),
    )).all()
    levels = dataset_access_levels(db, principal, protected)
    hidden = [
        d for d in protected if not can_view_dataset_items(principal, d) or levels[d.id] == "none"
    ]
    if not hidden:
        return scope
    # Match the ID, version, then name precedence of run_item_hidden_reasons.
    ids = [d.id for d in hidden]
    versions = select(DatasetVersion.id).where(DatasetVersion.dataset_id.in_(ids))
    return scope & case(
        (VizAgentRun.dataset_id.is_not(None), VizAgentRun.dataset_id.not_in(ids)),
        (VizAgentRun.dataset_version_id.is_not(None), VizAgentRun.dataset_version_id.not_in(versions)),
        else_=VizAgentRun.dataset_name.not_in({s for d in hidden for s in (d.slug, d.name)}),
    )


def get_run(
    db: Session, project_id: str, run_id: str, *, lock: bool = False,
    scope: Optional[ColumnElement[bool]] = None,
) -> VizAgentRun:
    clause = VizAgentRun.id == run_id
    if run_id.isascii() and run_id.isdigit() and len(run_id) <= 10:
        clause = VizAgentRun.number == int(run_id)
    query = select(VizAgentRun).where(VizAgentRun.project_id == project_id, clause)
    if scope is not None:
        query = query.where(scope)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    row = db.scalar(query)
    if not row:
        raise PerformanceError("run_not_found", 404, "Viz agent run not found")
    return row


def question_key(question: str) -> str:
    normalized = " ".join(unicodedata.normalize("NFKC", question).split())
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]


def _text(value: Any) -> str:
    if isinstance(value, dict):
        value = value.get("question")
    return value.strip() if isinstance(value, str) else ""


class _QuestionIndex(NamedTuple):
    keys: tuple[str, ...]
    positions: dict[str, tuple[int, int]]  # key -> (sequence, dataset row id)


# Only cache identifiers for the pinned published version, never inputs or permissions.
_indexes: OrderedDict[tuple[str, str], _QuestionIndex] = OrderedDict()
_index_lock = Lock()


def _require_worker_dataset(db: Session, run: VizAgentRun) -> None:
    """Workers can only receive project-wide datasets, even with a manager's key."""
    if not run.dataset_version_id:
        raise PerformanceError("dataset_not_published", 409, "The dataset version is missing.")
    selected = performance_views.dataset_version(db, run.project_id, run.dataset_version_id)
    if not selected or selected[0].id != run.dataset_id or performance_views.dataset_refusal(*selected):
        raise PerformanceError("dataset_not_allowed", 403, "This dataset is no longer available.")


def _build_index(db: Session, run: VizAgentRun) -> _QuestionIndex:
    counts: Counter[str] = Counter()
    positions = {}
    query = (
        select(DatasetItem.id, DatasetItem.input)
        .where(DatasetItem.dataset_version_id == run.dataset_version_id, DatasetItem.disabled_at.is_(None))
        .order_by(DatasetItem.index, DatasetItem.id)
        .execution_options(yield_per=500)
    )
    for row_id, value in db.execute(query):
        question = _text(value)
        if not question:
            continue
        if len(positions) == MAX_QUESTIONS:
            raise PerformanceError("too_many_questions", 409, "Choose at most 2,000 questions.")
        base = question_key(question)
        counts[base] += 1
        key = base if counts[base] == 1 else f"{base}-{counts[base]}"
        positions[key] = len(positions) + 1, row_id
    return _QuestionIndex(tuple(positions), positions)


def _remember_index(run: VizAgentRun, index: _QuestionIndex) -> None:
    with _index_lock:
        _indexes[run.id, run.dataset_version_id] = index
        if len(_indexes) > 8:
            _indexes.popitem(last=False)


def _index(db: Session, run: VizAgentRun) -> _QuestionIndex:
    _require_worker_dataset(db, run)
    with _index_lock:
        index = _indexes.get((run.id, run.dataset_version_id))
    if index is None:
        index = _build_index(db, run)
        _remember_index(run, index)
    return index


def questions(db: Session, run: VizAgentRun, after: int, limit: int) -> dict:
    index = _index(db, run)
    end = after + limit
    keys = index.keys[after:end]
    ids = [index.positions[key][1] for key in keys]
    rows = {row.id: row for row in db.execute(select(
        DatasetItem.id, DatasetItem.item_id, DatasetItem.input, DatasetItem.expected_output,
        DatasetItem.item_metadata, performance_views.item_kind().label("runner_tier"),
    ).where(
        DatasetItem.dataset_version_id == run.dataset_version_id, DatasetItem.disabled_at.is_(None),
        DatasetItem.id.in_(ids),
    ))}
    if len(rows) != len(keys):
        raise PerformanceError("dataset_not_allowed", 403, "This dataset is no longer available.")
    items = []
    for key in keys:
        seq, row_id = index.positions[key]
        row = rows[row_id]
        metadata = row.item_metadata or {}
        if row.runner_tier is not None:
            metadata = {**metadata, "tier": row.runner_tier}
        items.append({
            "question_key": key, "seq": seq, "item_id": row.item_id, "question": _text(row.input),
            "expected_output": row.expected_output, "metadata": metadata,
        })
    return {"items": items, "next_after": end if end < len(index.keys) else None}


def _question(db: Session, run: VizAgentRun, key: str) -> tuple[int, DatasetItem]:
    index = _index(db, run)
    if key in index.positions:
        seq, row_id = index.positions[key]
        row = db.scalar(select(DatasetItem).where(
            DatasetItem.dataset_version_id == run.dataset_version_id,
            DatasetItem.id == row_id, DatasetItem.disabled_at.is_(None),
        ))
        if row:
            return seq, row
    raise PerformanceError("question_not_found", 404, "Question not found")


def _environment(
    db: Session, project_id: str, body: StartRun, worker: VizAgentWorker,
    access: Access, now: datetime,
) -> tuple[dict, Optional[int]]:
    if body.environment_kind == "recorded":
        if not worker.info.get("recorded_questions"):
            raise PerformanceError("recorded_not_available", 409, "No recorded answers are available.")
        return {"name": RECORDED, "is_production": False}, None
    if not PlatformSettings().performance_enabled or not body.target_id:
        raise PerformanceError("environment_no_sign_in", 409, "Choose an available environment.")
    target = targets.get_target(db, project_id, body.target_id, lock=True)
    if target.kind != "chat" or target.archived_at:
        raise targets.target_not_found()
    if target.is_production:
        if not access.can_manage:
            raise PerformanceError("forbidden", 403, "Only a manager can start a production run.")
        if not body.confirm_production:
            raise PerformanceError("confirm_production", 409, "Confirm the production run first.")
    if not targets.sign_in_ready(target, now):
        raise PerformanceError("environment_no_sign_in", 409, "Sign in to the environment first.")
    if targets.active_run(db, target_id=target.id, now=now):
        raise PerformanceError("load_test_running", 409, "A load test is running here.")
    generation = next(t.generation for t in target.tokens if t.name == targets.REFRESH_TOKEN)
    _, auth_server, _, cookie = targets.sign_in_route(target.base_url, target.auth_path, target.settings)
    return {
        "name": target.name, "is_production": target.is_production,
        "auth_server": auth_server, "refresh_cookie_name": cookie,
        "base_url": target.base_url, "chat_path": target.chat_path, "auth_path": target.auth_path,
    }, generation


def start(
    db: Session, project: Project, user_id: str, access: Access, body: StartRun, now: datetime
) -> VizAgentRun:
    workers.lock_project(db, project.id)
    worker = workers.find(db, project.id, lock=True)
    conflict = PerformanceError("run_active", 409, "A run is already in progress.")
    if workers.active_run(db, project.id):
        raise conflict
    card = workers.card(db, project.id, access, now)
    if not card["key"] or card["key_mismatch"]:
        raise PerformanceError("no_worker_key", 409, "Choose the key the worker uses.")
    if not worker or card["state"] != "connected":
        raise PerformanceError("worker_not_connected", 409, "The worker is not connected.")
    selected = performance_views.dataset_version(db, project.id, body.dataset_version_id)
    if not selected or performance_views.dataset_refusal(*selected):
        raise PerformanceError("dataset_not_published", 409, "Choose a published project dataset.")
    dataset, version = selected
    environment, generation = _environment(db, project.id, body, worker, access, now)
    latest = settings.current(db, project.id)
    values = settings.stored_values(latest.values) if latest else settings.defaults()
    if body.judge and not settings.judge_ready(db, project.id, values):
        raise PerformanceError(
            "no_judge_connection", 409, "Choose a connection and at least one model for the judge."
        )
    # The locked project worker survives re-registration and run retention.
    last = worker.info.get("last_run_number") or db.scalar(select(func.max(VizAgentRun.number)).where(
        VizAgentRun.project_id == project.id
    )) or 0
    number = last + 1
    run = VizAgentRun(
        project_id=project.id, worker_id=worker.id, number=number,
        name=body.name or f"Run {number}", status="queued",
        target_id=body.target_id if body.environment_kind == "chat" else None,
        environment_kind=body.environment_kind, environment=environment,
        credential_generation=generation, dataset_id=dataset.id,
        dataset_version_id=version.id, dataset_name=dataset.name, dataset_version=version.version,
        asks=body.asks, readings=body.readings, judge_enabled=body.judge,
        settings=values, requested_by_user_id=user_id, requested_at=now,
    )
    index = _build_index(db, run)
    run.questions_total = len(index.keys)
    if not run.questions_total:
        raise PerformanceError("dataset_empty", 409, "This dataset has no questions.")
    workers.check_public_data(db, project.id, run.name)
    if not latest:
        latest = settings.save(
            db, project.id, settings.SaveSettings(values=values, based_on=0), user_id, now
        )
    worker.info = {**worker.info, "last_run_number": number}
    run.settings_version = latest.version
    db.add(run)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise conflict from None
    _remember_index(run, index)
    return run


def silent(db: Session, run: VizAgentRun, now: datetime, seconds: int) -> bool:
    if run.status in FINAL:
        return False
    last = run.last_report_at or run.claimed_at or run.requested_at
    if run.status == "queued" and run.worker_id:
        worker = db.get(VizAgentWorker, run.worker_id)
        if worker and worker.last_heartbeat_at:
            last = max(last, worker.last_heartbeat_at)
    return now - last >= timedelta(seconds=seconds)


def stop(db: Session, project_id: str, run_id: str, principal: Principal, now: datetime) -> VizAgentRun:
    workers.lock_project(db, project_id)
    run = get_run(db, project_id, run_id, lock=True, scope=visible_runs(db, project_id, principal))
    if run.status in FINAL:
        return run
    if not run.stop_requested_at:
        run.stop_requested_at, run.stop_requested_by_user_id = now, principal.user.id
    if run.status == "queued" or silent(db, run, now, PlatformSettings().viz_agent_stale_after_seconds):
        run.status, run.finished_at = "stopped", now
        run.token_needed = None
    else:
        run.status = "stopping"
    db.flush()
    return run


def _target(db: Session, run: VizAgentRun) -> Optional[PerformanceTarget]:
    """Never give a changed destination's new credentials to the old address."""
    if run.environment_kind != "chat":
        return None
    if not PlatformSettings().performance_enabled or not run.target_id:
        raise refusal("tokens_not_disclosed")
    target = targets.hold_target(db, run.target_id)
    pinned = run.environment
    if (not target or target.project_id != run.project_id or target.kind != "chat"
            or target.archived_at or target.chat_path != pinned.get("chat_path")
            or target.is_production != pinned.get("is_production")
            or targets.sign_in_route(target.base_url, target.auth_path, target.settings)
            != targets.sign_in_route(pinned.get("base_url", ""), pinned.get("auth_path"), pinned)):
        raise refusal("tokens_not_disclosed")
    return target


def tokens(db: Session, run: VizAgentRun) -> dict:
    result = {"refresh_token": None, "access_token": None}
    target = _target(db, run)
    if target:
        for token in performance_control._resolved_tokens(db, target.id):
            if token["name"] in result:
                result[token["name"]] = {"value": token["value"], "version": token["version"]}
    return result


def rotate_token(
    db: Session, run: VizAgentRun, name: str, value: str, previous_version: int, now: datetime
) -> dict:
    """Use the shared target writer. The load-test writer also emits a runner event."""
    target = _target(db, run)
    if not target:
        raise refusal("tokens_not_disclosed")
    row = targets.hold_token(db, target.id, name)
    if row and row.version == previous_version + 1:
        current = tokens(db, run)[name]
        if current and current["value"] == value:
            return {"name": name, "version": row.version}
    if not row or row.version != previous_version:
        raise refusal("token_version_conflict")
    saved = targets.save_token(
        db, target=target, name=name, value=value, expires_at=None, user=None,
        now=now, action="viz_agent.token.rotated",
    )
    return {"name": name, "version": saved.version}


def claim(db: Session, worker: VizAgentWorker, run: VizAgentRun, now: datetime) -> dict:
    if run.status in FINAL:
        raise refusal("run_not_queued")
    if not run.stop_requested_at:
        _require_worker_dataset(db, run)
    # A replacement can also acknowledge a pending stop. Never clear the
    # request or turn a stopping run back into a running one.
    if run.claim_instance_id != worker.instance_id:
        run.claim_instance_id = worker.instance_id
        run.claimed_at = run.last_report_at = now
        run.started_at = run.started_at or now
        run.progress_seq = -1
        if run.status == "queued":
            run.status = "running"
    saved = []
    if not run.stop_requested_at:
        saved = db.execute(
            select(VizAgentChart.question_key, VizAgentChart.ask, VizAgentChart.tool_key)
            .outerjoin(VizAgentPicture, VizAgentPicture.chart_id == VizAgentChart.id)
            .where(
                VizAgentChart.run_id == run.id,
                ~VizAgentChart.delivered | (func.coalesce(VizAgentChart.failure, "") != "")
                | VizAgentPicture.chart_id.is_not(None),
            )
            .order_by(VizAgentChart.seq, VizAgentChart.ask, VizAgentChart.tool_key)
        ).mappings()
    return {
        "run": {
            "id": run.id, "number": run.number, "asks": run.asks,
            "judge_enabled": run.judge_enabled, "readings": run.readings,
            "settings": settings.pinned_values(run.settings),
            "environment": {"kind": run.environment_kind, "id": run.target_id, **run.environment},
        },
        "tokens": (
            {"refresh_token": None, "access_token": None}
            if run.stop_requested_at else tokens(db, run)
        ),
        "saved": [dict(row) for row in saved],
    }


def _merged_tools(run: VizAgentRun, reported: list[dict]) -> list[dict]:
    """Retain previously seen tools across partial progress reports and restarts."""
    if not reported:
        return run.tools
    known = {t["key"]: t for t in run.tools}
    merged = {}
    for tool in reported:
        key = tool["key"]
        old = known.get(key) or {}
        versions = dict.fromkeys(
            v for v in [*old.get("versions", []), old.get("version"),
                        *tool.get("versions", []), tool.get("version")] if v
        )
        merged[key] = {
            "key": key, "name": tool.get("name") or old.get("name") or key,
            "version": tool.get("version") or old.get("version"), "versions": list(versions),
        }
    if len(known.keys() | merged.keys()) > 2:
        raise PerformanceError("too_many_tools", 422, "A run can have at most two tools.")
    return list((known | merged).values())


def _set_tools(db: Session, run: VizAgentRun, tools: list) -> None:
    if run.tools and len(tools) > len(run.tools):
        # Earlier reviews were for a single tool, before a comparison was possible.
        db.execute(delete(VizAgentReview).where(VizAgentReview.run_id == run.id))
    run.tools = tools


def progress(db: Session, run: VizAgentRun, body: Any, now: datetime) -> dict:
    stopped = bool(run.stop_requested_at)
    if body.seq <= run.progress_seq:
        return {"status": run.status, "stop_requested": stopped}
    if run.status in FINAL:
        raise refusal("run_finished")
    if body.status == "stopping" and not stopped:
        raise refusal("invalid_transition")
    if body.status == "waiting_for_token" and run.environment_kind != "chat":
        raise refusal("invalid_transition")
    if body.questions_done > run.questions_total:
        raise PerformanceError("invalid_progress", 422, "Too many completed questions.")
    reported = body.model_dump(include={
        "step", "questions_done", "charts_done", "charts_total", "seconds_left", "warnings"
    })
    for field in ("questions_done", "charts_done"):
        if field not in body.model_fields_set and field in run.progress:
            reported[field] = run.progress[field]
    tools = _merged_tools(run, [t.model_dump() for t in body.tools])
    # Tools only accumulate. A chart can reveal another tool between reports,
    # making questions counted against the old set incomplete.
    previous_tools = run.progress.get("question_tool_count", len(run.tools))
    reported["question_tool_count"] = (
        len(tools) if "questions_done" in body.model_fields_set else previous_tools
    )
    if reported["charts_total"] is None:
        reported["charts_total"] = run.progress.get("charts_total")
    if (
        reported["charts_done"] < run.progress.get("charts_done", 0)
        or (reported["charts_total"] or 0) < (run.progress.get("charts_total") or 0)
        or (reported["questions_done"] < run.progress.get("questions_done", 0)
            and len(tools) <= previous_tools)
    ):
        raise refusal("counters_must_not_decrease")
    _set_tools(db, run, tools)
    status = body.status
    if stopped:
        status = "stopped" if status in FINAL else "stopping"
    run.status_reason = body.reason
    run.error = body.error
    if status in ("finished", "failed") and not db.scalar(
        select(VizAgentChart.id).where(VizAgentChart.run_id == run.id).limit(1)
    ):
        status = "failed"
        run.status_reason = run.status_reason or "no_charts"
        run.error = run.error or "No tool returned a chart."
    run.status = status
    run.progress_seq = body.seq
    run.last_report_at = now
    run.progress = reported
    run.token_needed = None
    if status == "waiting_for_token":
        run.token_needed = body.token_needed or targets.REFRESH_TOKEN
    if status in FINAL:
        run.finished_at = now
    for field in ("seconds_per_ask", "seconds_per_chart", "judge_model"):
        if getattr(body, field) is not None:
            setattr(run, field, getattr(body, field))
    return {"status": status, "stop_requested": stopped}


def _chart(
    db: Session, run: VizAgentRun, question_key: str, ask: int, tool_key: str
) -> Optional[VizAgentChart]:
    if not 1 <= ask <= run.asks:
        raise PerformanceError("invalid_ask", 422, "Ask number is out of range.")
    return db.scalar(select(VizAgentChart).where(
        VizAgentChart.run_id == run.id, VizAgentChart.question_key == question_key,
        VizAgentChart.ask == ask, VizAgentChart.tool_key == tool_key,
    ))


def save_chart(
    db: Session, run: VizAgentRun, key: str, ask: int, tool: str, body: Any, now: datetime
) -> dict:
    # The worker/run locks are held from the instance check through this upsert.
    chart = _chart(db, run, key, ask, tool)
    if not chart:
        seq, row = _question(db, run, key)
        metadata = row.item_metadata or {}
        group, asked = metadata.get("group"), metadata.get("chart_asked")
        chart = VizAgentChart(
            run_id=run.id, question_key=key, ask=ask, tool_key=tool,
            seq=seq, item_id=row.item_id, question=_text(row.input),
            group=group[:60] if isinstance(group, str) else None,
            asked_type=asked[:60] if isinstance(asked, str) else None, created_at=now,
        )
        db.add(chart)
    # Preserve the baseline for a run whose last count predates question_tool_count.
    if run.progress.get("questions_done") and "question_tool_count" not in run.progress:
        run.progress = {**run.progress, "question_tool_count": len(run.tools)}
    _set_tools(db, run, _merged_tools(run, [{"key": tool, "version": body.tool_version}]))
    values = body.model_dump()
    run.last_report_at = now
    if chart.id:
        if all(getattr(chart, k) == v for k, v in values.items()):
            return {"chart_id": chart.id}
        db.execute(delete(VizAgentPicture).where(VizAgentPicture.chart_id == chart.id))
        db.execute(delete(VizAgentPage).where(VizAgentPage.chart_id == chart.id))
        db.execute(delete(VizAgentReview).where(
            VizAgentReview.run_id == run.id, VizAgentReview.question_key == key
        ))
    for name, value in values.items():
        setattr(chart, name, value)
    chart.updated_at = max(now, chart.updated_at + timedelta(microseconds=1)) if chart.id else now
    db.flush()
    return {"chart_id": chart.id}


def _png_size(data: bytes) -> tuple[int, int]:
    size = parse_png(data)
    pos, has_data = 8, False
    while pos + 12 <= len(data):
        length, kind = struct.unpack_from(">I4s", data, pos)
        end = pos + length + 8
        if end + 4 > len(data) or zlib.crc32(data[pos + 4:end]) != int.from_bytes(
            data[end:end + 4], "big"
        ):
            break
        pos = end + 4
        if kind == b"IDAT" and length:
            has_data = True
        if kind == b"IEND" and not length and has_data and pos == len(data):
            return size
    raise ValueError("Invalid PNG")


def _webp_size(data: bytes) -> tuple[int, int]:
    if (data[:4] != b"RIFF" or data[8:12] != b"WEBP"
            or int.from_bytes(data[4:8], "little") + 8 != len(data)):
        raise ValueError("Invalid WebP")
    pos, canvas, size = 12, None, None
    while pos + 8 <= len(data):
        kind, length = struct.unpack_from("<4sI", data, pos)
        chunk = data[pos + 8:pos + 8 + length]
        pos += 8 + length + length % 2
        if len(chunk) != length:
            break
        if kind == b"VP8X" and length == 10:
            canvas = (1 + int.from_bytes(chunk[4:7], "little"),
                      1 + int.from_bytes(chunk[7:10], "little"))
        elif kind == b"VP8 " and length > 10 and chunk[3:6] == b"\x9d\x01\x2a":
            width, height = struct.unpack_from("<HH", chunk, 6)
            size = (width & 0x3FFF, height & 0x3FFF)
        elif kind == b"VP8L" and length > 5 and chunk[0] == 0x2F:
            bits = int.from_bytes(chunk[1:5], "little")
            size = (1 + (bits & 0x3FFF), 1 + ((bits >> 14) & 0x3FFF))
    if pos != len(data) or not size or (canvas and size != canvas):
        raise ValueError("Invalid WebP")
    return size


def delivered_chart(
    db: Session, run: VizAgentRun, key: str, ask: int, tool: str,
) -> VizAgentChart:
    chart = _chart(db, run, key, ask, tool)
    if not chart or not chart.delivered:
        raise PerformanceError("chart_not_found", 404, "Chart not found")
    return chart


def save_picture(
    db: Session, run: VizAgentRun, key: str, ask: int, tool: str, data: bytes,
    content_type: str, width: int, height: int, now: datetime,
) -> None:
    reader = {"image/png": _png_size, "image/webp": _webp_size}.get(content_type)
    if not reader:
        raise PerformanceError("picture_type", 415, "Send a PNG or WebP picture.")
    if len(data) > PlatformSettings().viz_agent_picture_max_bytes:
        raise PerformanceError("picture_too_large", 413, "The picture is too large.")
    try:
        dimensions = reader(data)
    except ValueError:
        raise PerformanceError("invalid_picture", 422, "The picture is invalid.") from None
    if dimensions != (width, height) or not (0 < width <= 16384 and 0 < height <= 16384):
        raise PerformanceError("picture_size", 422, "Check the picture width and height.")
    chart = delivered_chart(db, run, key, ask, tool)
    picture = db.get(VizAgentPicture, chart.id)
    if not picture:
        picture = VizAgentPicture(chart_id=chart.id)
        db.add(picture)
    picture.content_type = content_type
    picture.image, picture.byte_size = data, len(data)
    picture.width, picture.height = width, height
    picture.sha256 = hashlib.sha256(data).hexdigest()
    picture.received_at = run.last_report_at = now


def picture(db: Session, project_id: str, chart_id: str, principal: Principal) -> VizAgentPicture:
    row = db.scalar(
        select(VizAgentPicture).join(VizAgentChart).join(VizAgentRun)
        .where(visible_runs(db, project_id, principal), VizAgentPicture.chart_id == chart_id,
               VizAgentChart.delivered.is_(True))
    )
    if not row:
        raise PerformanceError("picture_not_found", 404, "Picture not found")
    return row


def _delete_runs(db: Session, ids: list[str]) -> None:
    # SQLite connections may not have foreign keys enabled.
    chart_ids = select(VizAgentChart.id).where(VizAgentChart.run_id.in_(ids))
    db.execute(delete(VizAgentPicture).where(VizAgentPicture.chart_id.in_(chart_ids)))
    db.execute(delete(VizAgentPage).where(VizAgentPage.chart_id.in_(chart_ids)))
    db.execute(delete(VizAgentReview).where(VizAgentReview.run_id.in_(ids)))
    db.execute(delete(VizAgentChart).where(VizAgentChart.run_id.in_(ids)))
    db.execute(delete(VizAgentRun).where(VizAgentRun.id.in_(ids)))


def delete_project_rows(db: Session, project_id: str) -> None:
    """Remove this project's Viz agent rows before its datasets and targets."""
    from qym_platform.db.models import VizAgentSettings

    runs = select(VizAgentRun.id).where(VizAgentRun.project_id == project_id)
    while ids := db.scalars(runs.limit(50).with_for_update()).all():
        _delete_runs(db, ids)
    for model in (VizAgentPageTemplate, VizAgentSettings, VizAgentWorker):
        db.execute(delete(model).where(model.project_id == project_id))


def purge_viz_agent(factory: Callable[[], Session], *, now: datetime) -> None:
    """Delete pictures and completed runs in batches. Silent runs remain resumable."""
    config = PlatformSettings()
    if not config.viz_agent_enabled:
        # Neither workers nor users can finish these runs while the routes are off.
        with factory() as db:
            db.execute(update(VizAgentRun).where(VizAgentRun.status.in_(workers.ACTIVE)).values(
                status="stopped", status_reason="viz_agent_disabled", finished_at=now,
                error="Viz agent was switched off.", token_needed=None,
                stop_requested_at=func.coalesce(VizAgentRun.stop_requested_at, now),
            ))
            db.commit()
        return
    pictures = select(VizAgentPicture.chart_id).where(
        VizAgentPicture.received_at < now - timedelta(days=config.viz_agent_picture_retention_days),
        VizAgentPicture.chart_id.in_(
            select(VizAgentChart.id).join(VizAgentRun).where(VizAgentRun.status.in_(FINAL))
        ),
    )
    runs = select(VizAgentRun.id).where(
        VizAgentRun.status.in_(FINAL),
        VizAgentRun.finished_at < now - timedelta(days=config.viz_agent_retention_days),
    )
    with factory() as db:
        while ids := db.scalars(pictures.limit(100).with_for_update(skip_locked=True)).all():
            db.execute(delete(VizAgentPicture).where(VizAgentPicture.chart_id.in_(ids)))
            db.commit()
        while ids := db.scalars(runs.limit(50).with_for_update(skip_locked=True)).all():
            # Seed counters for projects that predate persistent run numbers.
            projects = select(VizAgentRun.project_id).where(VizAgentRun.id.in_(ids))
            for worker in db.scalars(select(VizAgentWorker).where(
                VizAgentWorker.project_id.in_(projects)
            ).order_by(VizAgentWorker.id).with_for_update()):
                if not worker.info.get("last_run_number"):
                    last = db.scalar(select(func.max(VizAgentRun.number)).where(
                        VizAgentRun.project_id == worker.project_id
                    ))
                    worker.info = {**worker.info, "last_run_number": last}
            _delete_runs(db, ids)
            db.commit()


def _versions(db: Session, project_id: str, dataset_ids: set) -> dict:
    if not dataset_ids:
        return {}
    rows = db.execute(
        select(DatasetVersion.dataset_id, DatasetVersion.id, DatasetVersion.version)
        .join(Dataset)
        .where(
            Dataset.project_id == project_id, Dataset.id.in_(dataset_ids),
            Dataset.deleted_at.is_(None), Dataset.private_test_set.is_(False),
            Dataset.access_mode != "restricted",
            DatasetVersion.status == DatasetVersionStatus.PUBLISHED,
        )
        .order_by(DatasetVersion.published_at.desc().nulls_last(), DatasetVersion.created_at.desc())
    )
    versions = {}
    for dataset_id, version_id, version in rows:
        versions.setdefault(dataset_id, []).append({"version_id": version_id, "version": version})
    return versions


def run_summary(
    db: Session, run: VizAgentRun, access: Access, now: Optional[datetime] = None,
    *, names: Optional[dict] = None, versions: Optional[dict] = None, outcome: Optional[tuple] = None,
) -> dict:
    from qym_platform.services import viz_agent_results

    if names is None:
        names = targets.user_names(db, [run.requested_by_user_id])
    if versions is None:
        versions = _versions(db, run.project_id, {run.dataset_id})
    published = versions.get(run.dataset_id, [])
    newer = None
    if published and any(v["version_id"] == run.dataset_version_id for v in published[1:]):
        newer = published[0]
    result, people = outcome or viz_agent_results.run_result(db, run)
    author = names.get(run.requested_by_user_id)
    active = run.status in workers.ACTIVE
    disconnected = active and silent(
        db, run, now or utc_now_naive(), PlatformSettings().viz_agent_worker_fresh_seconds
    )
    return {
        "id": run.id, "number": run.number, "name": run.name, "status": run.status,
        "status_reason": run.status_reason, "error": run.error,
        "token_needed": run.token_needed if run.status == "waiting_for_token" else None,
        "environment": {
            "kind": run.environment_kind, "id": run.target_id, "name": run.environment["name"],
            "is_production": bool(run.environment.get("is_production")),
        },
        "dataset": {
            "id": run.dataset_id, "name": run.dataset_name, "version_id": run.dataset_version_id,
            "version": run.dataset_version, "newer": newer,
        },
        "questions_total": run.questions_total, "asks": run.asks,
        "tools": viz_agent_results._tools(run),
        "judge": {"enabled": run.judge_enabled, "model": run.judge_model, "readings": run.readings},
        "settings_version": run.settings_version,
        "requested_by": {"id": run.requested_by_user_id, "name": author} if author else None,
        "requested_at": to_api_timestamp(run.requested_at),
        "started_at": to_api_timestamp(run.started_at), "finished_at": to_api_timestamp(run.finished_at),
        "progress": {
            "step": run.progress.get("step", ""), "questions_done": run.progress.get("questions_done", 0),
            "charts_done": run.progress.get("charts_done", 0), "charts_total": run.progress.get("charts_total"),
            "seconds_left": run.progress.get("seconds_left"), "warnings": run.progress.get("warnings", []),
        },
        "worker_silent": disconnected, "result": result, "people": people,
        "can": {"stop": access.writer and active, "review": access.can_start},
    }


def history(
    db: Session, project_id: str, access: Access, page: int, page_size: int, environment: Optional[str],
    principal: Principal,
) -> dict:
    from qym_platform.services import viz_agent_results

    name = VizAgentRun.environment["name"].as_string()
    scoped = visible_runs(db, project_id, principal)
    environments = db.scalars(select(name).where(scoped).distinct().order_by(name)).all()
    query = select(VizAgentRun).where(scoped)
    if environment:
        query = query.where(name == environment)
    total = db.scalar(query.with_only_columns(func.count(VizAgentRun.id)))
    rows = db.scalars(query.order_by(VizAgentRun.number.desc())
                      .offset((page - 1) * page_size).limit(page_size)).all()
    names = targets.user_names(db, [row.requested_by_user_id for row in rows])
    versions = _versions(db, project_id, {row.dataset_id for row in rows})
    results = viz_agent_results.history_results(db, rows)
    return {
        "items": [
            run_summary(db, row, access, names=names, versions=versions, outcome=results[row.id])
            for row in rows
        ],
        "total": total, "environments": environments,
    }


def home(db: Session, project_id: str, access: Access, now: datetime, principal: Principal) -> dict:
    run = db.scalar(select(VizAgentRun).where(
        visible_runs(db, project_id, principal), VizAgentRun.status.in_(workers.ACTIVE)
    ))
    return {
        "worker": workers.card(db, project_id, access, now),
        "active": run_summary(db, run, access, now) if run else None,
        "can": {"start": access.can_start, "manage": access.can_manage},
    }


@lru_cache(maxsize=32)
def _count_cache(project_id: str) -> tuple:
    # Keep only revision markers and counts, never inputs or access decisions.
    return Lock(), {}


def _question_counts(db: Session, project_id: str, versions: list[DatasetVersion]) -> dict:
    drafts = [v.id for v in versions if v.status == DatasetVersionStatus.DRAFT]
    # Published versions are immutable. A draft item may change independently
    # of the version row, so check its revision without fetching any JSON.
    changes = {}
    if drafts:
        changes = {key: (count, latest) for key, count, latest in db.execute(
            select(DatasetItem.dataset_version_id, func.count(), func.max(DatasetItem.updated_at))
            .where(DatasetItem.dataset_version_id.in_(drafts))
            .group_by(DatasetItem.dataset_version_id)
        )}
    revisions = {v.id: (v.status, v.updated_at, v.content_hash, changes.get(v.id)) for v in versions}
    lock, cache = _count_cache(project_id)
    with lock:
        missing = [key for key, rev in revisions.items() if key not in cache or cache[key][0] != rev]
        if missing:
            inputs = (
                select(DatasetItem.dataset_version_id, DatasetItem.input)
                .where(DatasetItem.disabled_at.is_(None), DatasetItem.dataset_version_id.in_(missing))
                .execution_options(yield_per=500)
            )
            counts = Counter(key for key, value in db.execute(inputs) if _text(value))
            for key in missing:
                cache[key] = revisions[key], counts[key]
        for key in cache.keys() - revisions.keys():
            del cache[key]
        return {key: value[1] for key, value in cache.items()}


def _datasets(db: Session, project_id: str) -> list:
    rows = db.execute(
        select(Dataset.id, Dataset.name, DatasetVersion)
        .join(DatasetVersion, DatasetVersion.dataset_id == Dataset.id)
        .where(
            Dataset.project_id == project_id, Dataset.deleted_at.is_(None),
            Dataset.private_test_set.is_(False), Dataset.access_mode != "restricted",
            DatasetVersion.status.in_([DatasetVersionStatus.DRAFT, DatasetVersionStatus.PUBLISHED]),
        )
        .order_by(func.lower(Dataset.name), Dataset.id, DatasetVersion.created_at.desc())
    ).all()
    counts = _question_counts(db, project_id, [v for _, _, v in rows])
    names = targets.user_names(db, (v.published_by_user_id or v.created_by_user_id for _, _, v in rows))
    datasets = {}
    for dataset_id, name, version in rows:
        entry = datasets.setdefault(dataset_id, {"id": dataset_id, "name": name, "versions": []})
        entry["versions"].append({
            "id": version.id, "version": version.version, "status": version.status.value,
            "questions": counts.get(version.id, 0), "updated_at": to_api_timestamp(version.updated_at),
            "updated_by": names.get(version.published_by_user_id or version.created_by_user_id),
            "note": version.description,
        })
    return list(datasets.values())


def _speed(db: Session, project_id: str) -> dict:
    rows = db.execute(
        select(VizAgentRun.seconds_per_ask, VizAgentRun.seconds_per_chart,
               VizAgentRun.readings, VizAgentRun.judge_enabled)
        .where(VizAgentRun.project_id == project_id, VizAgentRun.status == "finished")
        .order_by(VizAgentRun.number.desc()).limit(10)
    ).all()
    asks = [ask for ask, _, _, _ in rows if ask and ask > 0]
    readings = [chart / count for _, chart, count, enabled in rows if chart and enabled]
    return {
        "seconds_per_ask": sum(asks) / len(asks) if asks else 30,
        "seconds_per_reading": sum(readings) / len(readings) if readings else 15,
        "measured": bool(asks or readings),
    }


def setup(db: Session, project_id: str, access: Access, now: datetime, principal: Principal) -> dict:
    active = db.execute(select(
        VizAgentRun.id, VizAgentRun.number, visible_runs(db, project_id, principal).label("visible"),
    ).where(
        VizAgentRun.project_id == project_id, VizAgentRun.status.in_(workers.ACTIVE),
    )).first()
    latest = settings.current(db, project_id)
    values = settings.stored_values(latest.values) if latest else settings.defaults()
    environments = []
    if PlatformSettings().performance_enabled:
        available = targets.list_targets(db, project_id, include_archived=False)
        busy_ids = targets.active_run_ids(db, [t.id for t in available], now)
        for target in available:
            if target.kind != "chat":
                continue
            sign_in = "ok" if targets.sign_in_ready(target, now) else "missing"
            if any(t.name == targets.REFRESH_TOKEN and targets.token_expired(t, now)
                   for t in target.tokens):
                sign_in = "rejected"
            environments.append({
                "kind": "chat", "id": target.id, "name": target.name,
                "address": target.base_url, "is_production": target.is_production,
                "sign_in": sign_in, "busy": "Load test" if target.id in busy_ids else None,
            })
    environments.append({
        "kind": "recorded", "id": None, "name": RECORDED, "address": None,
        "is_production": False, "sign_in": "not_needed", "busy": None,
    })
    return {
        "worker": workers.card(db, project_id, access, now), "environments": environments,
        "datasets": _datasets(db, project_id),
        "settings": {
            "version": latest.version if latest else 0,
            "judge_ready": settings.judge_ready(db, project_id, values),
            "models": values["judge"]["models"], "readings": values["judge"]["readings"],
            "asks": values["asking"]["asks"], "judge_parallel": values["judge"]["parallel"],
            "ask_parallel": values["asking"]["parallel"], "ask_pause_s": values["asking"]["pause_s"],
        },
        "speed": _speed(db, project_id),
        "busy": active is not None,
        "active_run": {"id": active.id, "number": active.number} if active and active.visible else None,
        "can": {"start": access.can_start, "start_production": access.can_manage},
    }
