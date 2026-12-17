"""Manager-only settings. Project credentials are write-only and bound to a URL."""

import json
import time
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, SecretStr
from qym_platform.api.projects import _require_project_manager, require_project_writable
from qym_platform.auth import Principal, require_ui_principal
from qym_platform.db.models import AuditLog, PlatformSetting, Project, UserRole
from qym_platform.deps import get_db
from qym_platform.secrets import encrypt_llm_api_key, encryption_available
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .configuration import (
    TOOLS,
    TOOLS_KEY,
    Config,
    QymTools,
    allowed_tools,
    connections,
)
from .store import ACTIVE, AgentSettings, jobs, project

router = APIRouter(prefix="/v1/projects/{project_id}/rca")
admin = APIRouter(prefix="/v1/admin/rca-tools")
LABELS = {"run_details": "Run details", "commit_results": "Commit results"}


class Allowed(BaseModel):
    run_details: bool = False
    commit_results: bool = False


@admin.get("")
def get_allowed(
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
):
    if principal.user.role != UserRole.ADMIN:
        raise HTTPException(403, "Admin only")
    return allowed_tools(db)


@admin.put("")
def set_allowed(
    req: Allowed,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
):
    """Which built-in agent tools project managers may enable."""
    if principal.user.role != UserRole.ADMIN:
        raise HTTPException(403, "Admin only")
    before = allowed_tools(db)
    row = db.get(PlatformSetting, TOOLS_KEY)
    if not row:
        row = PlatformSetting(key=TOOLS_KEY)
        db.add(row)
    row.value = json.dumps(req.model_dump(), sort_keys=True)
    db.add(
        AuditLog(
            actor_user_id=principal.user.id,
            action="rca:allow_tools",
            entity_type="platform",
            entity_id=TOOLS_KEY,
            before=before,
            after=req.model_dump(),
        )
    )
    db.commit()
    return allowed_tools(db)


class Update(BaseModel):
    version: int = Field(0, ge=0)
    config: Config = Field(default_factory=Config)
    credentials: dict[str, SecretStr] = Field(default_factory=dict, max_length=13)


class TestAgent(BaseModel):
    smoke: bool = False
    version: int = Field(0, ge=0)
    langfuse_id: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,160}$")
    datadog_id: str = Field("", pattern=r"^[0-9a-fA-F]{0,32}$")


def info(row, project_id, db):
    return dict(
        allowed=allowed_tools(db),
        # Saving cancels these, so the page asks first.
        running=db.scalar(
            select(func.count())
            .select_from(jobs)
            .where(jobs.c.project == project_id, jobs.c.status.in_(ACTIVE))
        ),
        version=row.version if row else 0,
        config=row.config if row else Config().model_dump(),
        stored=sorted(row.credentials) if row else [],
        check=(
            {
                k: v
                for k, v in row.check.items()
                if k in ("status", "results", "tools", "started")
            }
            if row
            else {}
        ),
        legacy=not row and project() == project_id,
        encryption=encryption_available(),
    )


def locked(db, principal, project_id, version):
    _require_project_manager(db, principal, project_id)
    db.query(Project).filter_by(id=project_id).with_for_update().one()
    require_project_writable(db, project_id)
    row = db.get(AgentSettings, project_id, with_for_update=True)
    if (row.version if row else 0) != version:
        raise HTTPException(409, "Settings changed. Reload before saving.")
    return row


@router.get("")
def get_settings(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
):
    _require_project_manager(db, principal, project_id)
    return info(db.get(AgentSettings, project_id), project_id, db)


@router.put("")
def save_settings(
    project_id: str,
    req: Update,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
):
    row = locked(db, principal, project_id, req.version)
    config = req.config
    try:
        connections(db, project_id, config)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    permitted = allowed_tools(db)
    for name in TOOLS:
        if getattr(config.qym, name).enabled and not permitted[name]:
            raise HTTPException(
                422,
                LABELS[name]
                + " is not allowed on this platform. Turn it off, or ask a platform admin to allow it.",
            )
    prior = Config.model_validate(row.config).bindings() if row else {}
    tokens = {}
    for name, url in config.bindings().items():
        if not url:
            continue
        if name in req.credentials:
            value = req.credentials[name].get_secret_value().strip()
            if value:
                if len(value) > 8192 or "\n" in value or "\r" in value:
                    raise HTTPException(422, "Invalid credential")
                if not encryption_available():
                    raise HTTPException(
                        409,
                        "Enable Qym connection encryption before saving credentials",
                    )
                tokens[name] = encrypt_llm_api_key(value)
        elif row and name in row.credentials:
            if url != prior.get(name):
                raise HTTPException(
                    422,
                    "Re-enter or remove the saved credential for the changed endpoint",
                )
            tokens[name] = row.credentials[name]
    for enabled, keys, label in (
        (config.langfuse.enabled, ["lf_public", "lf_secret"], "Langfuse"),
        (config.datadog.enabled, ["dd_api", "dd_app"], "Datadog"),
        (config.dataiku.enabled, ["dss"], "Dataiku"),
    ):
        if enabled and any(k not in tokens for k in keys):
            raise HTTPException(422, "Complete the credentials for " + label)
    if not row:
        row = AgentSettings(project_id=project_id)
        db.add(row)
    row.version = req.version + 1
    row.config = config.model_dump()
    if config.qym == QymTools():
        # An older worker or API rejects keys it does not know. Settings that
        # leave the built-in tools off stay readable after a rollback.
        row.config.pop("qym")
    if config.retries == Config.model_fields["retries"].default:
        row.config.pop("retries")
    row.credentials = tokens
    row.check = {}
    row.check_due = None
    db.add(
        AuditLog(
            actor_user_id=principal.user.id,
            action="rca:configure",
            entity_type="project",
            entity_id=project_id,
            before={"version": req.version},
            after={"version": row.version, "enabled": config.enabled},
        )
    )
    db.flush()
    data = info(row, project_id, db)
    db.commit()
    return data


@router.post("/test", status_code=202)
def test_agent(
    project_id: str,
    req: TestAgent,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
):
    row = locked(db, principal, project_id, req.version)
    if not row:
        raise HTTPException(409, "Save settings before testing")
    now = time.time()
    if row.check_due and now - row.check["started"] < 300:
        raise HTTPException(409, "A connection test is already in progress")
    row.check = dict(
        status="Queued",
        started=now,
        id=uuid.uuid4().hex,
        smoke=req.smoke,
        langfuse_id=req.langfuse_id,
        datadog_id=req.datadog_id,
        # The built-in tools are tested with this person's access.
        requester=principal.user.id,
        auth_type=principal.auth_type,
    )
    row.check_due = now
    db.flush()
    data = info(row, project_id, db)
    db.commit()
    return data
