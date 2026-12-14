"""Project-scoped evaluations. Submitted Python only runs inside a Job."""

from __future__ import annotations

import json
import os
import re
from datetime import timedelta
from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from qym_platform.api.projects import _require_project_access, _require_project_manager
from qym_platform.auth import Principal, require_ui_principal
from qym_platform.datetime_utils import utc_now_naive
from qym_platform.db.models import (
    AuditLog,
    Dataset,
    DatasetItem,
    DatasetVersion,
    DatasetVersionStatus,
)
from qym_platform.db.models import EvaluationAttempt as Attempt
from qym_platform.db.models import EvaluationRevision as Revision
from qym_platform.db.models import (
    Project,
    ServiceHeartbeat,
)
from qym_platform.deps import get_db
from qym_platform.permissions import (
    is_project_manager,
    require_project_writable,
    require_project_writer,
)
from qym_platform.services.evaluation_source import Spec, check, inputs
from sqlalchemy import func, select
from sqlalchemy.orm import Session, load_only

router = APIRouter(prefix="/v1/projects/{project_id}/evaluations")
DB = Depends(get_db)
UI = Depends(require_ui_principal)


def runtime():
    image = os.getenv("QYM_EVALUATION_IMAGE", "")
    if os.getenv("QYM_EVALUATIONS_ENABLED") == "1" and re.fullmatch(
        r"[\w./:-]+@sha256:[a-f0-9]{64}", image
    ):
        return image
    return ""


def available(db: Session) -> bool:
    image = runtime()
    if not image:
        return False
    now = utc_now_naive()
    for beat in db.scalars(select(ServiceHeartbeat).where(ServiceHeartbeat.service == "workers")):
        info = beat.info
        age = (now - beat.heartbeat_at).total_seconds()
        if (
            age <= 3 * float(info.get("interval_seconds") or 10)
            and not info.get("stopped")
            and info.get("loops", {}).get("evaluations")
            and info.get("evaluation_image") == image
        ):
            return True
    return False


def audit(db, entity, action):
    db.flush()
    db.add(
        AuditLog(
            actor_user_id=entity.author_id,
            action="evaluation." + action,
            entity_type=entity.__tablename__,
            entity_id=entity.id,
            before={},
            after={"project_id": entity.project_id, "version_id": entity.version_id},
        )
    )


def versions(project_id):
    return (
        select(DatasetVersion, Dataset)
        .join(Dataset, Dataset.id == DatasetVersion.dataset_id)
        .where(
            Dataset.project_id == project_id,
            Dataset.deleted_at.is_(None),
            Dataset.private_test_set.is_(False),
            Dataset.access_mode == "project",
            DatasetVersion.status == DatasetVersionStatus.PUBLISHED,
        )
    )


def version(db, project_id, version_id):
    pair = db.execute(versions(project_id).where(DatasetVersion.id == version_id)).first()
    if not pair:
        raise HTTPException(404, "Select a published project-wide dataset")
    return pair


def items(version_id):
    return (
        select(DatasetItem)
        .where(DatasetItem.dataset_version_id == version_id, DatasetItem.disabled_at.is_(None))
        .order_by(DatasetItem.id)
    )


def sample(db, version_id, offset=0):
    row = db.scalar(items(version_id).offset(offset).limit(1))
    if not row:
        raise HTTPException(404, "No enabled item at that position")
    return {"inputs": inputs(row.input), "expected": row.expected_output, "id": row.item_id}


def state(job):
    return dict(
        id=job.id,
        status=job.status,
        kind=job.kind,
        position=job.position,
        run_id=job.run_id,
        name=job.spec["name"],
        result=job.result,
    )


@router.get("")
def catalog(project_id: str, db: Session = DB, principal: Principal = UI):
    _require_project_access(db, principal, project_id)
    rows = db.execute(
        versions(project_id)
        .options(
            load_only(Dataset.id, Dataset.name),
            load_only(DatasetVersion.id, DatasetVersion.version, DatasetVersion.item_count),
        )
        .order_by(Dataset.name, DatasetVersion.created_at.desc())
    ).all()
    ids = [v.id for v, _ in rows]
    revisions = db.execute(
        select(
            Revision.id,
            Revision.published,
            Revision.created_at,
            Revision.spec["name"].as_string().label("name"),
        )
        .where(
            Revision.project_id == project_id,
            Revision.version_id.in_(ids),
            Revision.published | (Revision.author_id == principal.user.id),
        )
        .order_by(Revision.created_at.desc())
        .limit(100)
    )
    jobs = db.execute(
        select(
            Attempt.id,
            Attempt.kind,
            Attempt.status,
            Attempt.position,
            Attempt.run_id,
            Attempt.spec["name"].as_string().label("name"),
        )
        .where(
            Attempt.project_id == project_id,
            Attempt.author_id == principal.user.id,
            Attempt.version_id.in_(ids),
        )
        .order_by(Attempt.created_at.desc())
        .limit(20)
    )
    return dict(
        enabled=available(db) and principal.auth_type != "none",
        manager=is_project_manager(db, principal, project_id),
        versions=[
            dict(id=v.id, label=f"{d.name} · {v.version}", count=v.item_count) for v, d in rows
        ],
        revisions=[
            dict(id=r.id, published=r.published, name=r.name, created=r.created_at)
            for r in revisions
        ],
        jobs=[dict(j._mapping, result={}) for j in jobs],
    )


@router.get("/sample")
def get_sample(
    project_id: str,
    version_id: str,
    offset: int = Query(0, ge=0),
    db: Session = DB,
    principal: Principal = UI,
):
    _require_project_access(db, principal, project_id)
    version(db, project_id, version_id)
    return sample(db, version_id, offset)


@router.post("/check")
def lint(project_id: str, spec: Spec, db: Session = DB, principal: Principal = UI):
    _require_project_access(db, principal, project_id)
    version(db, project_id, spec.version_id)
    return check(spec, list(sample(db, spec.version_id)["inputs"]))


def revision(db, project_id, principal, key):
    rev = db.get(Revision, key) if key else None
    if (
        not rev
        or rev.project_id != project_id
        or (not rev.published and rev.author_id != principal.user.id)
    ):
        raise HTTPException(404, "Unknown evaluation")
    version(db, project_id, rev.version_id)
    return rev


@router.get("/revisions/{key}")
def open_revision(project_id: str, key: str, db: Session = DB, principal: Principal = UI):
    _require_project_access(db, principal, project_id)
    rev = revision(db, project_id, principal, key)
    return dict(id=rev.id, spec=rev.spec, published=rev.published)


def attempt(db, project_id, principal, key, lock=False):
    job = db.get(Attempt, key, with_for_update=lock) if key else None
    if not job or job.project_id != project_id or job.author_id != principal.user.id:
        raise HTTPException(404, "Unknown attempt")
    version(db, project_id, job.version_id)
    return job


@router.get("/attempts/{key}")
def status(project_id: str, key: str, db: Session = DB, principal: Principal = UI):
    _require_project_access(db, principal, project_id)
    return state(attempt(db, project_id, principal, key))


@router.post("/attempts/{key}/cancel")
def cancel(project_id: str, key: str, db: Session = DB, principal: Principal = UI):
    _require_project_access(db, principal, project_id)
    require_project_writer(db, project_id)
    job = attempt(db, project_id, principal, key, True)
    if job.status in ("queued", "running"):
        job.status = "stopping" if job.status == "running" else "cancelled"
        job.token_hash = None
        audit(db, job, "cancel")
        db.commit()
    return state(job)


class Action(BaseModel):
    action: Literal["save", "preview", "rescore", "publish", "run"]
    spec: Spec
    source: str | None = None
    custom: dict[str, Any] | None = None
    offset: int = Field(default=0, ge=0)


def same_shape(a, b):
    if isinstance(a, dict):
        return (
            isinstance(b, dict) and a.keys() == b.keys() and all(same_shape(a[k], b[k]) for k in a)
        )
    return type(a) is type(b)


def validate(spec, fields):
    result = check(spec, list(fields))
    if not spec.metrics or len(set(spec.metrics)) != len(spec.metrics):
        raise HTTPException(422, "Choose at least one distinct metric")
    for name in ["task"] + (["score"] if "custom" in spec.metrics else []):
        issue = result[name]
        if "error" in issue:
            raise HTTPException(422, f"{name}.py line {issue['line']} · {issue['error']}")


@router.post("")
def submit(project_id: str, req: Action, db: Session = DB, principal: Principal = UI):
    _require_project_access(db, principal, project_id)
    require_project_writable(db, project_id)
    spec = req.spec
    version(db, project_id, spec.version_id)
    image = runtime()
    data = spec.model_dump()
    base = dict(
        project_id=project_id,
        author_id=principal.user.id,
        version_id=spec.version_id,
        spec=data,
        image=image,
    )
    if req.action != "save":
        if not available(db) or principal.auth_type == "none":
            raise HTTPException(
                503, "No matching execution worker is online or authentication is disabled"
            )
        validate(spec, sample(db, spec.version_id)["inputs"])
    if not spec.name.strip():
        raise HTTPException(422, "Name the evaluation")
    if req.action in ("save", "publish"):
        if req.action == "publish":
            _require_project_manager(db, principal, project_id)
            prior = attempt(db, project_id, principal, req.source)
            if (
                prior.kind != "preview"
                or prior.status != "completed"
                or prior.spec != data
                or prior.image != image
                or not same_shape(prior.spec, data)
            ):
                raise HTTPException(409, "Test this exact revision before publishing")
        rev = Revision(**base, published=req.action == "publish")
        db.add(rev)
        audit(db, rev, req.action)
        db.commit()
        return {"id": rev.id}
    work = {}
    if req.action == "run":
        rev = revision(db, project_id, principal, req.source)
        if (
            not rev.published
            or rev.image != image
            or not same_shape(rev.spec["variables"], spec.variables)
            or (dict(rev.spec, variables=spec.variables) != data)
        ):
            raise HTTPException(
                409, "Only published variables can change. Fork and retest any other edits."
            )
        work["revision"] = rev.id
    else:
        row = sample(db, spec.version_id, req.offset)
        if req.custom is not None:
            baseline = {"inputs": row["inputs"], "expected": row["expected"]}
            if not same_shape(baseline, req.custom) or len(json.dumps(req.custom)) > 100000:
                raise HTTPException(422, "Match the selected item's fields and types")
            row = req.custom
        work["row"] = row
        if req.action == "rescore":
            prior = attempt(db, project_id, principal, req.source)
            if (
                prior.kind != "preview"
                or prior.status != "completed"
                or prior.image != image
                or prior.work.get("row") != row
                or prior.version_id != spec.version_id
                or prior.spec["task"] != spec.task
                or prior.spec["variables"] != spec.variables
            ):
                raise HTTPException(409, "Run the task on this input first")
            row["cached"] = {k: prior.result[k] for k in ("output", "metadata")}
    db.scalar(select(Project.id).where(Project.id == project_id).with_for_update())
    if (
        len(
            db.scalars(
                select(Attempt.id)
                .where(
                    Attempt.project_id == project_id,
                    Attempt.status.in_(["queued", "running", "stopping"]),
                )
                .limit(8)
            ).all()
        )
        >= 8
    ):
        raise HTTPException(429, "This project already has eight active attempts")
    recent = db.scalar(
        select(func.count())
        .select_from(Attempt)
        .where(
            Attempt.project_id == project_id,
            Attempt.author_id == principal.user.id,
            Attempt.created_at >= utc_now_naive() - timedelta(hours=1),
        )
    )
    if recent >= 60:
        raise HTTPException(429, "Up to 60 attempts per hour per project member")
    job = Attempt(**base, kind=req.action, work=work)
    db.add(job)
    audit(db, job, req.action)
    db.commit()
    return state(job)
