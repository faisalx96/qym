"""Admin -> Work: every piece of work running or waiting on the platform, and the drain switch.

One read lists the active work of every kind, across all projects: experiment
jobs, RCA investigations, live evaluation jobs, performance runs, data factory
jobs and background jobs, each with its project, who started it, its state and
how long it has been going, and the page that can stop it. The drain switch
pauses new work before a deploy (see ``services.platform_controls``).
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from qym_platform.auth import Principal, require_ui_principal
from qym_platform.datetime_utils import to_api_timestamp, utc_now_naive
from qym_platform.db.models import (
    FACTORY_ACTIVE_JOB_STATUSES,
    PERFORMANCE_ACTIVE_RUN_STATUSES,
    RCA_ACTIVE_STATUSES,
    DataFactory,
    EvalExperiment,
    EvalExperimentJob,
    EvalJobStatus,
    FactoryJob,
    LiveJob,
    LiveSource,
    PerformanceRun,
    Project,
    RcaInvestigation,
    RcaRunner,
    RcaTask,
    User,
)
from qym_platform.deps import get_db
from qym_platform.services import platform_controls, rca
from qym_platform.services.job_registry import job_registry

from .admin import _require_admin

router = APIRouter(prefix="/api/admin", tags=["admin"])

# Experiment jobs not yet finished: waiting here, or in the Evaluation Service.
EXPERIMENT_OPEN = (
    EvalJobStatus.QUEUED,
    EvalJobStatus.SUBMITTING,
    EvalJobStatus.SUBMITTED,
    EvalJobStatus.RUNNING,
    EvalJobStatus.CANCELLING,
)
# The cap on rows per kind: the page is a monitor, not an archive.
PER_KIND = 200


def _seconds(since: Optional[datetime], now: datetime) -> Optional[int]:
    return int((now - since).total_seconds()) if since else None


def _names(db: Session, user_ids: set[str]) -> dict[str, str]:
    ids = [u for u in user_ids if u]
    if not ids:
        return {}
    return {u.id: (u.display_name or u.email or "") for u in db.scalars(select(User).where(User.id.in_(ids)))}


def collect(db: Session, *, now: datetime) -> list[dict[str, Any]]:
    """One row per piece of active work, oldest first within each kind."""
    projects = {p.id: p for p in db.scalars(select(Project))}
    rows: list[dict[str, Any]] = []
    users: set[str] = set()

    def project_of(project_id: Optional[str]) -> dict[str, Any]:
        project = projects.get(project_id or "")
        return {"id": project_id, "slug": project.slug if project else None, "name": project.name if project else None}

    # Experiments: one row per experiment with open jobs (its jobs are its runs).
    open_jobs = db.execute(
        select(
            EvalExperimentJob.experiment_id,
            EvalExperimentJob.status,
            func.count(EvalExperimentJob.id),
            func.min(EvalExperimentJob.created_at),
        )
        .where(EvalExperimentJob.status.in_(EXPERIMENT_OPEN))
        .group_by(EvalExperimentJob.experiment_id, EvalExperimentJob.status)
    ).all()
    by_experiment: dict[str, dict[str, Any]] = {}
    for experiment_id, status, count, first in open_jobs:
        entry = by_experiment.setdefault(experiment_id, {"counts": {}, "since": first})
        entry["counts"][getattr(status, "value", str(status))] = int(count)
        if first and (entry["since"] is None or first < entry["since"]):
            entry["since"] = first
    if by_experiment:
        experiments = db.scalars(select(EvalExperiment).where(EvalExperiment.id.in_(list(by_experiment)))).all()
        for experiment in experiments[:PER_KIND]:
            entry = by_experiment[experiment.id]
            counts = entry["counts"]
            waiting = counts.get("QUEUED", 0)
            running = sum(n for s, n in counts.items() if s != "QUEUED")
            users.add(experiment.created_by_user_id or "")
            rows.append(
                {
                    "kind": "experiment",
                    "id": experiment.id,
                    "title": experiment.name,
                    "project": project_of(experiment.project_id),
                    "state": "running" if running else "queued",
                    "detail": ", ".join(
                        part
                        for part in (
                            f"{running} running in the Evaluation Service" if running else "",
                            f"{waiting} waiting to be sent" if waiting else "",
                        )
                        if part
                    ),
                    "started_by_user_id": experiment.created_by_user_id,
                    "since": to_api_timestamp(entry["since"]),
                    "seconds": _seconds(entry["since"], now),
                    "path": f"experiments/{experiment.id}",
                }
            )

    # RCA investigations, with their live sessions.
    sessions = dict(
        db.execute(
            select(RcaTask.investigation_id, func.count(RcaTask.id))
            .where(RcaTask.status == "running")
            .group_by(RcaTask.investigation_id)
        ).all()
    )
    for inv in db.scalars(
        select(RcaInvestigation)
        .where(RcaInvestigation.status.in_(RCA_ACTIVE_STATUSES))
        .order_by(RcaInvestigation.created_at)
        .limit(PER_KIND)
    ):
        users.add(inv.created_by_user_id or "")
        progress = f"{inv.items_done} of {inv.items_total} items" if inv.items_total else inv.status_message or ""
        live = int(sessions.get(inv.id, 0))
        rows.append(
            {
                "kind": "rca",
                "id": inv.id,
                "title": f"Root cause analysis of {inv.run_name or inv.run_id}",
                "project": project_of(inv.project_id),
                "state": "queued" if inv.status == "queued" else "running",
                "detail": f"{progress}; {live} {'session' if live == 1 else 'sessions'} running" if live else progress,
                "started_by_user_id": inv.created_by_user_id,
                "since": to_api_timestamp(inv.created_at),
                "seconds": _seconds(inv.started_at or inv.created_at, now),
                "path": f"runs/{inv.run_id}#root-cause",
                "can_cancel": True,
            }
        )

    # Live evaluation jobs.
    sources = {s.id: s for s in db.scalars(select(LiveSource))}
    for job in db.scalars(
        select(LiveJob).where(LiveJob.status.in_(("queued", "running"))).order_by(LiveJob.requested_at).limit(PER_KIND)
    ):
        source = sources.get(job.source_id)
        users.add(job.requested_by_user_id or "")
        rows.append(
            {
                "kind": "live",
                "id": job.id,
                "title": f"Live {job.kind.replace('_', ' ')}" + (f" · {source.name}" if source else ""),
                "project": project_of(source.project_id if source else None),
                "state": job.status,
                "detail": "",
                "started_by_user_id": job.requested_by_user_id,
                "since": to_api_timestamp(job.requested_at),
                "seconds": _seconds(job.started_at or job.requested_at, now),
                "path": "live/worker",
            }
        )

    # Performance runs.
    for run in db.scalars(
        select(PerformanceRun)
        .where(PerformanceRun.status.in_(PERFORMANCE_ACTIVE_RUN_STATUSES))
        .order_by(PerformanceRun.requested_at)
        .limit(PER_KIND)
    ):
        users.add(run.requested_by_user_id or "")
        rows.append(
            {
                "kind": "performance",
                "id": run.id,
                "title": f"Performance run {run.number} ({run.test_type.replace('_', ' ')})",
                "project": project_of(run.project_id),
                "state": "queued" if run.status == "queued" else "running",
                "detail": run.status,
                "started_by_user_id": run.requested_by_user_id,
                "since": to_api_timestamp(run.requested_at),
                "seconds": _seconds(run.started_at or run.requested_at, now),
                "path": f"performance/runs/{run.id}",
            }
        )

    # Data factory jobs.
    factories = {f.id: f for f in db.scalars(select(DataFactory))}
    for job in db.scalars(
        select(FactoryJob)
        .where(FactoryJob.status.in_(FACTORY_ACTIVE_JOB_STATUSES))
        .order_by(FactoryJob.created_at)
        .limit(PER_KIND)
    ):
        factory = factories.get(job.factory_id)
        users.add(job.requested_by_user_id or "")
        rows.append(
            {
                "kind": "factory",
                "id": job.id,
                "title": f"Data factory {getattr(job.kind, 'value', job.kind)}",
                "project": project_of(factory.project_id if factory else None),
                "state": "queued" if str(getattr(job.status, "value", job.status)) == "queued" else "running",
                "detail": str(getattr(job.status, "value", job.status)).replace("_", " "),
                "started_by_user_id": job.requested_by_user_id,
                "since": to_api_timestamp(job.created_at),
                "seconds": _seconds(job.created_at, now),
                "path": "factory",
            }
        )

    # Background jobs of the workers service (analysis, rule inference, product evaluations, maintenance).
    for job in _background_jobs(db, now):
        rows.append({**job, "project": project_of(job.pop("project_id", None))})

    names = _names(db, users)
    for row in rows:
        row["started_by"] = names.get(row.get("started_by_user_id") or "")
        row.setdefault("can_cancel", False)
    return rows


def _background_jobs(db: Session, now: datetime) -> list[dict[str, Any]]:
    """Queued and running jobs of the workers service (analysis, rule inference, product evaluations)."""
    out = []
    for job in job_registry.active_all(db, limit=PER_KIND):
        created = job.get("created_at")
        created_at = created if isinstance(created, datetime) else None
        out.append(
            {
                "kind": "background",
                "id": str(job.get("id")),
                "title": str(job.get("kind") or "Background job").replace("_", " ").capitalize(),
                "project_id": job.get("project_id"),
                "state": "queued" if job.get("status") == "queued" else "running",
                "detail": str(job.get("status") or "").replace("_", " "),
                "started_by_user_id": None,
                "since": to_api_timestamp(created_at) if created_at else None,
                "seconds": _seconds(created_at, now),
                "path": None,
            }
        )
    return out


def runners(db: Session, *, now: datetime) -> list[dict[str, Any]]:
    projects = {p.id: p for p in db.scalars(select(Project))}
    out = []
    for runner in db.scalars(select(RcaRunner).order_by(RcaRunner.created_at)):
        payload = rca.runner_payload(runner, now=now) or {}
        project = projects.get(runner.project_id)
        out.append(
            {
                "kind": "rca",
                "project": {"id": runner.project_id, "slug": project.slug if project else None, "name": project.name if project else None},
                **payload,
            }
        )
    return out


@router.get("/work")
def admin_work(
    principal: Principal = Depends(require_ui_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    _require_admin(principal)
    now = utc_now_naive()
    state = platform_controls.drain_state(db)
    by = db.get(User, state["by"]) if state.get("by") else None
    return {
        "drain": {**state, "by_name": (by.display_name or by.email) if by else None},
        "work": collect(db, now=now),
        "runners": runners(db, now=now),
    }


class DrainBody(BaseModel):
    model_config = ConfigDict(extra="forbid")
    on: bool


@router.put("/drain")
def admin_drain(
    body: DrainBody, principal: Principal = Depends(require_ui_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Pause new work before a deploy (on), or let it start again (off)."""
    _require_admin(principal)
    platform_controls.set_drain(db, body.on, user_id=principal.user.id if principal.user else None, now=utc_now_naive())
    db.commit()
    return admin_work(principal=principal, db=db)


@router.post("/work/rca/{investigation_id}/cancel")
def admin_cancel_rca(
    investigation_id: str, principal: Principal = Depends(require_ui_principal), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Stop an RCA investigation from Admin -> Work (an admin may stop any of them)."""
    _require_admin(principal)
    row = db.get(RcaInvestigation, investigation_id)
    if row is None:
        raise HTTPException(status_code=404, detail="Investigation not found")
    rca.cancel_investigation(db, row, user_id=principal.user.id if principal.user else None, now=rca.utcnow())
    db.commit()
    return {"investigation": rca.investigation_payload(db, row)}
