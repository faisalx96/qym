"""Project pages for Viz agent. Results and reviews have their own router."""

from __future__ import annotations

import hashlib
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response
from pydantic import Field
from sqlalchemy.orm import Session

from qym_platform.api.performance import Context, _forbidden
from qym_platform.api.performance_ingest import answers_refusals
from qym_platform.auth import Principal, require_ui_principal
from qym_platform.datetime_utils import utc_now_naive
from qym_platform.deps import get_db
from qym_platform.permissions import (
    VIEWER_DETAIL, is_project_manager, is_project_viewer,
    project_for_read_by_slug, require_project_writable,
)
from qym_platform.services import (
    viz_agent_pages as pages, viz_agent_runs as runs, viz_agent_settings as settings,
    viz_agent_workers as workers,
)
from qym_platform.services.performance_views import Access
from qym_platform.settings import PlatformSettings

BASE = "/api/projects/{project_slug}/viz-agent"
viz_agent_router = APIRouter(prefix=BASE, tags=["viz-agent"])


def _reader(
    project_slug: str, response: Response, db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Context:
    if not PlatformSettings().viz_agent_enabled:
        raise HTTPException(status_code=404, detail="Viz agent is switched off")
    project = project_for_read_by_slug(db, principal, project_slug)
    response.headers["Cache-Control"] = "private, no-store"
    return Context(project, principal, Access(
        writer=not is_project_viewer(db, principal, project.id),
        manager=is_project_manager(db, principal, project.id),
        archived=not project.is_active,
    ))


def _stopper(context: Context = Depends(_reader)) -> Context:
    if not context.access.writer:
        raise HTTPException(status_code=403, detail=VIEWER_DETAIL)
    return context


def _member(context: Context = Depends(_stopper), db: Session = Depends(get_db)) -> Context:
    require_project_writable(db, context.project.id)
    return context


def _manager(context: Context = Depends(_stopper), db: Session = Depends(get_db)) -> Context:
    if not context.access.manager:
        raise _forbidden("Only a project manager can do this.")
    require_project_writable(db, context.project.id)
    return context


@viz_agent_router.get("/home")
def home(context: Context = Depends(_reader), db: Session = Depends(get_db)) -> dict:
    return runs.home(db, context.project.id, context.access, utc_now_naive(), context.principal)


@viz_agent_router.get("/setup")
def setup(context: Context = Depends(_reader), db: Session = Depends(get_db)) -> dict:
    return runs.setup(db, context.project.id, context.access, utc_now_naive(), context.principal)


@viz_agent_router.get("/runs")
def history(
    page: int = Query(1, ge=1, le=2147483647), page_size: int = Query(20, ge=1, le=100),
    environment: Optional[str] = Query(None, max_length=200),
    context: Context = Depends(_reader), db: Session = Depends(get_db),
) -> dict:
    return runs.history(db, context.project.id, context.access, page, page_size, environment, context.principal)


@viz_agent_router.post("/runs", status_code=201)
@answers_refusals
def start_run(
    body: runs.StartRun, context: Context = Depends(_member), db: Session = Depends(get_db)
) -> dict:
    now = utc_now_naive()
    run = runs.start(db, context.project, context.principal.user.id, context.access, body, now)
    result = runs.run_summary(db, run, context.access, now)
    db.commit()
    return result


@viz_agent_router.post("/runs/{run_id}/stop")
@answers_refusals
def stop_run(
    run_id: str, context: Context = Depends(_stopper), db: Session = Depends(get_db)
) -> dict:
    now = utc_now_naive()
    run = runs.stop(db, context.project.id, run_id, context.principal, now)
    result = runs.run_summary(db, run, context.access, now)
    db.commit()
    return result


@viz_agent_router.get("/settings")
def get_settings(context: Context = Depends(_reader), db: Session = Depends(get_db)) -> dict:
    return settings.page(db, context.project.id, context.access, utc_now_naive())


@viz_agent_router.post("/settings", status_code=201)
@answers_refusals
def save_settings(
    body: settings.SaveSettings, context: Context = Depends(_manager), db: Session = Depends(get_db)
) -> dict:
    now = utc_now_naive()
    settings.save(db, context.project.id, body, context.principal.user.id, now)
    result = settings.page(db, context.project.id, context.access, now)
    db.commit()
    return result


@viz_agent_router.get("/settings/versions/{n}")
@answers_refusals
def get_settings_version(
    n: int, context: Context = Depends(_reader), db: Session = Depends(get_db),
    run: Optional[int] = Query(None, ge=1, le=2147483647),
) -> dict:
    version = settings.version(db, context.project.id, n)
    if run is not None:
        # Runs using the same settings version can have different pinned widths.
        scope = runs.visible_runs(db, context.project.id, context.principal)
        snapshot = runs.get_run(db, context.project.id, str(run), scope=scope)
        if snapshot.settings_version != n:
            raise HTTPException(status_code=404, detail="Settings version not found for this run")
        version["values"] = settings.pinned_values(snapshot.settings)
    return version


@viz_agent_router.get("/worker")
def get_worker(context: Context = Depends(_reader), db: Session = Depends(get_db)) -> dict:
    return workers.card(db, context.project.id, context.access, utc_now_naive())


class WorkerKey(settings.Values):
    api_key_id: Optional[str] = Field(min_length=1, max_length=36)


@viz_agent_router.put("/worker/key")
@answers_refusals
def choose_key(
    body: WorkerKey, context: Context = Depends(_manager), db: Session = Depends(get_db)
) -> dict:
    now = utc_now_naive()
    workers.choose_key(db, context.project.id, body.api_key_id, context.principal.user.id, now)
    card = workers.card(db, context.project.id, context.access, now)
    db.commit()
    return card


def _matches_etag(request: Request, etag: str) -> bool:
    return any(
        tag.strip().removeprefix("W/") in (etag, "*")
        for tag in request.headers.get("if-none-match", "").split(",")
    )


@viz_agent_router.get("/charts/{chart_id}/picture")
@answers_refusals
def picture(
    chart_id: str, request: Request, context: Context = Depends(_reader), db: Session = Depends(get_db)
) -> Response:
    row = runs.picture(db, context.project.id, chart_id, context.principal)
    etag = f'"{row.sha256}"'
    headers = {"Cache-Control": "private, no-cache", "ETag": etag, "X-Content-Type-Options": "nosniff"}
    if _matches_etag(request, etag):
        return Response(status_code=304, headers=headers)
    return Response(row.image, media_type=row.content_type, headers=headers)


@viz_agent_router.get("/charts/{chart_id}/page")
@answers_refusals
def page(
    chart_id: str, request: Request, context: Context = Depends(_reader), db: Session = Depends(get_db),
) -> Response:
    body = pages.read_page(db, context.project.id, chart_id, context.principal).encode("utf-8")
    etag = f'"{hashlib.sha256(body).hexdigest()}"'
    headers = {
        "Cache-Control": "private, no-cache",
        "ETag": etag,
        "Content-Security-Policy": pages.POLICY + "; sandbox allow-scripts",
        "X-Content-Type-Options": "nosniff",
    }
    if _matches_etag(request, etag):
        return Response(status_code=304, headers=headers)
    return Response(body, media_type="text/html; charset=utf-8", headers=headers)
