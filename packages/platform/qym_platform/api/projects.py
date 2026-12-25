from __future__ import annotations

import hashlib
import json
import re
from datetime import timedelta
from typing import Any, Dict, Iterable, Optional
from uuid import NAMESPACE_URL, uuid5

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from qym_platform.auth import Principal, require_ui_principal
from qym_platform.datetime_utils import to_api_timestamp, utc_now_naive
from qym_platform.db.models import (
    AnalyzerDocument,
    ApiKey,
    AuditLog,
    Dataset,
    DatasetAlias,
    DatasetItem,
    DatasetItemRevision,
    DatasetReadToken,
    EvalExperiment,
    DatasetVersion,
    DatasetVersionChange,
    LiveCanaryResult,
    LiveChartImage,
    LiveChartSnapshot,
    LiveChartStyle,
    LiveDay,
    LiveJob,
    LiveMetricSpec,
    LiveSource,
    LiveTurn,
    LiveTurnScore,
    LiveWorkerEvent,
    LiveWorkerSettings,
    PerformanceEvent,
    PerformanceLogLine,
    PerformanceQuestion,
    PerformanceDashboardStep,
    PerformanceReport,
    PerformanceRun,
    PerformanceRunner,
    PerformanceTarget,
    PerformanceTargetToken,
    Project,
    ProjectAnalysisCategoryCatalogVersion,
    ProjectAnalysisPromptSettings,
    ProjectAnalysisRuleAlias,
    ProjectAnalysisRuleMergeParent,
    ProjectAnalysisRuleVersion,
    ProjectLlmConnection,
    ProjectMembership,
    ProjectRole,
    Run,
    RunWorkflowStatus,
    User,
    UserRole,
    VizAgentChart,
    VizAgentPicture,
    VizAgentReview,
    VizAgentRun,
    VizAgentSettings,
    VizAgentWorker,
)
from qym_platform.deps import get_db
from qym_platform.llm_endpoint_security import (
    DEFAULT_LLM_BASE_URL,
    KEY_FOR_NEW_HOST_MESSAGE,
    LlmEndpointValidationError,
    create_llm_http_client,
    experiment_base_url_needs_https,
    key_host_changed,
    validate_llm_base_url,
)
from qym_platform.openai_compat import create_chat_completion_compat
from qym_platform.permissions import (
    can_manage_project_members,
    get_project_membership,
    has_project_access,
    is_platform_admin,
    is_project_manager,
    require_project_writable,
)
from qym_platform.secrets import (
    build_llm_config_storage,
    encryption_available,
    resolve_llm_api_key,
)
from qym_platform.security import generate_api_key
from qym_platform.log import get_logger
from qym_platform.settings import PlatformSettings
from qym_platform.services import dataset_read_tokens
from qym_platform.services.correction_rules import CORRECTION_APPROVERS, correction_rules
from qym_platform.services.analysis_prompts import (
    DEFAULT_ANALYSIS_PROMPTS,
    serialize_analysis_prompt_settings,
)
from qym_platform.services.llm_connections import project_connections_query
from qym_platform.services.metric_directions import (
    DIRECTIONS as METRIC_DIRECTIONS,
    metric_directions,
    metric_directions_for,
    set_metric_direction,
)
from qym_platform.services.retention import resume_purge_clocks
from qym_platform.services.root_cause_categories import DEFAULT_ROOT_CAUSE_TAXONOMY
from sqlalchemy import and_, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, load_only

logger = get_logger(__name__)

router = APIRouter()


def _slugify(value: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", (value or "").strip().lower()).strip("-")
    return slug or "project"


def _require_admin(principal: Principal) -> None:
    if principal.user.role != UserRole.ADMIN:
        raise HTTPException(status_code=403, detail="Admin only")


def _add_default_analysis_rule_version(
    db: Session,
    *,
    project_id: str,
    actor_user_id: str,
) -> None:
    """Give every new project one editable rules version."""
    db.add(
        ProjectAnalysisRuleVersion(
            project_id=project_id,
            version=1,
            name="v1",
            rules=[],
            source="manual",
            created_by_user_id=actor_user_id,
        )
    )


def _add_default_analysis_category_catalog(
    db: Session,
    *,
    project_id: str,
    actor_user_id: str,
) -> None:
    """Create the first active catalog without scanning any run items."""
    categories = list(DEFAULT_ROOT_CAUSE_TAXONOMY)
    entries = [
        {
            "id": str(
                uuid5(NAMESPACE_URL, f"qym-category:{project_id}:{category.casefold()}")
            ),
            "label": category,
            "status": "active",
        }
        for category in categories
    ]
    taxonomy = {
        category: dict(DEFAULT_ROOT_CAUSE_TAXONOMY[category])
        for category in categories
    }
    payload = {
        "categories": categories,
        "category_entries": entries,
        "category_details_map": {},
        "category_taxonomy": taxonomy,
        "max_root_cause_categories": 3,
    }
    content_hash = hashlib.sha256(
        json.dumps(
            payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False
        ).encode("utf-8")
    ).hexdigest()
    db.add(
        ProjectAnalysisCategoryCatalogVersion(
            project_id=project_id,
            version=1,
            categories=categories,
            category_entries=entries,
            category_details_map={},
            category_taxonomy=taxonomy,
            max_root_cause_categories=3,
            content_hash=content_hash,
            source="system",
            is_active=True,
            created_by_user_id=actor_user_id,
        )
    )


def _get_project(db: Session, project_id: str) -> Project:
    project = db.query(Project).filter(Project.id == project_id).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _get_project_for_update(db: Session, project_id: str) -> Project:
    """Lock the project row and read its current lifecycle state.

    PATCH, archive and unarchive read is_active and archived_at and then
    credit purge clocks and write an audit row. With the lock, concurrent
    requests take turns, so one archive interval is credited only once.
    """
    project = (
        db.query(Project)
        .filter(Project.id == project_id)
        .populate_existing()
        .with_for_update()
        .first()
    )
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _get_project_by_slug(db: Session, slug: str) -> Project:
    project = db.query(Project).filter(Project.slug == slug).first()
    if not project:
        raise HTTPException(status_code=404, detail="Project not found")
    return project


def _require_project_access(
    db: Session, principal: Principal, project_id: str
) -> Project:
    project = _get_project(db, project_id)
    if not has_project_access(db, principal, project.id):
        raise HTTPException(status_code=403, detail="Access denied")
    return project


def _require_project_manager(
    db: Session, principal: Principal, project_id: str
) -> Project:
    project = _require_project_access(db, principal, project_id)
    if not is_project_manager(db, principal, project.id):
        raise HTTPException(status_code=403, detail="Project manager access required")
    return project


def _validate_llm_base_url(value: str, settings: PlatformSettings) -> str:
    """Validate an outbound LLM endpoint and block private-network SSRF by default."""
    try:
        return validate_llm_base_url(
            value, allow_private=settings.allow_private_llm_base_urls
        )
    except LlmEndpointValidationError as exc:
        raise HTTPException(
            status_code=400,
            detail=str(exc),
        )


def _membership_role(db: Session, principal: Principal, project_id: str) -> str:
    if principal.user.role == UserRole.ADMIN:
        return ProjectRole.MANAGER.value
    membership = get_project_membership(db, principal.user.id, project_id)
    return membership.role.value if membership else ""


def _project_member_counts(db: Session, project_ids: Iterable[str]) -> Dict[str, int]:
    ids = [project_id for project_id in project_ids if project_id]
    if not ids:
        return {}
    rows = (
        db.query(ProjectMembership.project_id, func.count(ProjectMembership.id))
        .filter(ProjectMembership.project_id.in_(ids))
        .group_by(ProjectMembership.project_id)
        .all()
    )
    return {project_id: int(count) for project_id, count in rows}


def _project_run_counts(db: Session, project_ids: Iterable[str]) -> Dict[str, int]:
    ids = [project_id for project_id in project_ids if project_id]
    if not ids:
        return {}
    rows = (
        db.query(Run.project_id, func.count(Run.id))
        .filter(Run.project_id.in_(ids), Run.deleted_at.is_(None))
        .group_by(Run.project_id)
        .all()
    )
    return {project_id: int(count) for project_id, count in rows}


def _project_payload(
    db: Session,
    project: Project,
    principal: Principal,
    *,
    member_counts: Optional[Dict[str, int]] = None,
    run_counts: Optional[Dict[str, int]] = None,
    role: Optional[str] = None,
    directions: Optional[Dict[str, Dict[str, str]]] = None,
    settings: Optional[PlatformSettings] = None,
) -> Dict[str, Any]:
    member_count = (
        int(member_counts[project.id])
        if member_counts is not None and project.id in member_counts
        else db.query(ProjectMembership)
        .filter(ProjectMembership.project_id == project.id)
        .count()
    )
    run_count = (
        int(run_counts[project.id])
        if run_counts is not None and project.id in run_counts
        else db.query(Run.id)
        .filter(Run.project_id == project.id, Run.deleted_at.is_(None))
        .count()
    )
    return {
        "id": project.id,
        "name": project.name,
        "slug": project.slug,
        "is_active": project.is_active,
        "viz_agent_enabled": (settings or PlatformSettings()).viz_agent_enabled,
        "member_count": member_count,
        "run_count": run_count,
        "role": (
            role if role is not None else _membership_role(db, principal, project.id)
        ),
        "created_at": to_api_timestamp(project.created_at),
        "updated_at": to_api_timestamp(project.updated_at),
        # Who may decide diagnosis corrections (C074).
        **correction_rules(project),
        # The direction saved for metrics that declare none (C129).
        "metric_directions": (
            directions.get(project.id, {})
            if directions is not None
            else metric_directions(db, project.id)
        ),
    }


def serialize_project_payloads(
    db: Session, projects: Iterable[Project], principal: Principal
) -> list[Dict[str, Any]]:
    project_list = list(projects)
    if not project_list:
        return []

    project_ids = [project.id for project in project_list]
    member_counts = _project_member_counts(db, project_ids)
    run_counts = _project_run_counts(db, project_ids)
    directions = metric_directions_for(db, project_ids)

    if principal.user.role == UserRole.ADMIN:
        role_map = {project.id: ProjectRole.MANAGER.value for project in project_list}
    else:
        role_rows = (
            db.query(ProjectMembership.project_id, ProjectMembership.role)
            .filter(
                ProjectMembership.user_id == principal.user.id,
                ProjectMembership.project_id.in_(project_ids),
            )
            .all()
        )
        role_map = {
            project_id: role.value if hasattr(role, "value") else str(role)
            for project_id, role in role_rows
        }

    settings = PlatformSettings()
    return [
        _project_payload(
            db,
            project,
            principal,
            member_counts=member_counts,
            run_counts=run_counts,
            role=role_map.get(project.id, ""),
            directions=directions,
            settings=settings,
        )
        for project in project_list
    ]


def _can_create_project(db: Session, principal: Principal) -> bool:
    if principal.user.role == UserRole.ADMIN:
        return True
    return (
        db.query(ProjectMembership.id)
        .filter(
            ProjectMembership.user_id == principal.user.id,
            ProjectMembership.role == ProjectRole.MANAGER,
        )
        .first()
        is not None
    )


def _serialize_member(member: ProjectMembership, user: User) -> Dict[str, Any]:
    return {
        "user_id": user.id,
        "email": user.email,
        "display_name": user.display_name,
        "role": member.role.value,
        "is_active": bool(user.is_active),
        "created_at": to_api_timestamp(member.created_at),
        "updated_at": to_api_timestamp(member.updated_at),
    }


def _ensure_not_last_manager(
    db: Session, project_id: str, target_user_id: str, next_role: Optional[ProjectRole]
) -> None:
    current = (
        db.query(ProjectMembership)
        .filter(
            ProjectMembership.project_id == project_id,
            ProjectMembership.user_id == target_user_id,
        )
        .first()
    )
    if not current or current.role != ProjectRole.MANAGER:
        return
    if next_role == ProjectRole.MANAGER:
        return
    manager_count = (
        db.query(ProjectMembership)
        .filter(
            ProjectMembership.project_id == project_id,
            ProjectMembership.role == ProjectRole.MANAGER,
        )
        .count()
    )
    if manager_count <= 1:
        raise HTTPException(
            status_code=400, detail="Project must retain at least one manager"
        )


class CreateProjectRequest(BaseModel):
    name: str
    slug: Optional[str] = None


class UpdateProjectRequest(BaseModel):
    name: Optional[str] = None
    slug: Optional[str] = None
    is_active: Optional[bool] = None


class UpsertMembershipRequest(BaseModel):
    user_id: str
    role: ProjectRole = ProjectRole.MEMBER


class UpdateMembershipRequest(BaseModel):
    role: ProjectRole


class CreateDatasetReadTokenRequest(BaseModel):
    name: str = Field(default="Evaluation Service", min_length=1, max_length=200)


class CreateProjectKeyRequest(BaseModel):
    name: str = Field(default="default")
    # Scopes are no longer enforced (any valid key has full project access), but we still
    # record a full scope set so keys behave correctly if enforcement is ever reinstated.
    scopes: list[str] = Field(
        default_factory=lambda: [
            "runs:write",
            "runs:read",
            "datasets:read",
            "datasets:write",
            "datasets:delete",
        ]
    )


class LlmConnectionRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=200)
    llm_base_url: str = Field(default="https://api.openai.com/v1")
    llm_model: str = Field(default="gpt-4o-mini")
    # New key, or the sentinel "__KEEP__" on edit to preserve the stored key, or "" to clear.
    # A new scheme, host or port refuses "__KEEP__" and "": the key must be sent again.
    llm_api_key: str = Field(default="")
    # Offered in the experiments model picker. Omitted on create means true; omitted on
    # edit keeps the stored value.
    available_for_experiments: Optional[bool] = None


class UpdateLlmConnectionRequest(LlmConnectionRequest):
    expected_updated_at: Optional[str] = None


class AnalysisPromptSettingsRequest(BaseModel):
    """Editable system prompts for the three analysis agents."""

    llm_analyzer: str = Field(..., min_length=1)
    aggregator: str = Field(..., min_length=1)
    rules_writer: str = Field(..., min_length=1)


class AnalysisPromptUpdateRequest(BaseModel):
    """A single prompt update used by the prompt editor."""

    value: str = Field(..., min_length=1)


ANALYSIS_PROMPT_FIELDS = {
    "llm_analyzer": ("llm_analyzer_system_prompt", "LLM analyzer"),
    "aggregator": ("aggregator_system_prompt", "Aggregator"),
    "rules_writer": ("rules_writer_system_prompt", "Rules writer"),
}


def _normalise_analysis_prompt(value: str, label: str) -> str:
    prompt = str(value or "").strip()
    if not prompt:
        raise HTTPException(status_code=422, detail=f"{label} prompt cannot be empty")
    return prompt


def _serialize_connection(conn: ProjectLlmConnection) -> Dict[str, Any]:
    return {
        "id": conn.id,
        "project_id": conn.project_id,
        "name": conn.name,
        "llm_base_url": conn.llm_base_url,
        "llm_model": conn.llm_model,
        "llm_api_key_set": bool(conn.llm_api_key_encrypted),
        "llm_api_key_hint": (
            ("••••" + conn.llm_api_key_last4) if conn.llm_api_key_last4 else ""
        ),
        "is_default": conn.is_default,
        "available_for_experiments": conn.available_for_experiments is not False,
        "created_at": to_api_timestamp(conn.created_at),
        "updated_at": to_api_timestamp(conn.updated_at),
    }


def _get_connection(
    db: Session, project_id: str, connection_id: str
) -> ProjectLlmConnection:
    conn = (
        db.query(ProjectLlmConnection)
        .filter(
            ProjectLlmConnection.id == connection_id,
            ProjectLlmConnection.project_id == project_id,
        )
        .first()
    )
    if not conn:
        raise HTTPException(status_code=404, detail="LLM connection not found")
    return conn


def _apply_connection_key(
    conn: ProjectLlmConnection,
    req: LlmConnectionRequest,
    *,
    is_new: bool,
    settings: PlatformSettings,
) -> None:
    """Set name/base_url/model/availability and resolve the key (new / keep / clear).

    A stored key stays bound to the host it was entered for: an edit that moves the
    base URL to another scheme, host or port must send the key again (C004).
    """
    base_url = _validate_llm_base_url(req.llm_base_url, settings)
    api_key = req.llm_api_key.strip()
    if (
        not is_new
        and conn.llm_api_key_encrypted
        and (api_key == "__KEEP__" or not api_key)
        and key_host_changed(conn.llm_base_url or DEFAULT_LLM_BASE_URL, base_url)
    ):
        raise HTTPException(status_code=400, detail=KEY_FOR_NEW_HOST_MESSAGE)
    conn.name = req.name.strip()
    conn.llm_base_url = base_url
    conn.llm_model = req.llm_model.strip()
    # Experiments need HTTPS (analyzer use keeps accepting public http://).
    plain_http = experiment_base_url_needs_https(
        conn.llm_base_url, allow_private=settings.allow_private_llm_base_urls
    )
    if req.available_for_experiments and plain_http:
        raise HTTPException(
            status_code=400,
            detail=(
                "Only https:// connections can be available for experiments. Use an "
                'https:// base URL or turn off "Available for experiments".'
            ),
        )
    if req.available_for_experiments is not None:
        conn.available_for_experiments = req.available_for_experiments
    elif is_new:
        # Omitted on create: an http:// connection is analysis-only.
        conn.available_for_experiments = not plain_http

    if api_key == "__KEEP__":
        return  # leave the stored encrypted key untouched
    if not api_key:
        if is_new:
            raise HTTPException(status_code=400, detail="An API key is required")
        conn.llm_api_key_encrypted = ""
        conn.llm_api_key_last4 = ""
        return
    if not encryption_available(settings):
        raise HTTPException(
            status_code=400, detail="LLM config encryption is not configured"
        )
    stored = build_llm_config_storage(
        base_url=conn.llm_base_url,
        model=conn.llm_model,
        api_key=api_key,
        settings=settings,
    )
    conn.llm_api_key_encrypted = stored["llm_api_key_encrypted"]
    conn.llm_api_key_last4 = stored["llm_api_key_last4"]


@router.get("/v1/projects/{project_id}/llm-connections")
def list_llm_connections(
    project_id: str,
    available_for_experiments: Optional[bool] = Query(None),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    conns = project_connections_query(
        db, project_id, available_for_experiments=available_for_experiments
    ).all()
    return {"connections": [_serialize_connection(c) for c in conns]}


@router.post("/v1/projects/{project_id}/llm-connections")
def create_llm_connection(
    project_id: str,
    req: LlmConnectionRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    settings = PlatformSettings()
    existing = (
        db.query(ProjectLlmConnection)
        .filter(ProjectLlmConnection.project_id == project_id)
        .count()
    )
    conn = ProjectLlmConnection(
        project_id=project_id, created_by_user_id=principal.user.id
    )
    _apply_connection_key(conn, req, is_new=True, settings=settings)
    conn.is_default = existing == 0  # first connection becomes the default
    db.add(conn)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=400, detail="A connection with that name already exists"
        )
    db.refresh(conn)
    logger.info("LLM connection %s saved in project %s", conn.id, project_id)
    return _serialize_connection(conn)


def _pinned_judge(db: Session, project_id: str, connection_id: str) -> bool:
    from qym_platform.services import viz_agent_workers

    # Serialize with a start that could pin this connection.
    viz_agent_workers.lock_project(db, project_id)
    run = viz_agent_workers.active_run(db, project_id)
    return bool(run and run.judge_enabled and run.settings["judge"]["connection_id"] == connection_id)


def _judge_in_use() -> HTTPException:
    return HTTPException(409, "Stop the active Viz agent run before changing its judge connection.")


def _connection_changed() -> HTTPException:
    return HTTPException(
        status_code=409,
        detail={
            "code": "connection_changed",
            "message": "Someone else changed this connection while you were editing.",
        },
    )


def _claim_connection(
    db: Session, conn: ProjectLlmConnection, expected_updated_at: str | None
) -> None:
    if to_api_timestamp(conn.updated_at) != expected_updated_at:
        raise _connection_changed()

    project_id, connection_id = conn.project_id, conn.id
    # Lock the version we read until commit. Suppress onupdate because a timestamp
    # change signals a live worker restart, even if the form changes nothing.
    matched = (
        db.query(ProjectLlmConnection)
        .filter(
            ProjectLlmConnection.id == connection_id,
            ProjectLlmConnection.project_id == project_id,
            ProjectLlmConnection.updated_at.is_(None)
            if conn.updated_at is None
            else ProjectLlmConnection.updated_at == conn.updated_at,
        )
        .update(
            {ProjectLlmConnection.updated_at: ProjectLlmConnection.updated_at},
            synchronize_session=False,
        )
    )
    if not matched:
        db.rollback()
        _get_connection(db, project_id, connection_id)  # 404 if it was deleted
        raise _connection_changed()
    # Re-encryption can replace the stored ciphertext without changing updated_at.
    db.refresh(conn)


@router.put("/v1/projects/{project_id}/llm-connections/{connection_id}")
def update_llm_connection(
    project_id: str,
    connection_id: str,
    req: UpdateLlmConnectionRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    settings = PlatformSettings()
    try:
        pinned = _pinned_judge(db, project_id, connection_id)
        conn = _get_connection(db, project_id, connection_id)
        if "expected_updated_at" in req.model_fields_set:
            _claim_connection(db, conn, req.expected_updated_at)
        before = (
            conn.llm_base_url,
            conn.llm_api_key_encrypted,
            conn.available_for_experiments,
        )
        _apply_connection_key(conn, req, is_new=False, settings=settings)
        if pinned and before != (
            conn.llm_base_url,
            conn.llm_api_key_encrypted,
            conn.available_for_experiments,
        ):
            raise _judge_in_use()
        if db.is_modified(conn, include_collections=False):
            now = utc_now_naive()
            if conn.updated_at is not None and conn.updated_at >= now:
                now = conn.updated_at + timedelta(microseconds=1)
            conn.updated_at = now
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=400, detail="A connection with that name already exists"
        )
    except Exception:
        db.rollback()
        raise
    db.refresh(conn)
    logger.info("LLM connection %s saved in project %s", conn.id, project_id)
    return _serialize_connection(conn)


@router.delete("/v1/projects/{project_id}/llm-connections/{connection_id}")
def delete_llm_connection(
    project_id: str,
    connection_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    if _pinned_judge(db, project_id, connection_id):
        raise _judge_in_use()
    conn = _get_connection(db, project_id, connection_id)
    was_default = conn.is_default
    db.delete(conn)
    db.flush()
    if was_default:
        # Promote the oldest remaining connection so the project still has a default.
        nxt = (
            db.query(ProjectLlmConnection)
            .filter(ProjectLlmConnection.project_id == project_id)
            .order_by(ProjectLlmConnection.created_at)
            .first()
        )
        if nxt:
            nxt.is_default = True
    db.commit()
    logger.info("LLM connection %s deleted from project %s", connection_id, project_id)
    return {"ok": True, "id": connection_id}


@router.post("/v1/projects/{project_id}/llm-connections/{connection_id}/set-default")
def set_default_llm_connection(
    project_id: str,
    connection_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    conn = _get_connection(db, project_id, connection_id)
    db.query(ProjectLlmConnection).filter(
        ProjectLlmConnection.project_id == project_id
    ).update({ProjectLlmConnection.is_default: False})
    conn.is_default = True
    db.commit()
    db.refresh(conn)
    logger.info("LLM connection %s saved in project %s", conn.id, project_id)
    return _serialize_connection(conn)


class LlmConnectionDraftTest(BaseModel):
    """An unsaved connection to test (C157). ``connection_id`` with no key tests the stored key, on its own host."""

    llm_base_url: str = Field(default="https://api.openai.com/v1")
    llm_model: str = Field(default="gpt-4o-mini")
    llm_api_key: str = Field(default="")
    connection_id: Optional[str] = None
    available_for_experiments: Optional[bool] = None


@router.post("/v1/projects/{project_id}/llm-connections/test")
async def test_llm_connection_draft(
    project_id: str,
    req: LlmConnectionDraftTest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Test the values in the form before they are saved, with the same rules a save applies (C157)."""
    _require_project_manager(db, principal, project_id)
    settings = PlatformSettings()
    base_url = _validate_llm_base_url(req.llm_base_url, settings)
    if req.available_for_experiments and experiment_base_url_needs_https(
        base_url, allow_private=settings.allow_private_llm_base_urls
    ):
        raise HTTPException(
            status_code=400,
            detail=(
                "Only https:// connections can be available for experiments. Use an "
                'https:// base URL or turn off "Available for experiments".'
            ),
        )
    api_key = req.llm_api_key.strip()
    if (not api_key or api_key == "__KEEP__") and req.connection_id:
        conn = _get_connection(db, project_id, req.connection_id)
        if conn.llm_api_key_encrypted and key_host_changed(
            conn.llm_base_url or DEFAULT_LLM_BASE_URL, base_url
        ):
            raise HTTPException(status_code=400, detail=KEY_FOR_NEW_HOST_MESSAGE)
        try:
            api_key = resolve_llm_api_key(
                {
                    "llm_api_key_encrypted": conn.llm_api_key_encrypted,
                    "llm_api_key_last4": conn.llm_api_key_last4,
                },
                settings,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc))
    if not api_key or api_key == "__KEEP__":
        raise HTTPException(status_code=400, detail="Enter an API key to test this connection")
    model = req.llm_model.strip() or "gpt-4o-mini"
    from openai import AsyncOpenAI

    client = AsyncOpenAI(
        base_url=base_url,
        api_key=api_key,
        http_client=create_llm_http_client(allow_private=settings.allow_private_llm_base_urls),
    )
    db.close()
    try:
        resp = await create_chat_completion_compat(
            client,
            model=model,
            messages=[{"role": "user", "content": "Reply with: ok"}],
            max_tokens=4,
        )
        return {"ok": True, "model": model, "response": resp.choices[0].message.content}
    except Exception as e:  # noqa: BLE001 - surface provider error to the user
        logger.warning(
            "LLM connection draft test failed (project=%s, model=%s)", project_id, model, exc_info=True
        )
        raise HTTPException(status_code=400, detail=f"LLM connection failed: {e}")


@router.post("/v1/projects/{project_id}/llm-connections/{connection_id}/test")
async def test_llm_connection(
    project_id: str,
    connection_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_manager(db, principal, project_id)
    settings = PlatformSettings()
    conn = _get_connection(db, project_id, connection_id)
    cfg = {
        "llm_api_key_encrypted": conn.llm_api_key_encrypted,
        "llm_api_key_last4": conn.llm_api_key_last4,
    }
    try:
        api_key = resolve_llm_api_key(cfg, settings)
    except RuntimeError as exc:
        raise HTTPException(status_code=400, detail=str(exc))
    if not api_key:
        raise HTTPException(
            status_code=400, detail="No API key configured for this connection"
        )

    from openai import AsyncOpenAI

    client = AsyncOpenAI(
        base_url=_validate_llm_base_url(
            conn.llm_base_url or "https://api.openai.com/v1", settings
        ),
        api_key=api_key,
        http_client=create_llm_http_client(
            allow_private=settings.allow_private_llm_base_urls
        ),
    )
    model = conn.llm_model or "gpt-4o-mini"
    # Nothing below reads the database. Return the connection before the
    # provider call so it does not sit idle in a transaction meanwhile.
    db.close()
    try:
        resp = await create_chat_completion_compat(
            client,
            model=model,
            messages=[{"role": "user", "content": "Reply with: ok"}],
            max_tokens=4,
        )
        return {"ok": True, "model": model, "response": resp.choices[0].message.content}
    except Exception as e:  # noqa: BLE001 - surface provider error to the user
        # Never the key; provider messages pass through the log redaction.
        logger.warning(
            "LLM connection test failed (project=%s, connection=%s, model=%s)",
            project_id,
            connection_id,
            model,
            exc_info=True,
        )
        raise HTTPException(status_code=400, detail=f"LLM connection failed: {e}")


@router.get("/v1/projects/{project_id}/analysis-prompts")
def get_analysis_prompts(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Return project analysis prompts to admins and project managers only."""
    _require_project_manager(db, principal, project_id)
    return serialize_analysis_prompt_settings(db, project_id)


@router.put("/v1/projects/{project_id}/analysis-prompts")
def update_analysis_prompts(
    project_id: str,
    req: AnalysisPromptSettingsRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Persist project analysis prompts for use by subsequent LLM requests."""
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    values = {
        "llm_analyzer_system_prompt": _normalise_analysis_prompt(
            req.llm_analyzer, "LLM analyzer"
        ),
        "aggregator_system_prompt": _normalise_analysis_prompt(
            req.aggregator, "Aggregator"
        ),
        "rules_writer_system_prompt": _normalise_analysis_prompt(
            req.rules_writer, "Rules writer"
        ),
    }
    row = db.get(ProjectAnalysisPromptSettings, project_id)
    if row is None:
        row = ProjectAnalysisPromptSettings(
            project_id=project_id,
            updated_by_user_id=principal.user.id,
            **values,
        )
        db.add(row)
    else:
        for field, value in values.items():
            setattr(row, field, value)
        row.updated_by_user_id = principal.user.id
    db.commit()
    db.refresh(row)
    return serialize_analysis_prompt_settings(db, project_id)


@router.patch("/v1/projects/{project_id}/analysis-prompts/{prompt_key}")
def update_analysis_prompt(
    project_id: str,
    prompt_key: str,
    req: AnalysisPromptUpdateRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Persist one project analysis prompt without touching the other fields."""
    _require_project_manager(db, principal, project_id)
    require_project_writable(db, project_id)
    field_and_label = ANALYSIS_PROMPT_FIELDS.get(prompt_key)
    if field_and_label is None:
        raise HTTPException(status_code=404, detail="Unknown analysis prompt")
    field, label = field_and_label
    value = _normalise_analysis_prompt(req.value, label)

    row = db.get(ProjectAnalysisPromptSettings, project_id)
    if row is None:
        values = {
            key: DEFAULT_ANALYSIS_PROMPTS[key]
            for key in ANALYSIS_PROMPT_FIELDS
        }
        values[prompt_key] = value
        row = ProjectAnalysisPromptSettings(
            project_id=project_id,
            updated_by_user_id=principal.user.id,
            llm_analyzer_system_prompt=values["llm_analyzer"],
            aggregator_system_prompt=values["aggregator"],
            rules_writer_system_prompt=values["rules_writer"],
        )
        db.add(row)
    else:
        setattr(row, field, value)
        row.updated_by_user_id = principal.user.id
    db.commit()
    db.refresh(row)
    return serialize_analysis_prompt_settings(db, project_id)


@router.get("/v1/projects")
def list_projects(
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    if principal.user.role == UserRole.ADMIN:
        projects = db.query(Project).order_by(Project.name).all()
    else:
        projects = (
            db.query(Project)
            .join(ProjectMembership, ProjectMembership.project_id == Project.id)
            .filter(ProjectMembership.user_id == principal.user.id)
            .order_by(Project.name)
            .all()
        )
    return {"projects": serialize_project_payloads(db, projects, principal)}


@router.post("/v1/projects")
def create_project_for_creator(
    req: CreateProjectRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    if not _can_create_project(db, principal):
        raise HTTPException(
            status_code=403,
            detail="Only admins and project managers can create projects",
        )
    slug = _slugify(req.slug or req.name)
    if db.query(Project).filter(Project.slug == slug).first():
        raise HTTPException(status_code=400, detail="Project slug already exists")
    project = Project(
        name=req.name.strip(),
        slug=slug,
        created_by_user_id=principal.user.id,
        is_active=True,
    )
    db.add(project)
    db.flush()
    db.add(
        ProjectMembership(
            project_id=project.id,
            user_id=principal.user.id,
            role=ProjectRole.MANAGER,
            added_by_user_id=principal.user.id,
        )
    )
    _add_default_analysis_rule_version(
        db,
        project_id=project.id,
        actor_user_id=principal.user.id,
    )
    _add_default_analysis_category_catalog(
        db,
        project_id=project.id,
        actor_user_id=principal.user.id,
    )
    db.commit()
    db.refresh(project)
    logger.info("Project %s (%s) created by user %s", project.id, project.slug, principal.user.id)
    return _project_payload(db, project, principal)


@router.get("/v1/projects/by-slug/{project_slug}")
def get_project_by_slug(
    project_slug: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    project = _get_project_by_slug(db, project_slug)
    if not has_project_access(db, principal, project.id):
        raise HTTPException(status_code=403, detail="Access denied")
    return _project_payload(db, project, principal)


@router.get("/v1/projects/{project_id}")
def get_project(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    project = _require_project_access(db, principal, project_id)
    return _project_payload(db, project, principal)


@router.get("/v1/projects/{project_id}/members")
def list_project_members(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    members = (
        db.query(ProjectMembership, User)
        .join(User, User.id == ProjectMembership.user_id)
        .filter(ProjectMembership.project_id == project_id)
        .order_by(ProjectMembership.role.desc(), User.email)
        .all()
    )
    return {"members": [_serialize_member(member, user) for member, user in members]}


def _like_contains(value: str) -> str:
    escaped = value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")
    return f"%{escaped}%"


@router.get("/v1/projects/{project_id}/member-candidates")
def list_member_candidates(
    project_id: str,
    q: str = Query(default="", max_length=200),
    limit: int = Query(default=20, ge=1, le=50),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Active users who are not members yet, for the Add member picker.

    Only people who can add members may search the user directory; plain
    members never receive other users' emails from here.
    """
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Manager only")
    member_ids = select(ProjectMembership.user_id).where(
        ProjectMembership.project_id == project_id
    )
    query = db.query(User).filter(User.is_active.is_(True), User.id.notin_(member_ids))
    term = q.strip()
    if term:
        pattern = _like_contains(term.lower())
        query = query.filter(
            or_(
                func.lower(User.email).like(pattern, escape="\\"),
                func.lower(func.coalesce(User.display_name, "")).like(pattern, escape="\\"),
            )
        )
    users = query.order_by(User.email).limit(limit + 1).all()
    return {
        "users": [
            {"id": user.id, "email": user.email, "display_name": user.display_name}
            for user in users[:limit]
        ],
        "has_more": len(users) > limit,
    }


@router.post("/v1/projects/{project_id}/members")
def add_project_member(
    project_id: str,
    req: UpsertMembershipRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Manager only")
    require_project_writable(db, project_id)
    project = _get_project(db, project_id)
    user = db.query(User).filter(User.id == req.user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    existing = (
        db.query(ProjectMembership)
        .filter(
            ProjectMembership.project_id == project.id,
            ProjectMembership.user_id == user.id,
        )
        .first()
    )
    if existing:
        raise HTTPException(
            status_code=400, detail="User is already a member of this project"
        )
    member = ProjectMembership(
        project_id=project.id,
        user_id=user.id,
        role=req.role,
        added_by_user_id=principal.user.id,
    )
    db.add(member)
    db.commit()
    db.refresh(member)
    logger.info("User %s added to project %s as %s", user.id, project.id, getattr(req.role, "value", req.role))
    return _serialize_member(member, user)


class MetricDirectionRequest(BaseModel):
    metric: str
    direction: Optional[str] = None


@router.patch("/v1/projects/{project_id}/metric-directions")
def update_project_metric_direction(
    project_id: str,
    req: MetricDirectionRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Save which way is better for a metric that declares no direction, for this project (C129).

    Project managers and admins. ``direction`` null clears the choice, and the
    run page then assumes higher is better again for 0-1 scores.
    """
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Only project managers can set a metric's direction")
    require_project_writable(db, project_id)
    project = _get_project(db, project_id)
    metric = req.metric.strip()
    if not metric or len(metric) > 200:
        raise HTTPException(status_code=422, detail="metric is required (at most 200 characters)")
    if req.direction is not None and req.direction not in METRIC_DIRECTIONS:
        raise HTTPException(status_code=422, detail="direction must be maximize, minimize or null")
    before = metric_directions(db, project.id)
    after = set_metric_direction(db, project.id, metric, req.direction)
    if after != before:
        db.add(
            AuditLog(
                actor_user_id=principal.user.id,
                action="project.metric_direction_updated",
                entity_type="project",
                entity_id=project.id,
                before={"metric_directions": before},
                after={"metric_directions": after},
            )
        )
    db.commit()
    return {"project_id": project.id, "metric_directions": after}


class ReviewRulesRequest(BaseModel):
    correction_approvers: Optional[str] = None
    correction_require_different_reviewer: Optional[bool] = None


@router.patch("/v1/projects/{project_id}/review-rules")
def update_project_review_rules(
    project_id: str,
    req: ReviewRulesRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Set who may approve, reject or reset corrections, and whether the
    author of a correction may decide it (project managers and admins)."""
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Manager only")
    require_project_writable(db, project_id)
    project = _get_project(db, project_id)
    if (
        req.correction_approvers is not None
        and req.correction_approvers not in CORRECTION_APPROVERS
    ):
        raise HTTPException(
            status_code=422,
            detail="correction_approvers must be one of: " + ", ".join(CORRECTION_APPROVERS),
        )
    before = correction_rules(project)
    if req.correction_approvers is not None:
        project.correction_approvers = req.correction_approvers
    if req.correction_require_different_reviewer is not None:
        project.correction_require_different_reviewer = bool(
            req.correction_require_different_reviewer
        )
    after = correction_rules(project)
    if after != before:
        db.add(
            AuditLog(
                actor_user_id=principal.user.id,
                action="project.review_rules_updated",
                entity_type="project",
                entity_id=project.id,
                before=before,
                after=after,
            )
        )
    db.commit()
    return {"project_id": project.id, **after}


@router.patch("/v1/projects/{project_id}/members/{user_id}")
def update_project_member(
    project_id: str,
    user_id: str,
    req: UpdateMembershipRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Manager only")
    require_project_writable(db, project_id)
    member = (
        db.query(ProjectMembership)
        .filter(
            ProjectMembership.project_id == project_id,
            ProjectMembership.user_id == user_id,
        )
        .first()
    )
    if not member:
        raise HTTPException(status_code=404, detail="Membership not found")
    _ensure_not_last_manager(db, project_id, user_id, req.role)
    member.role = req.role
    db.commit()
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found")
    return _serialize_member(member, user)


def _membership(db: Session, project_id: str, user_id: str) -> Optional[ProjectMembership]:
    return (
        db.query(ProjectMembership)
        .filter(
            ProjectMembership.project_id == project_id,
            ProjectMembership.user_id == user_id,
        )
        .first()
    )


@router.get("/v1/projects/{project_id}/members/{user_id}/removal-preview")
def member_removal_preview(
    project_id: str,
    user_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """What removing a member leaves behind: the runs they own (C072).

    The member-removal dialog shows the counts and offers to transfer the
    runs (``DELETE .../members/{user_id}?transfer_runs_to=``).
    """
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Manager only")
    if _membership(db, project_id, user_id) is None:
        raise HTTPException(status_code=404, detail="Membership not found")
    owned = (
        db.query(Run.deleted_at.is_(None), func.count(Run.id))
        .filter(Run.project_id == project_id, Run.owner_user_id == user_id)
        .group_by(Run.deleted_at.is_(None))
        .all()
    )
    counts = {bool(live): int(count) for live, count in owned}
    return {
        "project_id": project_id,
        "user_id": user_id,
        "owned_runs": counts.get(True, 0),
        "owned_deleted_runs": counts.get(False, 0),
    }


def _transfer_member_runs(
    db: Session, principal: Principal, project_id: str, user_id: str, new_owner_id: str
) -> int:
    """Give every run ``user_id`` owns in the project (Trash included) to
    another active member; one ``run.owner_transferred`` audit row per run."""
    require_project_writable(db, project_id)
    if new_owner_id == user_id:
        raise HTTPException(status_code=400, detail="Choose another member to take the runs")
    new_owner = db.get(User, new_owner_id)
    if new_owner is None or not new_owner.is_active or _membership(db, project_id, new_owner_id) is None:
        raise HTTPException(
            status_code=400, detail="The new owner must be an active member of the project"
        )
    # Lock in id order, like bulk submit, so concurrent run actions queue.
    # FOR NO KEY UPDATE: only owner_user_id (not a key) changes, so inserts of
    # the runs' child rows (FOR KEY SHARE) are not blocked.
    runs = (
        db.query(Run)
        .options(load_only(Run.id, Run.project_id, Run.owner_user_id, Run.deleted_at))
        .filter(Run.project_id == project_id, Run.owner_user_id == user_id)
        .order_by(Run.id)
        .with_for_update(key_share=True)
        .all()
    )
    actor_id = principal.user.id if principal.auth_type != "none" else None
    for run in runs:
        # An ORM change, so the runs list and dashboards pick up the owner.
        run.owner_user_id = new_owner_id
    db.add_all(
        [
            AuditLog(
                actor_user_id=actor_id,
                action="run.owner_transferred",
                entity_type="run",
                entity_id=run.id,
                before={"owner_user_id": user_id},
                after={"owner_user_id": new_owner_id, "reason": "member_removed"},
            )
            for run in runs
        ]
    )
    return len(runs)


@router.delete("/v1/projects/{project_id}/members/{user_id}")
def remove_project_member(
    project_id: str,
    user_id: str,
    transfer_runs_to: Optional[str] = Query(
        default=None,
        description="Active member who takes over every run the removed member owns in the project",
    ),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    if not can_manage_project_members(db, principal, project_id):
        raise HTTPException(status_code=403, detail="Manager only")
    member = _membership(db, project_id, user_id)
    if not member:
        raise HTTPException(status_code=404, detail="Membership not found")
    _ensure_not_last_manager(db, project_id, user_id, None)
    # Removal stays possible in an archived project; moving runs does not.
    target = (transfer_runs_to or "").strip()
    transferred = (
        _transfer_member_runs(db, principal, project_id, user_id, target) if target else 0
    )
    # The person's keys for this project stop working with their membership.
    now = utc_now_naive()
    keys = (
        db.query(ApiKey)
        .filter(
            ApiKey.project_id == project_id,
            ApiKey.user_id == user_id,
            ApiKey.revoked_at.is_(None),
        )
        .all()
    )
    for key in keys:
        key.revoked_at = now
    after: Dict[str, Any] = {"revoked_api_key_ids": [key.id for key in keys]}
    if target:
        after.update(runs_transferred_to=target, transferred_runs=transferred)
    db.add(
        AuditLog(
            actor_user_id=principal.user.id,
            action="project.member_removed",
            entity_type="project_membership",
            entity_id=f"{project_id}:{user_id}",
            before={"role": member.role.value},
            after=after,
        )
    )
    db.delete(member)
    db.commit()
    logger.info(
        "User %s removed from project %s (%d API keys revoked, %d runs transferred)",
        user_id,
        project_id,
        len(keys),
        transferred,
    )
    return {
        "ok": True,
        "project_id": project_id,
        "user_id": user_id,
        "revoked_api_keys": len(keys),
        "transferred_runs": transferred,
        "runs_transferred_to": target or None,
    }


@router.get("/v1/projects/{project_id}/api-keys")
def list_project_api_keys(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    keys = (
        db.query(ApiKey, User)
        .join(User, User.id == ApiKey.user_id)
        .filter(ApiKey.project_id == project_id)
        .order_by(ApiKey.created_at.desc())
        .all()
    )
    experiment_ids = sorted({key.experiment_id for key, _ in keys if key.experiment_id})
    experiment_names = (
        dict(
            db.query(EvalExperiment.id, EvalExperiment.name).filter(
                EvalExperiment.id.in_(experiment_ids)
            )
        )
        if experiment_ids
        else {}
    )
    return {
        "api_keys": [
            {
                "id": key.id,
                "name": key.name,
                "prefix": key.prefix,
                "project_id": key.project_id,
                "creator": {
                    "id": user.id,
                    "email": user.email,
                    "display_name": user.display_name,
                },
                "scopes": key.scopes,
                "kind": key.kind,
                "experiment_id": key.experiment_id,
                "experiment_name": experiment_names.get(key.experiment_id or ""),
                "created_at": to_api_timestamp(key.created_at),
                "revoked_at": to_api_timestamp(key.revoked_at),
            }
            for key, user in keys
        ]
    }


@router.post("/v1/projects/{project_id}/api-keys")
def create_project_api_key(
    project_id: str,
    req: CreateProjectKeyRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    require_project_writable(db, project_id)
    token, prefix, key_hash = generate_api_key()
    row = ApiKey(
        user_id=principal.user.id,
        project_id=project_id,
        name=req.name,
        prefix=prefix,
        key_hash=key_hash,
        scopes=req.scopes,
        kind="user",  # experiment keys are minted by the platform only
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    # The prefix is a lookup handle, not a secret; the token is never logged.
    logger.info("API key %s (prefix=%s) issued in project %s for user %s", row.id, row.prefix, project_id, principal.user.id)
    return {"id": row.id, "prefix": row.prefix, "token": token}


@router.delete("/v1/projects/{project_id}/api-keys/{key_id}")
def revoke_project_api_key(
    project_id: str,
    key_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_project_access(db, principal, project_id)
    key = (
        db.query(ApiKey)
        .filter(ApiKey.id == key_id, ApiKey.project_id == project_id)
        .first()
    )
    if not key:
        raise HTTPException(status_code=404, detail="API key not found")
    is_owner = key.user_id == principal.user.id
    is_manager = can_manage_project_members(db, principal, project_id)
    if not (principal.user.role == UserRole.ADMIN or is_owner or is_manager):
        raise HTTPException(status_code=403, detail="Access denied")
    if key.revoked_at:
        raise HTTPException(status_code=400, detail="API key already revoked")
    key.revoked_at = utc_now_naive()
    db.commit()
    logger.info("API key %s revoked in project %s by user %s", key.id, project_id, principal.user.id)
    return {"ok": True, "id": key.id}


def _require_admin_project(db: Session, principal: Principal, project_id: str) -> Project:
    project = _require_project_access(db, principal, project_id)
    if not is_platform_admin(principal):
        raise HTTPException(status_code=403, detail="Only admins can manage dataset read tokens")
    return project


# The list is capped: every experiment launch adds an experiment token (limit L-B2).
DATASET_READ_TOKEN_LIST_LIMIT = 200


def _dataset_read_token_payload(
    row: DatasetReadToken,
    creator: Optional[User],
    experiment: Optional[Dict[str, str]] = None,
) -> Dict[str, Any]:
    return {
        "kind": row.kind or "admin",
        "experiment": experiment,
        "id": row.id,
        "name": row.name,
        "prefix": row.prefix,
        "project_id": row.project_id,
        "creator": (
            {"id": creator.id, "email": creator.email, "display_name": creator.display_name}
            if creator
            else None
        ),
        "created_at": to_api_timestamp(row.created_at),
        "revoked_at": to_api_timestamp(row.revoked_at),
    }


@router.get("/v1/projects/{project_id}/dataset-read-tokens")
def list_dataset_read_tokens(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_admin_project(db, principal, project_id)
    rows = (
        db.query(DatasetReadToken, User)
        .outerjoin(User, User.id == DatasetReadToken.created_by_user_id)
        .filter(DatasetReadToken.project_id == project_id)
        .order_by(DatasetReadToken.created_at.desc(), DatasetReadToken.id)
        .limit(DATASET_READ_TOKEN_LIST_LIMIT)
        .all()
    )
    experiment_ids = sorted({row.experiment_id for row, _ in rows if row.experiment_id})
    experiments = (
        {
            exp_id: {"id": exp_id, "name": name}
            for exp_id, name in db.query(EvalExperiment.id, EvalExperiment.name).filter(
                EvalExperiment.id.in_(experiment_ids)
            )
        }
        if experiment_ids
        else {}
    )
    return {
        "tokens": [
            _dataset_read_token_payload(
                row, user, experiments.get(row.experiment_id or "")
            )
            for row, user in rows
        ]
    }


@router.post("/v1/projects/{project_id}/dataset-read-tokens")
def create_dataset_read_token(
    project_id: str,
    req: CreateDatasetReadTokenRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_admin_project(db, principal, project_id)
    require_project_writable(db, project_id)
    row, token = dataset_read_tokens.issue_token(
        db,
        project_id=project_id,
        name=req.name.strip() or "Evaluation Service",
        created_by_user_id=principal.user.id,
    )
    # The raw token is returned once and never stored (or logged).
    logger.info("Dataset read token %s issued in project %s", row.id, project_id)
    return {**_dataset_read_token_payload(row, principal.user), "token": token}


@router.delete("/v1/projects/{project_id}/dataset-read-tokens/{token_id}")
def revoke_dataset_read_token(
    project_id: str,
    token_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_admin_project(db, principal, project_id)
    row = (
        db.query(DatasetReadToken)
        .filter(DatasetReadToken.id == token_id, DatasetReadToken.project_id == project_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Dataset read token not found")
    if row.revoked_at:
        if row.kind == "experiment":
            # The dispatcher may have revoked it already: revoking again is a no-op.
            return {"ok": True, "id": row.id}
        raise HTTPException(status_code=400, detail="Dataset read token already revoked")
    dataset_read_tokens.revoke_token(db, row)
    if row.kind == "experiment" and row.experiment_id:
        db.add(
            AuditLog(
                actor_user_id=principal.user.id,
                action="eval.dataset_token_revoked",
                entity_type="eval_experiment",
                entity_id=row.experiment_id,
                before={},
                after={
                    "experiment_id": row.experiment_id,
                    "token_id": row.id,
                    "reason": "manual",
                },
            )
        )
        db.commit()
    logger.info("Dataset read token %s revoked in project %s", row.id, project_id)
    return {"ok": True, "id": row.id}


@router.post("/v1/admin/projects")
def create_project(
    req: CreateProjectRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_admin(principal)
    slug = _slugify(req.slug or req.name)
    if db.query(Project).filter(Project.slug == slug).first():
        raise HTTPException(status_code=400, detail="Project slug already exists")
    project = Project(
        name=req.name.strip(),
        slug=slug,
        created_by_user_id=principal.user.id,
        is_active=True,
    )
    db.add(project)
    db.flush()
    db.add(
        ProjectMembership(
            project_id=project.id,
            user_id=principal.user.id,
            role=ProjectRole.MANAGER,
            added_by_user_id=principal.user.id,
        )
    )
    _add_default_analysis_rule_version(
        db,
        project_id=project.id,
        actor_user_id=principal.user.id,
    )
    _add_default_analysis_category_catalog(
        db,
        project_id=project.id,
        actor_user_id=principal.user.id,
    )
    db.commit()
    db.refresh(project)
    logger.info("Project %s (%s) created by user %s", project.id, project.slug, principal.user.id)
    return _project_payload(db, project, principal)


@router.patch("/v1/admin/projects/{project_id}")
def update_project(
    project_id: str,
    req: UpdateProjectRequest,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_admin(principal)
    project = _get_project_for_update(db, project_id)
    previous_slug = project.slug
    changes: Dict[str, Any] = {}
    if req.name is not None:
        next_name = req.name.strip()
        if not next_name:
            raise HTTPException(status_code=400, detail="Project name is required")
        if len(next_name) > 200:
            raise HTTPException(
                status_code=400, detail="Project name must be 200 characters or fewer"
            )
        if next_name != project.name:
            changes["name"] = next_name
    if req.slug is not None:
        next_slug = _slugify(req.slug)
        conflict = (
            db.query(Project)
            .filter(Project.slug == next_slug, Project.id != project.id)
            .first()
        )
        if conflict:
            raise HTTPException(status_code=400, detail="Project slug already exists")
        if next_slug != project.slug:
            changes["slug"] = next_slug
    # Audit against the state before any change. Toggling is_active here cuts
    # off or restores every API key of the project, exactly like the archive
    # and unarchive endpoints, so it records the same audit action.
    if changes:
        _audit_project(db, principal, project, "project.updated", dict(changes))
    toggled = req.is_active is not None and req.is_active != project.is_active
    if toggled:
        action = "project.unarchived" if req.is_active else "project.archived"
        _audit_project(db, principal, project, action, {"is_active": req.is_active})
    for field, value in changes.items():
        setattr(project, field, value)
    if toggled:
        _set_project_archived(db, project, not req.is_active)
    db.commit()
    db.refresh(project)
    if req.is_active is False:
        # Same as POST .../archive. Jobs started before a rename in this same
        # request run under the old slug's scope.
        _stop_project_jobs(db, project, previous_slug=previous_slug)
    return _project_payload(db, project, principal)


def _set_project_archived(db: Session, project: Project, archived: bool) -> None:
    """Archive or unarchive a project, pausing its Trash purge meanwhile.

    Retention does not purge deleted runs of an archived project (Restore
    refuses them too). Unarchiving credits the time it spent archived to each
    deleted run's purge clock, so the countdown resumes where it paused.
    """
    now = utc_now_naive()
    if archived:
        if project.is_active:
            project.is_active = False
            project.archived_at = now
        return
    if project.is_active:
        return
    if project.archived_at is not None:
        resume_purge_clocks(db, project.id, now - project.archived_at)
    project.is_active = True
    project.archived_at = None


def _audit_project(
    db: Session, principal: Principal, project: Project, action: str, after: Dict[str, Any]
) -> None:
    db.add(
        AuditLog(
            actor_user_id=principal.user.id,
            action=action,
            entity_type="project",
            entity_id=project.id,
            before={"name": project.name, "slug": project.slug, "is_active": project.is_active},
            after=after,
        )
    )


def _project_deletion_counts(db: Session, project_id: str) -> Dict[str, int]:
    """What deleting the project would remove (``runs``/``runs_in_trash`` block it)."""

    def count(query) -> int:
        return int(query.scalar() or 0)

    viz_runs = db.query(VizAgentRun.id).filter(VizAgentRun.project_id == project_id)
    viz_charts = db.query(VizAgentChart.id).filter(VizAgentChart.run_id.in_(viz_runs))
    return {
        "runs": count(
            db.query(func.count(Run.id)).filter(
                Run.project_id == project_id, Run.deleted_at.is_(None)
            )
        ),
        "runs_in_trash": count(
            db.query(func.count(Run.id)).filter(
                Run.project_id == project_id, Run.deleted_at.isnot(None)
            )
        ),
        "datasets": count(
            db.query(func.count(Dataset.id)).filter(
                Dataset.project_id == project_id, Dataset.deleted_at.is_(None)
            )
        ),
        "api_keys": count(
            db.query(func.count(ApiKey.id)).filter(
                ApiKey.project_id == project_id, ApiKey.revoked_at.is_(None)
            )
        ),
        "members": count(
            db.query(func.count(ProjectMembership.id)).filter(
                ProjectMembership.project_id == project_id
            )
        ),
        "llm_connections": count(
            db.query(func.count(ProjectLlmConnection.id)).filter(
                ProjectLlmConnection.project_id == project_id
            )
        ),
        "rule_versions": count(
            db.query(func.count(ProjectAnalysisRuleVersion.id)).filter(
                ProjectAnalysisRuleVersion.project_id == project_id
            )
        ),
        "analyzer_documents": count(
            db.query(func.count(AnalyzerDocument.id)).filter(
                AnalyzerDocument.project_id == project_id
            )
        ),
        "live_sources": count(
            db.query(func.count(LiveSource.id)).filter(
                LiveSource.project_id == project_id
            )
        ),
        "live_turns": count(
            db.query(func.count(LiveTurn.id))
            .join(LiveSource, LiveSource.id == LiveTurn.source_id)
            .filter(LiveSource.project_id == project_id)
        ),
        "performance_runners": count(
            db.query(func.count(PerformanceRunner.id)).filter(
                PerformanceRunner.project_id == project_id
            )
        ),
        "performance_targets": count(
            db.query(func.count(PerformanceTarget.id)).filter(
                PerformanceTarget.project_id == project_id
            )
        ),
        "performance_runs": count(
            db.query(func.count(PerformanceRun.id)).filter(
                PerformanceRun.project_id == project_id
            )
        ),
        "viz_agent_workers": db.query(VizAgentWorker).filter_by(project_id=project_id).count(),
        "viz_agent_settings": db.query(VizAgentSettings).filter_by(project_id=project_id).count(),
        "viz_agent_runs": viz_runs.count(),
        "viz_agent_charts": viz_charts.count(),
        "viz_agent_pictures": db.query(VizAgentPicture).filter(VizAgentPicture.chart_id.in_(viz_charts)).count(),
        "viz_agent_reviews": db.query(VizAgentReview).filter(VizAgentReview.run_id.in_(viz_runs)).count(),
    }


def _deletion_blocker(counts: Dict[str, int], *, archived: bool = False) -> Optional[str]:
    runs, trashed = counts["runs"], counts["runs_in_trash"]
    if not runs and not trashed:
        return None
    parts = []
    if runs:
        parts.append(f"{runs} run{'s' if runs != 1 else ''}")
    if trashed:
        parts.append(f"{trashed} deleted run{'s' if trashed != 1 else ''}")
    # Deleted runs keep blocking until retention purges them, so say when.
    grace_days = PlatformSettings().deleted_run_grace_days
    if grace_days > 0:
        purge = f"deleted runs are purged {grace_days} day{'s' if grace_days != 1 else ''} after deletion"
        if archived:
            purge += ", and purging is paused while the project is archived"
    else:
        purge = "Retention is Off on this platform, so deleted runs are kept until restored"
    advice = (
        "It stays archived and keeps its data."
        if archived
        else "Archive it instead to hide it now and keep its data."
    )
    return (
        f"This project still has {' and '.join(parts)}. Runs are never deleted with "
        "a project: it can be deleted only once all its runs are deleted and purged "
        f"from Deleted runs ({purge}). {advice}"
    )


def _delete_project_rows(db: Session, project_id: str) -> None:
    """Remove everything a run-less project owns, children before parents."""
    from qym_platform.services.dashboard_overview import forget_shared
    from qym_platform.services.viz_agent_runs import delete_project_rows

    delete_project_rows(db, project_id)
    # Overviews stored for its (since purged) runs (C037).
    forget_shared(db, project_id)
    db.query(ApiKey).filter(ApiKey.project_id == project_id).delete(
        synchronize_session=False
    )
    # Revoked tokens too: the rows keep a foreign key to the project.
    db.query(DatasetReadToken).filter(DatasetReadToken.project_id == project_id).delete(
        synchronize_session=False
    )
    db.query(ProjectLlmConnection).filter(
        ProjectLlmConnection.project_id == project_id
    ).delete(synchronize_session=False)
    db.query(AnalyzerDocument).filter(AnalyzerDocument.project_id == project_id).delete(
        synchronize_session=False
    )

    # Live deletion order: lock turns -> children -> turns -> source rows.
    live_source_ids = select(LiveSource.id).where(LiveSource.project_id == project_id)
    live_turn_ids = [
        row[0]
        for row in db.execute(
            select(LiveTurn.id)
            .where(LiveTurn.source_id.in_(live_source_ids))
            .order_by(LiveTurn.id)
            .with_for_update()
        ).all()
    ]
    batch_size = 1000
    for offset in range(0, len(live_turn_ids), batch_size):
        ids = live_turn_ids[offset : offset + batch_size]
        db.query(LiveChartImage).filter(LiveChartImage.turn_pk.in_(ids)).delete(
            synchronize_session=False
        )
        db.query(LiveChartSnapshot).filter(LiveChartSnapshot.turn_pk.in_(ids)).delete(
            synchronize_session=False
        )
        db.query(LiveTurnScore).filter(LiveTurnScore.turn_pk.in_(ids)).delete(
            synchronize_session=False
        )
        db.query(LiveTurn).filter(LiveTurn.id.in_(ids)).delete(
            synchronize_session=False
        )
    db.query(LiveCanaryResult).filter(
        LiveCanaryResult.source_id.in_(live_source_ids)
    ).delete(synchronize_session=False)
    db.query(LiveDay).filter(LiveDay.source_id.in_(live_source_ids)).delete(
        synchronize_session=False
    )
    db.query(LiveMetricSpec).filter(LiveMetricSpec.source_id.in_(live_source_ids)).delete(
        synchronize_session=False
    )
    db.query(LiveChartStyle).filter(LiveChartStyle.source_id.in_(live_source_ids)).delete(
        synchronize_session=False
    )
    for model in (LiveJob, LiveWorkerEvent, LiveWorkerSettings):
        while True:
            ids = (
                select(model.id)
                .where(model.source_id.in_(live_source_ids))
                .order_by(model.id)
                .limit(batch_size)
            )
            deleted = db.query(model).filter(model.id.in_(ids)).delete(
                synchronize_session=False
            )
            if deleted < batch_size:
                break
    db.query(LiveSource).filter(LiveSource.project_id == project_id).delete(
        synchronize_session=False
    )

    # Performance deletion order: lock runs -> questions, log lines, reports ->
    # runs -> tokens -> targets -> events -> runners. Children are deleted by
    # name: SQLite does not run the ON DELETE rules. A run holds up to 50,000
    # questions and as many log lines, so those go run by run, in batches.
    performance_run_ids = [
        row[0]
        for row in db.execute(
            select(PerformanceRun.id)
            .where(PerformanceRun.project_id == project_id)
            .order_by(PerformanceRun.id)
            .with_for_update()
        ).all()
    ]
    for run_id in performance_run_ids:
        for model in (PerformanceQuestion, PerformanceDashboardStep, PerformanceLogLine):
            while True:
                ids = (
                    select(model.id)
                    .where(model.run_id == run_id)
                    .order_by(model.id)
                    .limit(batch_size)
                )
                deleted = db.query(model).filter(model.id.in_(ids)).delete(
                    synchronize_session=False
                )
                if deleted < batch_size:
                    break
    for offset in range(0, len(performance_run_ids), batch_size):
        ids = performance_run_ids[offset : offset + batch_size]
        db.query(PerformanceReport).filter(PerformanceReport.run_id.in_(ids)).delete(
            synchronize_session=False
        )
        db.query(PerformanceRun).filter(PerformanceRun.id.in_(ids)).delete(
            synchronize_session=False
        )
    performance_target_ids = select(PerformanceTarget.id).where(
        PerformanceTarget.project_id == project_id
    )
    db.query(PerformanceTargetToken).filter(
        PerformanceTargetToken.target_id.in_(performance_target_ids)
    ).delete(synchronize_session=False)
    db.query(PerformanceTarget).filter(
        PerformanceTarget.project_id == project_id
    ).delete(synchronize_session=False)
    performance_runner_ids = select(PerformanceRunner.id).where(
        PerformanceRunner.project_id == project_id
    )
    while True:
        ids = (
            select(PerformanceEvent.id)
            .where(PerformanceEvent.runner_id.in_(performance_runner_ids))
            .order_by(PerformanceEvent.id)
            .limit(batch_size)
        )
        deleted = db.query(PerformanceEvent).filter(PerformanceEvent.id.in_(ids)).delete(
            synchronize_session=False
        )
        if deleted < batch_size:
            break
    db.query(PerformanceRunner).filter(
        PerformanceRunner.project_id == project_id
    ).delete(synchronize_session=False)

    # Datasets: revisions and changes point at items/versions, versions at one
    # another, so detach the lineage before deleting versions.
    dataset_ids = select(Dataset.id).where(Dataset.project_id == project_id)
    version_ids = select(DatasetVersion.id).where(
        DatasetVersion.dataset_id.in_(dataset_ids)
    )
    db.query(DatasetItemRevision).filter(
        DatasetItemRevision.dataset_version_id.in_(version_ids)
    ).delete(synchronize_session=False)
    db.query(DatasetVersionChange).filter(
        DatasetVersionChange.dataset_version_id.in_(version_ids)
        | DatasetVersionChange.parent_version_id.in_(version_ids)
    ).delete(synchronize_session=False)
    db.query(DatasetAlias).filter(DatasetAlias.dataset_id.in_(dataset_ids)).delete(
        synchronize_session=False
    )
    db.query(DatasetItem).filter(DatasetItem.dataset_version_id.in_(version_ids)).delete(
        synchronize_session=False
    )
    db.query(DatasetVersion).filter(DatasetVersion.dataset_id.in_(dataset_ids)).update(
        {DatasetVersion.parent_version_id: None, DatasetVersion.base_version_id: None},
        synchronize_session=False,
    )
    db.query(DatasetVersion).filter(DatasetVersion.dataset_id.in_(dataset_ids)).delete(
        synchronize_session=False
    )
    db.query(Dataset).filter(Dataset.project_id == project_id).delete(
        synchronize_session=False
    )

    # Catalog versions reference one another (parent/restored lineage), so
    # detach those self-references before deleting the project's rows.
    db.query(ProjectAnalysisCategoryCatalogVersion).filter(
        ProjectAnalysisCategoryCatalogVersion.project_id == project_id
    ).update(
        {
            ProjectAnalysisCategoryCatalogVersion.parent_version_id: None,
            ProjectAnalysisCategoryCatalogVersion.restored_from_version_id: None,
        },
        synchronize_session=False,
    )
    db.query(ProjectAnalysisCategoryCatalogVersion).filter(
        ProjectAnalysisCategoryCatalogVersion.project_id == project_id
    ).delete(synchronize_session=False)

    # Rule versions: aliases and merge edges first, then the lineage.
    rule_version_ids = select(ProjectAnalysisRuleVersion.id).where(
        ProjectAnalysisRuleVersion.project_id == project_id
    )
    db.query(ProjectAnalysisRuleAlias).filter(
        ProjectAnalysisRuleAlias.project_id == project_id
    ).delete(synchronize_session=False)
    db.query(ProjectAnalysisRuleMergeParent).filter(
        ProjectAnalysisRuleMergeParent.version_id.in_(rule_version_ids)
        | ProjectAnalysisRuleMergeParent.parent_version_id.in_(rule_version_ids)
    ).delete(synchronize_session=False)
    db.query(ProjectAnalysisRuleVersion).filter(
        ProjectAnalysisRuleVersion.project_id == project_id
    ).update(
        {
            ProjectAnalysisRuleVersion.parent_version_id: None,
            ProjectAnalysisRuleVersion.base_version_id: None,
        },
        synchronize_session=False,
    )
    db.query(ProjectAnalysisRuleVersion).filter(
        ProjectAnalysisRuleVersion.project_id == project_id
    ).delete(synchronize_session=False)

    db.query(ProjectAnalysisPromptSettings).filter(
        ProjectAnalysisPromptSettings.project_id == project_id
    ).delete(synchronize_session=False)
    db.query(ProjectMembership).filter(
        ProjectMembership.project_id == project_id
    ).delete(synchronize_session=False)
    db.query(Project).filter(Project.id == project_id).delete(synchronize_session=False)


@router.post("/v1/admin/projects/{project_id}/archive")
def archive_project(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Hide a project and pause its API keys. Never deletes anything."""
    _require_admin(principal)
    project = _get_project_for_update(db, project_id)
    if project.is_active:
        _audit_project(db, principal, project, "project.archived", {"is_active": False})
        _set_project_archived(db, project, True)
    # Also ends the transaction of a repeated request, releasing the row lock.
    db.commit()
    logger.info("Project %s archived by admin %s", project.id, principal.user.id)
    _stop_project_jobs(db, project)
    return {"ok": True, "project_id": project.id, "archived": True}


def _stop_project_jobs(
    db: Session, project: Project, *, previous_slug: Optional[str] = None
) -> None:
    """Stop the work this process runs for an archived project.

    Nothing those jobs produce can be saved once the project is read-only, and
    the product-eval stop routes only take the project's (now refused) API key.
    ``previous_slug`` is the slug before a rename in the same request: project
    analyses run under a scope named after the slug they started with.
    """
    from qym_platform.api.analysis import _project_analysis_scope_key
    from qym_platform.api.product_evals import stop_project_product_evals
    from qym_platform.services.analysis_jobs import (
        analysis_job_manager,
        rule_inference_job_manager,
    )

    stop_project_product_evals(db, project.id)
    project_scopes = {
        _project_analysis_scope_key(slug) for slug in (project.slug, previous_slug) if slug
    }
    for manager in (analysis_job_manager, rule_inference_job_manager):
        # db: jobs of the other web worker processes are stopped too.
        run_ids = sorted(
            scope for scope in manager.active_scope_ids(db) if scope not in project_scopes
        )
        scopes = set(project_scopes)
        if run_ids:
            scopes.update(
                row[0]
                for row in db.query(Run.id).filter(Run.id.in_(run_ids), Run.project_id == project.id)
            )
        manager.cancel_scopes(scopes, db=db)


@router.post("/v1/admin/projects/{project_id}/unarchive")
def unarchive_project(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    _require_admin(principal)
    project = _get_project_for_update(db, project_id)
    if not project.is_active:
        _audit_project(db, principal, project, "project.unarchived", {"is_active": True})
        _set_project_archived(db, project, False)
    db.commit()
    logger.info("Project %s unarchived by admin %s", project.id, principal.user.id)
    db.refresh(project)
    return _project_payload(db, project, principal)


# How many API keys the Unarchive dialog names; it adds "and N more".
_UNARCHIVE_PREVIEW_KEY_LIMIT = 10


@router.get("/v1/admin/projects/{project_id}/unarchive-preview")
def project_unarchive_preview(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """API keys that start working again when the project is unarchived.

    Only keys that would authenticate: not revoked, their owner active and
    still a member of the project (or an admin). The Unarchive dialog lists
    them so an admin can revoke a key first, which stays possible while the
    project is archived.
    """
    _require_admin(principal)
    project = _get_project(db, project_id)
    keys = (
        db.query(ApiKey, User)
        .join(User, User.id == ApiKey.user_id)
        .outerjoin(
            ProjectMembership,
            and_(
                ProjectMembership.project_id == ApiKey.project_id,
                ProjectMembership.user_id == ApiKey.user_id,
            ),
        )
        .filter(
            ApiKey.project_id == project.id,
            ApiKey.revoked_at.is_(None),
            User.is_active.is_(True),
            or_(ProjectMembership.id.isnot(None), User.role == UserRole.ADMIN),
        )
    )
    total = keys.count()
    rows = (
        keys.order_by(ApiKey.created_at.desc(), ApiKey.id)
        .limit(_UNARCHIVE_PREVIEW_KEY_LIMIT)
        .all()
    )
    return {
        "project_id": project.id,
        "name": project.name,
        "slug": project.slug,
        "archived": not project.is_active,
        "active_api_key_count": total,
        "active_api_keys": [
            {
                "id": key.id,
                "name": key.name,
                "prefix": key.prefix,
                "creator": {
                    "id": user.id,
                    "email": user.email,
                    "display_name": user.display_name,
                },
                "created_at": to_api_timestamp(key.created_at),
            }
            for key, user in rows
        ],
    }


# How many in-progress runs the Archive dialog names; it adds "and N more".
_ARCHIVE_PREVIEW_RUN_LIMIT = 5


@router.get("/v1/admin/projects/{project_id}/archive-preview")
def project_archive_preview(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Runs still in progress, which archiving would cut off.

    Archiving stops the project's API keys at once, so a run that is still
    sending results loses the rest of them; unarchiving does not bring them
    back. A run whose lease already expired is not sending anymore, and
    neither is a PENDING run left over from an old version that never started.
    """
    _require_admin(principal)
    project = _get_project(db, project_id)
    cutoff = utc_now_naive() - timedelta(
        seconds=max(1, PlatformSettings().run_stale_timeout_seconds)
    )
    in_progress = db.query(Run).filter(
        Run.project_id == project.id,
        Run.deleted_at.is_(None),
        Run.status.in_((RunWorkflowStatus.RUNNING, RunWorkflowStatus.PENDING)),
        func.coalesce(Run.last_event_at, Run.started_at, Run.created_at) > cutoff,
    )
    total = in_progress.count()
    rows = (
        in_progress.with_entities(
            Run.id, Run.external_run_id, Run.run_config, Run.started_at, Run.created_at
        )
        .order_by(func.coalesce(Run.started_at, Run.created_at).desc(), Run.id)
        .limit(_ARCHIVE_PREVIEW_RUN_LIMIT)
        .all()
    )
    running_runs = []
    for row in rows:
        config = row.run_config if isinstance(row.run_config, dict) else {}
        running_runs.append(
            {
                "run_id": row.id,
                "run_name": str(config.get("run_name") or row.external_run_id or row.id),
                "started_at": to_api_timestamp(row.started_at or row.created_at),
            }
        )
    return {
        "project_id": project.id,
        "name": project.name,
        "running_count": total,
        "running_runs": running_runs,
    }


@router.get("/v1/admin/projects/{project_id}/deletion")
def project_deletion_preview(
    project_id: str,
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """What a delete would remove, and why it is blocked if it is."""
    _require_admin(principal)
    project = _get_project(db, project_id)
    counts = _project_deletion_counts(db, project.id)
    blocker = _deletion_blocker(counts, archived=not project.is_active)
    return {
        "project_id": project.id,
        "name": project.name,
        "slug": project.slug,
        "archived": not project.is_active,
        "counts": counts,
        "can_delete": blocker is None,
        "blocked_reason": blocker,
    }


@router.delete("/v1/admin/projects/{project_id}")
def delete_project(
    project_id: str,
    confirm: str = Query(
        default="", description="The project's name or slug, typed to confirm."
    ),
    db: Session = Depends(get_db),
    principal: Principal = Depends(require_ui_principal),
) -> Dict[str, Any]:
    """Permanently delete a project that has no runs.

    Removes its datasets, API keys, members, LLM connections, analysis rules,
    catalogs, prompts, reference documents, Live evaluation data and
    performance data (the runner, the targets with their saved tokens, and the
    performance tests with their questions, logs and reports). Evaluation runs
    are never deleted here: a project that still has runs (including runs in
    Trash) returns 409; archive it instead.
    """
    _require_admin(principal)
    project = _get_project(db, project_id)
    typed = (confirm or "").strip()
    if not typed or typed not in {project.name.strip(), project.slug}:
        raise HTTPException(
            status_code=400,
            detail="Confirm deletion by passing the project name or slug as `confirm`",
        )
    counts = _project_deletion_counts(db, project.id)
    blocker = _deletion_blocker(counts, archived=not project.is_active)
    if blocker:
        raise HTTPException(status_code=409, detail=blocker)
    _audit_project(db, principal, project, "project.deleted", {"deleted": counts})
    try:
        _delete_project_rows(db, project.id)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        logger.warning(
            "Project %s deletion refused: other data still references it", project_id, exc_info=True
        )
        raise HTTPException(
            status_code=409,
            detail="Other data still references this project (for example runs in "
            "another project that use its datasets); nothing was deleted.",
        ) from exc
    logger.info("Project %s deleted by admin %s", project_id, principal.user.id)
    return {"ok": True, "project_id": project_id, "deleted": True, "counts": counts}
