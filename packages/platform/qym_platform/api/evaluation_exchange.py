"""A lease permits exactly one attempt's ordered item exchanges."""

from __future__ import annotations

import hashlib
import json
from typing import Any

from fastapi import APIRouter, Depends, Header, HTTPException
from pydantic import BaseModel, ConfigDict, Field
from qym_platform.api.evaluation_builder import Attempt, items, runtime, version
from qym_platform.api.projects import _require_project_access
from qym_platform.auth import PRINCIPAL_INFO_KEY, Principal
from qym_platform.datetime_utils import utc_now_naive
from qym_platform.db.models import (
    DatasetItem,
    Run,
    RunItem,
    RunItemScore,
    RunWorkflowStatus,
    User,
)
from qym_platform.deps import get_db
from qym_platform.permissions import require_project_writable
from qym_platform.services.evaluation_source import inputs
from sqlalchemy import select
from sqlalchemy.orm import Session

router = APIRouter()


class Result(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False, extra="forbid")
    output: Any = None
    metadata: dict = Field(default_factory=dict)
    scores: dict[str, float] = Field(default_factory=dict)
    score_metadata: dict = Field(default_factory=dict)
    latency_ms: float = Field(ge=0, le=86400000)
    events: list[dict[str, str]] = Field(default_factory=list, max_length=20)
    logs: str = Field(default="", max_length=4096)
    error: str | None = Field(default=None, max_length=2000)


class Exchange(BaseModel):
    position: int = Field(ge=0)
    result: Result | None = None


def finish(db, job, status, error=None):
    job.token_hash = None
    job.status = status
    if error:
        job.result = {"error": error}
    if job.run_id:
        run = db.get(Run, job.run_id)
        if run and run.status == RunWorkflowStatus.RUNNING:
            run.status = {
                "completed": RunWorkflowStatus.COMPLETED,
                "cancelled": RunWorkflowStatus.STOPPED,
            }.get(status, RunWorkflowStatus.FAILED)
            run.ended_at = run.last_event_at = utc_now_naive()


def authorize(db, job):
    user = db.get(User, job.author_id)
    if not user or not user.is_active or not runtime() or job.image != runtime():
        raise HTTPException(403, "Attempt no longer permitted")
    actor = Principal(user=user, auth_type="evaluation")
    db.info[PRINCIPAL_INFO_KEY] = actor
    _require_project_access(db, actor, job.project_id)
    require_project_writable(db, job.project_id)
    return version(db, job.project_id, job.version_id)


def store_item(db, job, result):
    run = db.get(Run, job.run_id, with_for_update=True)
    if not run or run.deleted_at or run.status != RunWorkflowStatus.RUNNING:
        raise HTTPException(409, "Run closed")
    row = db.get(DatasetItem, job.work["cursor"])
    db.add(
        RunItem(
            run_id=run.id,
            item_id=row.item_id,
            dataset_item_pk=row.id,
            index=job.position,
            input=row.input,
            expected=row.expected_output,
            output=result.output,
            error=result.error,
            latency_ms=result.latency_ms,
            item_metadata={"evaluation": result.metadata},
        )
    )
    for key, value in result.scores.items():
        db.add(
            RunItemScore(
                run_id=run.id,
                item_id=row.item_id,
                metric_name=key,
                score_numeric=value,
                score_raw=value,
                meta=result.score_metadata if key == "custom" else {},
            )
        )
    run.last_event_at = utc_now_naive()


@router.post("/internal/evaluations/{key}/exchange")
def exchange(
    key: str, request: Exchange, authorization: str = Header(), db: Session = Depends(get_db)
):
    token = authorization.removeprefix("Bearer ")
    digest = hashlib.sha256(token.encode()).hexdigest()
    job = db.scalar(
        select(Attempt).where(Attempt.id == key, Attempt.token_hash == digest).with_for_update()
    )
    if (
        not job
        or token == authorization
        or not job.token_hash
        or job.status != "running"
        or job.deadline <= utc_now_naive()
    ):
        raise HTTPException(403, "Invalid lease")
    _, dataset = authorize(db, job)
    result = request.result
    if request.position != job.position or (result is None) != (not job.work.get("started")):
        raise HTTPException(409, "Unexpected position")
    if result is not None:
        if result.error is not None and not result.error.strip():
            raise HTTPException(422, "Errors must include a message")
        data = result.model_dump(exclude_none=True)
        data["output"] = result.output
        if (
            len(json.dumps(data, allow_nan=False)) > 250000
            or set(result.scores) != (set() if result.error else set(job.spec["metrics"]))
            or any(not 0 <= x <= 1 for x in result.scores.values())
        ):
            raise HTTPException(422, "Invalid result")
        if job.kind != "run":
            job.result = data
            job.position = 1
            finish(db, job, "failed" if result.error else "completed")
            db.commit()
            return {"done": True}
        store_item(db, job, result)
        job.position += 1
        if result.error:
            job.result = {"errors": job.result.get("errors", 0) + 1}
    if job.kind == "run":
        row = db.scalar(
            items(job.version_id).where(DatasetItem.id > job.work.get("cursor", 0)).limit(1)
        )
        if not row:
            failed = job.position == 0 or job.result.get("errors") == job.position
            finish(db, job, "failed" if failed else "completed")
            db.commit()
            return {"done": True}
        if not job.run_id:
            run = Run(
                project_id=job.project_id,
                created_by_user_id=job.author_id,
                owner_user_id=job.author_id,
                dataset_id=dataset.id,
                dataset=dataset.name,
                dataset_version_id=job.version_id,
                task=job.spec["name"],
                metrics=job.spec["metrics"],
                status=RunWorkflowStatus.RUNNING,
                model=str(job.spec["variables"].get("model", ""))[:200],
                started_at=utc_now_naive(),
                last_event_at=utc_now_naive(),
                run_metadata={"evaluation_revision": job.work["revision"], "runtime": job.image},
                run_config={"variables": job.spec["variables"]},
            )
            db.add(run)
            db.flush()
            job.run_id = run.id
        job.work = dict(job.work, cursor=row.id)
        payload = {"inputs": inputs(row.input), "expected": row.expected_output}
    else:
        payload = dict(job.work["row"], preview=True)
    job.work = dict(job.work, started=True)
    response = {"position": job.position, "spec": job.spec, "row": payload}
    db.commit()
    return response
