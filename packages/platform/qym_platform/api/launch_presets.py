"""Launch presets and the "Run an evaluation" page (``services/launch_presets``).

Routes under ``/v1/projects/{project_id}/launch-presets``:

- ``GET``: members list the enabled presets; managers list all of them
  (``can_manage``).
- ``POST``, ``PUT /{id}``, ``DELETE /{id}``: project managers, the same role that
  publishes an environment's official defaults.
- ``GET /{id}``: one preset with the starting value of each field.
- ``POST /{id}/run``: a member starts it with ``{"values": {pointer: value}}``;
  only the preset's fields are accepted. The role is the experiment launch's
  (a member; a Viewer is refused). While the caller's earlier launch of the same
  preset is queued or running, it is returned with ``"existing": true`` and nothing
  new is created.

``GET /v1/projects/{project_id}/launch-runs`` lists launches with their status in
plain words, the runs ahead of a waiting one and, when done, the results summary.
Members see their own; managers may pass ``everyone=true``.
"""

from __future__ import annotations

from typing import Any, Dict, List, Optional

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from qym_platform.api.eval_environments import EvalClientFactory, get_eval_client_factory
from qym_platform.api.experiments import ExperimentCreateRequest, launch_experiment
from qym_platform.api.projects import _require_project_access, _require_project_manager
from qym_platform.auth import Principal, require_ui_principal
from qym_platform.datetime_utils import to_api_timestamp, utc_now_naive
from qym_platform.db.models import (
    AuditLog,
    EvalConfigPreset,
    EvalEnvironment,
    EvalExperiment,
    EvalLaunchPreset,
    EvalLaunchPresetRun,
)
from qym_platform.deps import get_db
from qym_platform.permissions import is_project_manager, require_project_writable
from qym_platform.services import launch_presets as svc
from qym_platform.services.launch_presets import LaunchPresetError
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from qym_platform.log import get_logger

logger = get_logger(__name__)

router = APIRouter()

_PREFIX = "/v1/projects/{project_id}/launch-presets"


class LaunchPresetBody(BaseModel):
    name: str = Field(..., max_length=200)
    description: str = Field(default="", max_length=5000)
    environment_id: str = Field(..., max_length=36)
    config_preset_id: str = Field(..., max_length=36)
    config_preset_version: Optional[int] = Field(default=None, ge=1)
    dataset: Optional[str] = Field(default=None, max_length=500)
    dataset_version: Optional[str] = Field(default=None, max_length=100)
    max_concurrency: Optional[int] = Field(default=None, ge=1, le=svc.MAX_CONCURRENCY_LIMIT)
    # ``Any`` so a malformed list gets our plain message, never a validation echo.
    fields: Any = None
    summary_metrics: Any = None
    enabled: bool = True


class LaunchBody(BaseModel):
    values: Dict[str, Any] = Field(default_factory=dict)


def _http(exc: LaunchPresetError) -> HTTPException:
    return HTTPException(status_code=exc.status_code, detail=exc.detail)


def _get(db: Session, project_id: str, preset_id: str, *, lock: bool = False) -> EvalLaunchPreset:
    query = db.query(EvalLaunchPreset).filter(
        EvalLaunchPreset.id == preset_id, EvalLaunchPreset.project_id == project_id
    )
    if lock:
        query = query.with_for_update()
    preset = query.first()
    if preset is None:
        raise HTTPException(status_code=404, detail="Evaluation not found")
    return preset


def _payload(
    db: Session,
    preset: EvalLaunchPreset,
    *,
    can_manage: bool,
    with_defaults: bool = False,
) -> Dict[str, Any]:
    env = db.get(EvalEnvironment, preset.environment_id)
    config_preset = db.get(EvalConfigPreset, preset.config_preset_id)
    payload: Dict[str, Any] = {
        "id": preset.id,
        "name": preset.name,
        "description": preset.description or "",
        "enabled": bool(preset.enabled),
        "environment_id": preset.environment_id,
        "environment_name": env.name if env else None,
        "dataset": preset.dataset,
        "dataset_version": preset.dataset_version,
        "fields": list(preset.fields or []),
        "summary_metrics": list(preset.summary_metrics or []),
        "updated_at": to_api_timestamp(preset.updated_at),
    }
    if can_manage:
        payload.update(
            {
                "config_preset_id": preset.config_preset_id,
                "config_preset_name": config_preset.name if config_preset else None,
                "config_preset_kind": (
                    config_preset.kind.value if config_preset is not None else None
                ),
                "config_preset_version": preset.config_preset_version,
                "max_concurrency": preset.max_concurrency,
            }
        )
    if with_defaults:
        payload["defaults"] = svc.field_defaults(db, preset, env)
    return payload


def _apply(
    db: Session, project_id: str, preset: EvalLaunchPreset, body: LaunchPresetBody
) -> None:
    name = svc._text(body.name, "Name", 200, required=True)
    if svc.name_taken(db, project_id, name, exclude_id=preset.id):
        raise LaunchPresetError(409, "Another evaluation already has this name")
    env, config_preset, version = svc.resolve_source(
        db, project_id, body.environment_id, body.config_preset_id, body.config_preset_version
    )
    fields = svc.apply_schema_types(db, env, svc.normalize_fields(body.fields))
    if body.dataset and any(f["pointer"] == svc.DATASET_POINTER for f in fields):
        # Both would set the dataset; the field's default plays the fixed dataset's role.
        raise LaunchPresetError(
            422, "Set either a fixed dataset or a dataset field, not both"
        )
    preset.name = name
    preset.description = svc._text(body.description, "Description", 5000)
    preset.environment_id = env.id
    preset.config_preset_id = config_preset.id
    preset.config_preset_version = version
    preset.dataset = (body.dataset or "").strip() or None
    preset.dataset_version = (body.dataset_version or "").strip() or None
    preset.max_concurrency = body.max_concurrency
    preset.fields = fields
    preset.summary_metrics = svc.normalize_summary_metrics(body.summary_metrics)
    preset.enabled = body.enabled


def _audit(db: Session, principal: Principal, action: str, preset_id: str, after: Dict[str, Any]) -> None:
    db.add(
        AuditLog(
            actor_user_id=principal.user.id,
            action=action,
            entity_type="eval_launch_preset",
            entity_id=preset_id,
            before={},
            after=after,
        )
    )


def _commit(db: Session) -> None:
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="Another evaluation already has this name"
        ) from None


# --------------------------------------------------------------------------- routes


@router.get(_PREFIX)
def list_launch_presets(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    can_manage = is_project_manager(db, principal, project_id)
    query = db.query(EvalLaunchPreset).filter(EvalLaunchPreset.project_id == project_id)
    if not can_manage:
        query = query.filter(EvalLaunchPreset.enabled.is_(True))
    presets = query.order_by(EvalLaunchPreset.name, EvalLaunchPreset.id).all()
    return {
        "can_manage": can_manage,
        "presets": [_payload(db, p, can_manage=can_manage) for p in presets],
    }


@router.post(_PREFIX)
def create_launch_preset(
    project_id: str,
    body: LaunchPresetBody,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    now = utc_now_naive()
    preset = EvalLaunchPreset(
        project_id=project_id,
        created_by_user_id=principal.user.id,
        updated_by_user_id=principal.user.id,
        created_at=now,
        updated_at=now,
    )
    try:
        _apply(db, project_id, preset, body)
    except LaunchPresetError as exc:
        raise _http(exc)
    db.add(preset)
    db.flush()
    _audit(db, principal, "eval_launch_preset.created", preset.id, {"name": preset.name})
    _commit(db)
    db.refresh(preset)
    return _payload(db, preset, can_manage=True, with_defaults=True)


@router.get(_PREFIX + "/{preset_id}")
def get_launch_preset(
    project_id: str,
    preset_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    can_manage = is_project_manager(db, principal, project_id)
    preset = _get(db, project_id, preset_id)
    if not preset.enabled and not can_manage:
        raise HTTPException(status_code=404, detail="Evaluation not found")
    return _payload(db, preset, can_manage=can_manage, with_defaults=True)


@router.put(_PREFIX + "/{preset_id}")
def update_launch_preset(
    project_id: str,
    preset_id: str,
    body: LaunchPresetBody,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    preset = _get(db, project_id, preset_id, lock=True)
    try:
        _apply(db, project_id, preset, body)
    except LaunchPresetError as exc:
        db.rollback()
        raise _http(exc)
    preset.updated_by_user_id = principal.user.id
    preset.updated_at = utc_now_naive()
    _audit(db, principal, "eval_launch_preset.updated", preset.id, {"name": preset.name})
    _commit(db)
    db.refresh(preset)
    return _payload(db, preset, can_manage=True, with_defaults=True)


@router.delete(_PREFIX + "/{preset_id}")
def delete_launch_preset(
    project_id: str,
    preset_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    preset = _get(db, project_id, preset_id, lock=True)
    _audit(db, principal, "eval_launch_preset.deleted", preset.id, {"name": preset.name})
    db.delete(preset)
    db.commit()
    return {"deleted": True, "id": preset_id}


@router.post(_PREFIX + "/{preset_id}/run")
def run_launch_preset(
    project_id: str,
    preset_id: str,
    body: LaunchBody,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
    client_factory: EvalClientFactory = Depends(get_eval_client_factory),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    require_project_writable(db, project_id)
    can_manage = is_project_manager(db, principal, project_id)
    # Locked until this launch commits: a second click waits here, then finds the
    # first launch below instead of creating another experiment.
    preset = _get(db, project_id, preset_id, lock=True)
    if not preset.enabled:
        raise HTTPException(status_code=404, detail="Evaluation not found")
    existing = svc.active_launch(db, preset.id, principal.user.id)
    if existing is not None:
        link = (
            db.query(EvalLaunchPresetRun)
            .filter(EvalLaunchPresetRun.experiment_id == existing.id)
            .one()
        )
        db.rollback()
        row = _rows(db, [link], show_details=can_manage)[0]
        return {"existing": True, "launch": row}
    env = db.get(EvalEnvironment, preset.environment_id)
    if env is None:
        raise HTTPException(status_code=404, detail="Evaluation not found")
    try:
        built = svc.build_spec(db, preset, env, body.values)
    except LaunchPresetError as exc:
        db.rollback()
        raise _http(exc)
    config_preset = db.get(EvalConfigPreset, preset.config_preset_id)
    kind = config_preset.kind.value if config_preset is not None else "saved"
    user = principal.user
    request = ExperimentCreateRequest(
        name=svc.experiment_name(preset, user.display_name or user.email or "member"),
        description=f"Started from the evaluation “{preset.name}”.",
        environment_ids=[env.id],
        spec=built.spec,
        base_source={"kind": kind, "preset_version_id": built.version.id},
    )
    values = {k: v for k, v in body.values.items()}
    link_holder: Dict[str, EvalLaunchPresetRun] = {}

    def _link(experiment: EvalExperiment) -> None:
        link = EvalLaunchPresetRun(
            launch_preset_id=preset.id,
            experiment_id=experiment.id,
            user_id=user.id,
            values=values,
            created_at=utc_now_naive(),
        )
        db.add(link)
        link_holder["link"] = link

    try:
        launch_experiment(
            project_id, request, db, principal, client_factory, on_created=_link
        )
    except HTTPException as exc:
        db.rollback()
        if exc.status_code == 422:
            raise HTTPException(
                status_code=422, detail=svc.plain_launch_errors(preset, exc.detail)
            ) from None
        if exc.status_code == 429:
            raise HTTPException(
                status_code=429,
                detail="You started many evaluations in the last hour. Try again later.",
                headers=exc.headers,
            ) from None
        raise
    logger.info("Launch preset %s started by user %s", preset.id, user.id)
    row = _rows(db, [link_holder["link"]], show_details=can_manage)[0]
    return {"existing": False, "launch": row, "dropped": built.dropped}


def _rows(
    db: Session, links: List[EvalLaunchPresetRun], *, show_details: bool
) -> List[Dict[str, Any]]:
    preset_ids = {link.launch_preset_id for link in links}
    presets = {
        p.id: p
        for p in db.query(EvalLaunchPreset).filter(EvalLaunchPreset.id.in_(preset_ids))
    } if preset_ids else {}
    rows = svc.launch_rows(db, links, presets=presets, show_details=show_details)
    for row in rows:
        row["created_at"] = to_api_timestamp(row["created_at"])
    return rows


@router.get("/v1/projects/{project_id}/launch-runs")
def list_launch_runs(
    project_id: str,
    preset_id: Optional[str] = Query(None, max_length=36),
    everyone: bool = Query(False),
    limit: int = Query(20, ge=1, le=100),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    can_manage = is_project_manager(db, principal, project_id)
    query = (
        db.query(EvalLaunchPresetRun)
        .join(EvalLaunchPreset, EvalLaunchPreset.id == EvalLaunchPresetRun.launch_preset_id)
        .filter(EvalLaunchPreset.project_id == project_id)
    )
    if preset_id:
        query = query.filter(EvalLaunchPresetRun.launch_preset_id == preset_id)
    if not (everyone and can_manage):
        query = query.filter(EvalLaunchPresetRun.user_id == principal.user.id)
    links = (
        query.order_by(EvalLaunchPresetRun.created_at.desc(), EvalLaunchPresetRun.id)
        .limit(limit)
        .all()
    )
    return {"launches": _rows(db, links, show_details=can_manage)}
