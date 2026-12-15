"""Manager-only settings. Project credentials are write-only and bound to a URL."""

import time
import uuid

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, SecretStr
from qym_platform.api.projects import _require_project_manager, require_project_writable
from qym_platform.auth import Principal, require_ui_principal
from qym_platform.db.models import AuditLog, Project
from qym_platform.deps import get_db
from qym_platform.secrets import encrypt_llm_api_key, encryption_available
from sqlalchemy.orm import Session

from .configuration import Config, connections
from .store import AgentSettings, project

router = APIRouter(prefix="/v1/projects/{project_id}/rca")


class Update(BaseModel):
    version: int = Field(0, ge=0)
    config: Config = Field(default_factory=Config)
    credentials: dict[str, SecretStr] = Field(default_factory=dict, max_length=13)


class TestAgent(BaseModel):
    smoke: bool = False
    version: int = Field(0, ge=0)
    langfuse_id: str = Field("", pattern=r"^[A-Za-z0-9_-]{0,160}$")
    datadog_id: str = Field("", pattern=r"^[0-9a-fA-F]{0,32}$")


def info(row, project_id):
    return dict(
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
    return info(db.get(AgentSettings, project_id), project_id)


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
    data = info(row, project_id)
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
    )
    row.check_due = now
    db.flush()
    data = info(row, project_id)
    db.commit()
    return data
