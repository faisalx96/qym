"""Root cause analysis routes: the pages' routes and the runner's routes.

The page routes (``/api/projects/{project_slug}/rca/...``) read and change the
settings, the runner key and the investigations. The runner routes
(``/v1/projects/{project_id}/rca/runner/...``, docs/rca-runner-protocol-v1.0.md)
take only the project's runner key; they are mounted like the other ingest
routes and close during a maintenance window.
"""

from __future__ import annotations

import json
from typing import Annotated, Any, NoReturn, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request, Response
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import select
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from qym_platform.api.ingest import _read_ingest_body, require_ingest_open
from qym_platform.auth import Principal, require_rca_runner_principal, require_ui_principal
from qym_platform.db.models import (
    RCA_ACTIVE_STATUSES,
    Project,
    RcaInvestigation,
    RcaRunner,
    Run,
)
from qym_platform.deps import get_db
from qym_platform.permissions import (
    VIEWER_DETAIL,
    is_project_manager,
    is_project_viewer,
    project_for_read_by_slug,
    require_project_writable,
)
from qym_platform.services import rca
from qym_platform.services.rca import RcaError

rca_router = APIRouter(tags=["rca"])
rca_runner_router = APIRouter(
    prefix="/v1/projects/{project_id}/rca/runner",
    tags=["rca-runner"],
    dependencies=[Depends(require_ingest_open)],
)

INSTANCE_HEADER = "X-Qym-Runner-Instance"
Instance = Annotated[str, Header(alias=INSTANCE_HEADER, pattern=r"^[A-Za-z0-9_.:-]{1,64}$")]
RESULT_MAX_BYTES = 8 * 1024 * 1024


def _refuse(exc: RcaError) -> NoReturn:
    raise HTTPException(
        status_code=exc.status, detail={"code": exc.code, "message": exc.message}
    ) from exc


class _Typed(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


# --------------------------------------------------------------------------- page routes


class _Context:
    def __init__(self, project: Project, principal: Principal, writer: bool, manager: bool) -> None:
        self.project = project
        self.principal = principal
        self.writer = writer
        self.manager = manager


def _reader(
    project_slug: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> _Context:
    project = project_for_read_by_slug(db, principal, project_slug)
    return _Context(
        project,
        principal,
        writer=not is_project_viewer(db, principal, project.id),
        manager=is_project_manager(db, principal, project.id),
    )


def _member(context: _Context = Depends(_reader), db: Session = Depends(get_db)) -> _Context:
    if not context.writer:
        raise HTTPException(status_code=403, detail=VIEWER_DETAIL)
    require_project_writable(db, context.project.id)
    return context


def _manager(context: _Context = Depends(_member)) -> _Context:
    if not context.manager:
        raise HTTPException(
            status_code=403,
            detail={"code": "forbidden", "message": "Only a project Manager can do this."},
        )
    return context


def _user_id(principal: Principal) -> Optional[str]:
    # Local mode (auth "none") has a real dev user too; key and run owners need it.
    return principal.user.id if principal.user is not None else None


def _settings_view(db: Session, context: _Context) -> dict[str, Any]:
    settings = rca.get_settings(db, context.project.id)
    runner = db.scalars(select(RcaRunner).where(RcaRunner.project_id == context.project.id)).first()
    now = rca.utcnow()
    return {
        "project_id": context.project.id,
        "settings": rca.settings_payload(settings),
        "runner": rca.runner_payload(runner, now=now),
        "runner_key": rca.runner_key_payload(db, settings),
        "drain": rca.drain_state(db)["on"],
        "can_manage": context.manager and context.project.is_active,
        "can_run": context.writer and context.project.is_active,
        "limits": {name: {"min": low, "max": high} for name, (low, high) in rca.LIMITS.items()},
    }


@rca_router.get("/api/projects/{project_slug}/rca/settings")
def get_rca_settings(context: _Context = Depends(_reader), db: Session = Depends(get_db)) -> dict[str, Any]:
    return _settings_view(db, context)


class SettingsBody(_Typed):
    enabled: Optional[bool] = None
    max_sessions: Optional[int] = None
    session_minutes: Optional[int] = None
    max_items: Optional[int] = None
    threshold: Optional[float] = None
    score_metric: Optional[str] = Field(default=None, max_length=200)
    instructions: Optional[str] = None
    expected_version: Optional[int] = None


@rca_router.put("/api/projects/{project_slug}/rca/settings")
def put_rca_settings(
    body: SettingsBody, context: _Context = Depends(_manager), db: Session = Depends(get_db)
) -> dict[str, Any]:
    values = body.model_dump(exclude_none=True)
    expected = values.pop("expected_version", None)
    current = rca.get_settings(db, context.project.id, lock=True)
    if expected is not None and int(current.version or 0) != expected:
        raise HTTPException(
            status_code=409,
            detail={
                "code": "settings_changed",
                "message": "Someone else saved these settings. Reload the page to see their change.",
            },
        )
    try:
        rca.update_settings(db, context.project.id, values, user_id=_user_id(context.principal), now=rca.utcnow())
    except RcaError as exc:
        _refuse(exc)
    db.commit()
    return _settings_view(db, context)


@rca_router.post("/api/projects/{project_slug}/rca/runner-key")
def create_runner_key(context: _Context = Depends(_manager), db: Session = Depends(get_db)) -> dict[str, Any]:
    """A new runner key, shown once. The previous key stops working at once."""
    _row, token = rca.issue_runner_key(db, context.project.id, context.principal.user, now=rca.utcnow())
    db.commit()
    return {**_settings_view(db, context), "token": token}


@rca_router.delete("/api/projects/{project_slug}/rca/runner-key")
def delete_runner_key(context: _Context = Depends(_manager), db: Session = Depends(get_db)) -> dict[str, Any]:
    rca.revoke_runner_key(db, context.project.id, now=rca.utcnow())
    db.commit()
    return _settings_view(db, context)


def _investigation(db: Session, context: _Context, investigation_id: str) -> RcaInvestigation:
    row = db.get(RcaInvestigation, investigation_id)
    if row is None or row.project_id != context.project.id:
        raise HTTPException(status_code=404, detail="Investigation not found")
    return row


@rca_router.get("/api/projects/{project_slug}/rca/investigations")
def list_investigations(
    run_id: Optional[str] = Query(default=None, max_length=36),
    active: bool = Query(default=False),
    limit: int = Query(default=20, ge=1, le=100),
    context: _Context = Depends(_reader),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    query = select(RcaInvestigation).where(RcaInvestigation.project_id == context.project.id)
    if run_id:
        query = query.where(RcaInvestigation.run_id == run_id)
    if active:
        query = query.where(RcaInvestigation.status.in_(RCA_ACTIVE_STATUSES))
    rows = db.scalars(query.order_by(RcaInvestigation.created_at.desc()).limit(limit)).all()
    return {"investigations": [rca.investigation_payload(db, row) for row in rows]}


class CreateInvestigationBody(_Typed):
    run_id: str = Field(..., min_length=1, max_length=36)
    item_ids: Optional[list[Annotated[str, Field(min_length=1, max_length=200)]]] = Field(
        default=None, max_length=rca.MAX_REQUESTED_ITEMS
    )
    metric_name: Optional[str] = Field(default=None, max_length=200)


@rca_router.post("/api/projects/{project_slug}/rca/investigations")
def create_investigation(
    body: CreateInvestigationBody,
    response: Response,
    context: _Context = Depends(_member),
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Start an analysis of a run, or of a few items; a second click returns the first one."""
    run = Run.active(db).filter(Run.id == body.run_id).first()
    if run is None or run.project_id != context.project.id:
        raise HTTPException(status_code=404, detail="Run not found")
    try:
        row, created = rca.create_investigation(
            db,
            project=context.project,
            run=run,
            user_id=_user_id(context.principal),
            item_ids=body.item_ids,
            metric_name=body.metric_name,
            now=rca.utcnow(),
        )
    except RcaError as exc:
        _refuse(exc)
    db.commit()
    response.status_code = 201 if created else 200
    return {"investigation": rca.investigation_payload(db, row, tasks=True), "created": created}


@rca_router.get("/api/projects/{project_slug}/rca/investigations/{investigation_id}")
def get_investigation(
    investigation_id: str, context: _Context = Depends(_reader), db: Session = Depends(get_db)
) -> dict[str, Any]:
    row = _investigation(db, context, investigation_id)
    queue_ahead = None
    if row.status == "queued":
        queue_ahead = (
            db.query(RcaInvestigation)
            .filter(
                RcaInvestigation.project_id == context.project.id,
                RcaInvestigation.status.in_(RCA_ACTIVE_STATUSES),
                RcaInvestigation.created_at < row.created_at,
            )
            .count()
        )
    payload = rca.investigation_payload(db, row, tasks=True)
    payload["queue_ahead"] = queue_ahead
    payload["can_cancel"] = row.status in RCA_ACTIVE_STATUSES and (
        context.manager or (context.writer and row.created_by_user_id == _user_id(context.principal))
    )
    return {"investigation": payload}


@rca_router.post("/api/projects/{project_slug}/rca/investigations/{investigation_id}/cancel")
def cancel_investigation(
    investigation_id: str, context: _Context = Depends(_reader), db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Stop an investigation: its creator or a project Manager. Allowed in an archived project."""
    row = _investigation(db, context, investigation_id)
    if not (context.manager or (context.writer and row.created_by_user_id == _user_id(context.principal))):
        raise HTTPException(
            status_code=403,
            detail={"code": "forbidden", "message": "Only the person who started it or a project Manager can stop it."},
        )
    rca.cancel_investigation(db, row, user_id=_user_id(context.principal), now=rca.utcnow())
    db.commit()
    return {"investigation": rca.investigation_payload(db, row, tasks=True)}


@rca_router.get("/api/projects/{project_slug}/rca/investigations/{investigation_id}/files/{name}")
def download_file(
    investigation_id: str, name: str, context: _Context = Depends(_reader), db: Session = Depends(get_db)
) -> Response:
    row = _investigation(db, context, investigation_id)
    if name not in rca.ARTIFACTS["review"]:
        raise HTTPException(status_code=404, detail="File not found")
    found = rca.read_artifact(db, row.id, name)
    if found is None:
        raise HTTPException(status_code=404, detail="File not found")
    data, content_type = found
    stem = (row.run_name or row.run_id).replace('"', "")[:80]
    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Content-Disposition": f'attachment; filename="rca-{stem}-{name}"',
            "Cache-Control": "private, no-store",
        },
    )


# --------------------------------------------------------------------------- runner routes


def _runner_scope(
    project_id: str,
    principal: Principal = Depends(require_rca_runner_principal),
    db: Session = Depends(get_db),
) -> Project:
    """The runner key's own project, active, with this key as its current runner key."""
    if principal.project_id != project_id:
        raise HTTPException(status_code=403, detail="API key belongs to another project")
    require_project_writable(db, project_id)
    project = db.get(Project, project_id)
    if project is None:
        raise HTTPException(status_code=404, detail="Project not found")
    settings = rca.get_settings(db, project_id)
    if settings.runner_key_id != principal.api_key_id:
        raise HTTPException(
            status_code=403,
            detail={"code": "not_the_runner_key", "message": "This key is no longer the project's runner key"},
            headers={"X-Qym-Key-State": "revoked"},
        )
    return project


RunnerProject = Annotated[Project, Depends(_runner_scope)]


def _runner(db: Session, project: Project, instance: str, *, lock: bool = False) -> RcaRunner:
    try:
        return rca.registered_runner(db, project.id, instance, lock=lock)
    except RcaError as exc:
        _refuse(exc)


def _held(db: Session, project: Project, task_id: str, instance: str):
    _runner(db, project, instance)
    try:
        return rca.running_task(db, project.id, task_id, instance)
    except RcaError as exc:
        _refuse(exc)


def _control(db: Session, project: Project) -> dict[str, Any]:
    settings = rca.get_settings(db, project.id)
    return {
        "enabled": bool(settings.enabled),
        "max_sessions": int(settings.max_sessions),
        "session_minutes": int(settings.session_minutes),
        "drain": rca.is_draining(db),
        "heartbeat_seconds": 15,
        "stale_seconds": rca.STALE_SECONDS,
    }


class RegisterBody(_Typed):
    key: str = Field(..., pattern=r"^[A-Za-z0-9_.:-]{1,100}$")
    name: str = Field(..., min_length=1, max_length=200)
    info: dict[str, Any] = Field(default_factory=dict)


@rca_runner_router.put("/register")
def register(
    body: RegisterBody,
    response: Response,
    project: RunnerProject,
    instance: Instance,
    db: Session = Depends(get_db),
) -> dict[str, Any]:
    """Register this runner process; tasks of an earlier process go back to the queue."""
    if len(json.dumps(body.info)) > 16_000:
        raise HTTPException(status_code=422, detail="info must be at most 16000 bytes of JSON")
    _runner_row, first = rca.register_runner(
        db,
        project_id=project.id,
        key=body.key,
        instance=instance,
        name=body.name,
        info=body.info,
        now=rca.utcnow(),
    )
    db.commit()
    response.status_code = 201 if first else 200
    return _control(db, project)


class HeartbeatBody(_Typed):
    # task id -> latest progress line
    tasks: dict[str, Annotated[str, Field(max_length=2000)]] = Field(default_factory=dict, max_length=50)


@rca_runner_router.post("/heartbeat")
def runner_heartbeat(
    body: HeartbeatBody, project: RunnerProject, instance: Instance, db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Renew leases; the answer lists the tasks to stop and the current settings."""
    runner = _runner(db, project, instance, lock=True)
    answer = rca.heartbeat(db, runner, instance=instance, tasks=body.tasks, now=rca.utcnow())
    db.commit()
    return {**_control(db, project), **answer}


class ClaimBody(_Typed):
    slots: int = Field(..., ge=0, le=rca.MAX_CLAIM_SLOTS)


@rca_runner_router.post("/claim")
def claim_tasks(
    body: ClaimBody, project: RunnerProject, instance: Instance, db: Session = Depends(get_db)
) -> dict[str, Any]:
    runner = _runner(db, project, instance, lock=True)
    tasks = rca.claim(db, runner, instance=instance, slots=body.slots, now=rca.utcnow())
    payloads = [rca.task_payload(db, task) for task in tasks]
    db.commit()
    return {"tasks": payloads, **_control(db, project)}


def _active_investigation(db: Session, project: Project, investigation_id: str) -> RcaInvestigation:
    row = db.get(RcaInvestigation, investigation_id)
    if row is None or row.project_id != project.id:
        raise HTTPException(status_code=404, detail="Investigation not found")
    if row.status not in RCA_ACTIVE_STATUSES:
        raise HTTPException(
            status_code=409,
            detail={"code": "investigation_ended", "message": "The investigation has ended"},
        )
    return row


@rca_runner_router.get("/investigations/{investigation_id}/run")
def get_run_source(
    investigation_id: str,
    project: RunnerProject,
    instance: Instance,
    principal: Principal = Depends(require_rca_runner_principal),
    db: Session = Depends(get_db),
) -> Response:
    """The run as the run page reads it (``/api/runs/{id}``) and its passes (``/passes``)."""
    from qym_platform.api.runs import _build_run_data, _with_item_visibility, run_passes_payload

    _runner(db, project, instance)
    row = _active_investigation(db, project, investigation_id)
    run = Run.active(db).filter(Run.id == row.run_id).first()
    if run is None:
        raise HTTPException(status_code=404, detail="Run not found")
    data = _with_item_visibility(db, principal, run, _build_run_data(db, run, principal=principal))
    passes = run_passes_payload(db, run)
    body = json.dumps({"run": data, "passes": passes}, default=str, ensure_ascii=False)
    return Response(content=body, media_type="application/json")


@rca_runner_router.get("/investigations/{investigation_id}/artifacts/{name}")
def get_artifact(
    investigation_id: str, name: str, project: RunnerProject, instance: Instance, db: Session = Depends(get_db)
) -> Response:
    _runner(db, project, instance)
    row = _active_investigation(db, project, investigation_id)
    found = rca.read_artifact(db, row.id, name)
    if found is None:
        raise HTTPException(status_code=404, detail="File not found")
    return Response(content=found[0], media_type=found[1])


@rca_runner_router.get("/investigations/{investigation_id}/items")
def get_item_results(
    investigation_id: str, project: RunnerProject, instance: Instance, db: Session = Depends(get_db)
) -> dict[str, Any]:
    """Every finished item's JSON, for the review."""
    _runner(db, project, instance)
    row = _active_investigation(db, project, investigation_id)
    return {"items": rca.done_item_results(db, row.id)}


@rca_runner_router.put("/tasks/{task_id}/artifacts/{name}")
async def put_artifact(
    task_id: str, name: str, request: Request, project: RunnerProject, instance: Instance, db: Session = Depends(get_db)
) -> Response:
    data = await _read_ingest_body(request, rca.ARTIFACT_MAX_BYTES)

    def store() -> None:
        task = _held(db, project, task_id, instance)
        try:
            rca.put_artifact(db, task, name, data, now=rca.utcnow())
        except RcaError as exc:
            db.rollback()
            _refuse(exc)
        db.commit()

    # The body is read on the event loop; the database work runs on the thread pool, as ingest does.
    await run_in_threadpool(store)
    return Response(status_code=204)


async def _json_body(request: Request) -> dict[str, Any]:
    raw = await _read_ingest_body(request, RESULT_MAX_BYTES)
    try:
        value = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        raise HTTPException(status_code=400, detail="Body must be JSON") from None
    if not isinstance(value, dict):
        raise HTTPException(status_code=422, detail="Body must be a JSON object")
    return value


@rca_runner_router.post("/tasks/{task_id}/complete")
async def complete(
    task_id: str,
    request: Request,
    project: RunnerProject,
    instance: Instance,
    principal: Principal = Depends(require_rca_runner_principal),
    db: Session = Depends(get_db),
) -> JSONResponse:
    """Finish a task with its result. A task already finished by this runner answers 200 again."""
    body = await _json_body(request)
    result = body.get("result")
    if not isinstance(result, dict):
        raise HTTPException(status_code=422, detail="result must be a JSON object")
    from qym_platform.db.models import RcaTask

    def finish() -> None:
        existing = db.get(RcaTask, task_id)
        if existing is not None and existing.project_id == project.id and existing.status == "done":
            return
        task = _held(db, project, task_id, instance)
        try:
            rca.complete_task(db, task, result, principal=principal, now=rca.utcnow())
        except RcaError as exc:
            db.rollback()
            _refuse(exc)
        db.commit()

    # Completing a review publishes issues; keep that database work off the event loop.
    await run_in_threadpool(finish)
    return JSONResponse({"status": "done"})


class FailBody(_Typed):
    error: str = Field(..., min_length=1, max_length=4000)
    retry: bool = True
    # The runner is shutting down and gives the task back without counting the attempt.
    released: bool = False


@rca_runner_router.post("/tasks/{task_id}/fail")
def fail(
    task_id: str, body: FailBody, project: RunnerProject, instance: Instance, db: Session = Depends(get_db)
) -> dict[str, Any]:
    task = _held(db, project, task_id, instance)
    rca.fail_task(db, task, error=body.error, retry=body.retry, now=rca.utcnow(), released=body.released)
    db.commit()
    return {"status": task.status}
