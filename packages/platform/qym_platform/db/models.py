from __future__ import annotations

import enum
from datetime import date, datetime
from typing import Any, Optional
from uuid import uuid4

from sqlalchemy import (
    BigInteger,
    JSON,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    SmallInteger,
    String,
    Text,
    UniqueConstraint,
    delete,
    event,
    false,
    text,
    true,
)
from sqlalchemy import inspect as sa_inspect
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, Session, mapped_column, object_session, relationship

from qym_platform.db.base import Base

# PostgreSQL stores large JSON as jsonb (binary, compressible, indexable);
# SQLite keeps the generic JSON type. Big ids use bigint on PostgreSQL.
BIG_JSON = JSON().with_variant(JSONB(), "postgresql")
BIG_ID = Integer().with_variant(BigInteger(), "postgresql")


class UserRole(str, enum.Enum):
    MEMBER = "MEMBER"
    ADMIN = "ADMIN"


class ProjectRole(str, enum.Enum):
    # A viewer opens, compares and exports; every write answers 403 (C033).
    VIEWER = "VIEWER"
    MEMBER = "MEMBER"
    MANAGER = "MANAGER"


class RunWorkflowStatus(str, enum.Enum):
    DRAFT = "DRAFT"
    SUBMITTED = "SUBMITTED"
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    FAILED = "FAILED"
    STOPPED = "STOPPED"
    PENDING = "PENDING"


class DatasetVersionStatus(str, enum.Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    ARCHIVED = "archived"


class AnalysisRuleVersionStatus(str, enum.Enum):
    DRAFT = "draft"
    PUBLISHED = "published"
    ARCHIVED = "archived"


class ApprovalDecision(str, enum.Enum):
    APPROVED = "APPROVED"
    REJECTED = "REJECTED"


class EvalPriority(str, enum.Enum):
    """Evaluation Service job priority (``HIGH`` preempts lower jobs remotely)."""

    LOW = "LOW"
    NORMAL = "NORMAL"
    HIGH = "HIGH"


class EvalModelSlotKind(str, enum.Enum):
    ENDPOINT = "endpoint"
    FLAT = "flat"


class EvalModelSlotStatus(str, enum.Enum):
    PROPOSED = "proposed"
    CONFIRMED = "confirmed"
    STALE = "stale"


class EvalExperimentStatus(str, enum.Enum):
    """Aggregate status of an experiment across its jobs."""

    QUEUED = "QUEUED"
    RUNNING = "RUNNING"
    COMPLETED = "COMPLETED"
    PARTIAL = "PARTIAL"
    FAILED = "FAILED"
    CANCELLED = "CANCELLED"


class EvalJobStatus(str, enum.Enum):
    """Platform-side status of one experiment job (dispatcher state machine)."""

    QUEUED = "QUEUED"
    SUBMITTING = "SUBMITTING"
    SUBMITTED = "SUBMITTED"
    RUNNING = "RUNNING"
    SUCCEEDED = "SUCCEEDED"
    FAILED = "FAILED"
    BLOCKED = "BLOCKED"
    CANCELLING = "CANCELLING"
    CANCELLED = "CANCELLED"
    TIMED_OUT = "TIMED_OUT"


class RunOrigin(str, enum.Enum):
    """``official`` only when ingest verified a platform launch token."""

    LOCAL = "local"
    OFFICIAL = "official"


class EvalConfigPresetKind(str, enum.Enum):
    """``official``: the environment's manager-published defaults (at most one)."""

    OFFICIAL = "official"
    SAVED = "saved"


def _string_enum(enum_cls: type[enum.Enum], length: int) -> Enum:
    """VARCHAR-backed enum storing member values; no native PostgreSQL type."""
    return Enum(
        enum_cls,
        native_enum=False,
        length=length,
        values_callable=lambda members: [member.value for member in members],
        validate_strings=True,
    )


class User(Base):
    __tablename__ = "users"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    email: Mapped[str] = mapped_column(String(320), unique=True, index=True)
    display_name: Mapped[str] = mapped_column(String(200), default="")
    title: Mapped[str] = mapped_column(String(200), default="")
    role: Mapped[UserRole] = mapped_column(Enum(UserRole), default=UserRole.MEMBER)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    api_keys: Mapped[list["ApiKey"]] = relationship(back_populates="user")


class UserIdentity(Base):
    __tablename__ = "user_identities"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    provider: Mapped[str] = mapped_column(String(50))
    subject: Mapped[str] = mapped_column(String(512))
    email: Mapped[Optional[str]] = mapped_column(String(320), nullable=True)
    raw_claims: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    __table_args__ = (UniqueConstraint("provider", "subject", name="uq_identity_provider_subject"),)


class LocalAuthCredential(Base):
    __tablename__ = "local_auth_credentials"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), primary_key=True)
    password_hash: Mapped[bytes] = mapped_column(LargeBinary, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    last_login_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # Set when an admin issues a temporary password; the next sign-in must
    # choose a new password before a session is created.
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)


class UserSession(Base):
    """Server-side record of one signed-in browser session.

    The signed cookie carries a random session token; ``id`` is its SHA-256
    digest. A cookie authenticates only while its row exists, so signing out,
    changing the password, or disabling the user ends the session everywhere,
    including in copies of the cookie.
    """

    __tablename__ = "user_sessions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    provider: Mapped[str] = mapped_column(String(50), default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    last_seen_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)


@event.listens_for(LocalAuthCredential, "after_update")
def _end_sessions_after_password_change(mapper, connection, target) -> None:
    # An ORM update that stores a new password hash signs the user out of every
    # browser in the same transaction. Bulk UPDATEs and new credentials bypass
    # this hook and call end_user_sessions themselves.
    if sa_inspect(target).attrs.password_hash.history.has_changes():
        connection.execute(delete(UserSession.__table__).where(UserSession.user_id == target.user_id))


class Project(Base):
    __tablename__ = "projects"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(200), nullable=False, unique=True, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, index=True)
    # When the project was archived (NULL while it is active). Trash purging of
    # its deleted runs is paused meanwhile; unarchiving moves their purge
    # clocks forward by the time since (Run.purge_clock_started_at).
    archived_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # Review rules for diagnosis corrections (services/correction_rules.py):
    # who may approve, reject or reset them ("members" or "managers"), and
    # whether the author of a correction is kept from deciding it.
    correction_approvers: Mapped[str] = mapped_column(
        String(20), default="members", server_default="members", nullable=False
    )
    correction_require_different_reviewer: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false(), nullable=False
    )
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class ProjectAnalysisCategoryCatalogVersion(Base):
    """Immutable project-scoped diagnosis category catalog snapshot."""

    __tablename__ = "project_analysis_category_catalog_versions"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    categories: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    category_entries: Mapped[list[dict[str, Any]]] = mapped_column(
        JSON, default=list, nullable=False
    )
    category_details_map: Mapped[dict[str, list[str]]] = mapped_column(
        JSON, default=dict, nullable=False
    )
    category_taxonomy: Mapped[dict[str, dict[str, str]]] = mapped_column(
        JSON, default=dict, nullable=False
    )
    subcategory_taxonomy: Mapped[dict[str, dict[str, dict[str, str]]]] = (
        mapped_column(JSON, default=dict, nullable=False)
    )
    max_root_cause_categories: Mapped[int] = mapped_column(
        Integer, default=3, server_default="3", nullable=False
    )
    content_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    source: Mapped[str] = mapped_column(
        String(30), default="manual", server_default="manual", nullable=False
    )
    restored_from_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("project_analysis_category_catalog_versions.id"), nullable=True
    )
    parent_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("project_analysis_category_catalog_versions.id"), nullable=True
    )
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "version",
            name="uq_project_analysis_category_catalog_version",
        ),
        Index(
            "ix_project_analysis_category_catalog_versions_active",
            "project_id",
            "is_active",
        ),
        Index(
            "ix_project_analysis_category_catalog_versions_project_version",
            "project_id",
            "version",
        ),
    )


class ProjectAnalysisRuleVersion(Base):
    """Project-scoped analyzer rules draft or immutable published snapshot."""

    __tablename__ = "project_analysis_rule_versions"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    name: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[AnalysisRuleVersionStatus] = mapped_column(
        Enum(
            AnalysisRuleVersionStatus,
            values_callable=lambda e: [x.value for x in e],
        ),
        default=AnalysisRuleVersionStatus.DRAFT,
    )
    rules: Mapped[list[dict[str, Any]]] = mapped_column(JSON, default=list)
    source: Mapped[str] = mapped_column(String(30), default="manual")
    parent_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("project_analysis_rule_versions.id"), nullable=True
    )
    base_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("project_analysis_rule_versions.id"), nullable=True
    )
    content_hash: Mapped[str] = mapped_column(String(64), default="")
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )
    published_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    published_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    activated_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    activated_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    deleted_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    restored_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    restored_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )

    __table_args__ = (
        UniqueConstraint(
            "project_id",
            "version",
            name="uq_project_analysis_rule_version",
        ),
        Index(
            "ix_project_analysis_rule_versions_status",
            "project_id",
            "status",
        ),
        Index(
            "ix_project_analysis_rule_versions_parent",
            "parent_version_id",
        ),
        Index(
            "ix_project_analysis_rule_versions_base",
            "base_version_id",
        ),
    )


class ProjectAnalysisRuleAlias(Base):
    """Mutable project-scoped pointer to a published analyzer rule version."""

    __tablename__ = "project_analysis_rule_aliases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    alias: Mapped[str] = mapped_column(String(100), nullable=False)
    rule_version_id: Mapped[str] = mapped_column(
        ForeignKey("project_analysis_rule_versions.id"), index=True
    )
    updated_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    __table_args__ = (
        UniqueConstraint(
            "project_id", "alias", name="uq_project_analysis_rule_alias"
        ),
    )


class ProjectAnalysisRuleMergeParent(Base):
    """Additional parent edge recorded when two rule branches are merged."""

    __tablename__ = "project_analysis_rule_merge_parents"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    version_id: Mapped[str] = mapped_column(
        ForeignKey("project_analysis_rule_versions.id", ondelete="CASCADE"),
        index=True,
    )
    parent_version_id: Mapped[str] = mapped_column(
        ForeignKey("project_analysis_rule_versions.id", ondelete="RESTRICT"),
        index=True,
    )
    merge_base_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("project_analysis_rule_versions.id", ondelete="SET NULL"),
        nullable=True,
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint(
            "version_id",
            "parent_version_id",
            name="uq_project_analysis_rule_merge_parent",
        ),
        CheckConstraint(
            "version_id <> parent_version_id",
            name="ck_project_analysis_rule_merge_parent_distinct",
        ),
    )


class ProjectMembership(Base):
    __tablename__ = "project_memberships"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    role: Mapped[ProjectRole] = mapped_column(Enum(ProjectRole), default=ProjectRole.MEMBER, index=True)
    added_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("project_id", "user_id", name="uq_project_membership_project_user"),
        Index("ix_project_memberships_project_role", "project_id", "role"),
    )


class PlatformSetting(Base):
    __tablename__ = "platform_settings"

    key: Mapped[str] = mapped_column(String(100), primary_key=True)
    value: Mapped[str] = mapped_column(Text, nullable=False, default="")
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class ApiKey(Base):
    __tablename__ = "api_keys"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    prefix: Mapped[str] = mapped_column(String(16), index=True)
    key_hash: Mapped[bytes] = mapped_column(LargeBinary)
    scopes: Mapped[list[str]] = mapped_column(JSON, default=list)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # 'user' (created in Project Settings) or 'experiment' (minted at launch for one
    # Evaluation Service experiment, ``services/eval_submitter_keys``); migration 0092.
    # Only experiment keys have their scopes enforced (``auth.require_api_key_scope``).
    kind: Mapped[str] = mapped_column(
        String(16), default="user", server_default="user", nullable=False
    )
    experiment_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_experiments.id",
            ondelete="SET NULL",
            name="fk_api_keys_experiment_id",
            use_alter=True,
        ),
        nullable=True,
        index=True,
    )

    user: Mapped["User"] = relationship(back_populates="api_keys")

    __table_args__ = (Index("ix_api_key_prefix_active", "prefix", "revoked_at"),)


class DatasetReadToken(Base):
    """Admin-issued token that lets a service read one project's dataset items,
    private test sets included (``services.dataset_read_tokens``).

    Sent next to a user's API key, never in place of it: the key still decides
    who acts and in which project; the token only lifts the private test set
    block on item reads for its own project.
    """

    __tablename__ = "dataset_read_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200))
    prefix: Mapped[str] = mapped_column(String(16), index=True)
    token_hash: Mapped[bytes] = mapped_column(LargeBinary)
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    revoked_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # 'admin' (issued in Project Settings) or 'experiment' (minted at launch,
    # ``services/eval_dataset_tokens``); migration 0088.
    kind: Mapped[str] = mapped_column(
        String(16), default="admin", server_default="admin", nullable=False
    )
    experiment_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_experiments.id",
            ondelete="SET NULL",
            name="fk_dataset_read_tokens_experiment_id",
            use_alter=True,
        ),
        nullable=True,
        index=True,
    )

    __table_args__ = (
        CheckConstraint(
            "kind IN ('admin', 'experiment')", name="ck_dataset_read_tokens_kind"
        ),
    )


class ProjectLlmConnection(Base):
    """A named LLM provider configuration owned by a project.

    Powers the AI-assisted root-cause analysis: a project can have several named
    connections and the analysis request picks which one to use (else the default).
    """

    __tablename__ = "project_llm_connections"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    llm_base_url: Mapped[str] = mapped_column(String(500), default="")
    llm_model: Mapped[str] = mapped_column(String(200), default="")
    llm_api_key_encrypted: Mapped[str] = mapped_column(Text, default="")
    llm_api_key_last4: Mapped[str] = mapped_column(String(8), default="")
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    # Lets a project keep analyzer-only connections out of the experiment model picker.
    available_for_experiments: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("project_id", "name", name="uq_project_llm_connection_name"),
        Index("ix_project_llm_connections_project_default", "project_id", "is_default"),
    )


class ProjectAnalysisPromptSettings(Base):
    """Project-scoped system prompts used by the analysis pipeline."""

    __tablename__ = "project_analysis_prompt_settings"

    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    llm_analyzer_system_prompt: Mapped[str] = mapped_column(Text, nullable=False)
    aggregator_system_prompt: Mapped[str] = mapped_column(Text, nullable=False)
    rules_writer_system_prompt: Mapped[str] = mapped_column(Text, nullable=False)
    updated_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )


class EvalEnvironment(Base):
    """A remote Evaluation Service deployment registered in one project.

    ``base_url`` is the normalized service prefix (no trailing ``/``, without
    ``/evals``). An active URL belongs to exactly one project, because the
    deployment ingests runs with that project's qym API key. The service key is
    stored Fernet-encrypted via ``qym_platform.secrets`` and never returned.
    """

    __tablename__ = "eval_environments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    base_url: Mapped[str] = mapped_column(String(500), nullable=False)
    api_key_encrypted: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    api_key_last4: Mapped[str] = mapped_column(
        String(8), default="", server_default="", nullable=False
    )
    default_priority: Mapped[EvalPriority] = mapped_column(
        _string_enum(EvalPriority, 10),
        default=EvalPriority.NORMAL,
        server_default=EvalPriority.NORMAL.value,
        nullable=False,
    )
    max_priority: Mapped[EvalPriority] = mapped_column(
        _string_enum(EvalPriority, 10),
        default=EvalPriority.NORMAL,
        server_default=EvalPriority.NORMAL.value,
        nullable=False,
    )
    # Who may launch latency-sensitive runs here: 'member' (anyone in the project) or
    # 'manager' (project managers and admins); migration 0088.
    latency_sensitive_min_role: Mapped[str] = mapped_column(
        String(10), default="member", server_default="member", nullable=False
    )
    # Opt-in to send decrypted ProjectLlmConnection keys to this environment.
    allow_connection_keys: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    current_schema_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_environment_schemas.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_eval_environments_current_schema",
        ),
        nullable=True,
    )
    # ``GET /evals/evaluator/schema`` (guide v1.1 §3.4): the evaluator schema in use,
    # NULL when the service has not published one. ``evaluator_schema_status`` is
    # ``unknown`` (never fetched), ``available`` or ``unsupported`` (the service
    # answered 404: an older service; the launch form falls back to the static
    # ``EvaluatorRequestConfig`` mirror).
    current_evaluator_schema_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_environment_evaluator_schemas.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_eval_environments_current_evaluator_schema",
        ),
        nullable=True,
    )
    evaluator_schema_status: Mapped[str] = mapped_column(
        String(20), default="unknown", server_default="unknown", nullable=False
    )
    # Best-run ranking defaults; NULL falls back to the project default.
    ranking_metric: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    ranking_k: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    health_status: Mapped[str] = mapped_column(
        String(20), default="unknown", server_default="unknown", nullable=False
    )
    health_checked_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    health_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_active: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default="1", nullable=False
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    __table_args__ = (
        UniqueConstraint("project_id", "name", name="uq_eval_environment_project_name"),
        # Platform-wide: an active environment URL can't be registered twice.
        Index(
            "ux_eval_environments_active_base_url",
            "base_url",
            unique=True,
            postgresql_where=text("is_active"),
            sqlite_where=text("is_active"),
        ),
        CheckConstraint(
            "default_priority IN ('LOW', 'NORMAL', 'HIGH')",
            name="ck_eval_environments_default_priority",
        ),
        CheckConstraint(
            "max_priority IN ('LOW', 'NORMAL', 'HIGH')",
            name="ck_eval_environments_max_priority",
        ),
        CheckConstraint(
            "latency_sensitive_min_role IN ('member', 'manager')",
            name="ck_eval_environments_latency_min_role",
        ),
    )


class EvalEnvironmentSchema(Base):
    """Immutable history of an environment's ``env-overrides`` JSON Schema.

    A refresh that yields a new ``schema_hash`` (sha256 of canonical JSON)
    inserts a row; existing rows are never rewritten apart from ``fetched_at``.
    """

    __tablename__ = "eval_environment_schemas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), index=True
    )
    schema_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    schema_json: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, nullable=False)
    form_descriptor: Mapped[Optional[dict[str, Any]]] = mapped_column(
        BIG_JSON, nullable=True
    )
    fetched_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint(
            "environment_id", "schema_hash", name="uq_eval_environment_schema_hash"
        ),
    )


class EvalEnvironmentEvaluatorSchema(Base):
    """Immutable history of an environment's ``evaluator`` JSON Schema (§3.4).

    The counterpart of :class:`EvalEnvironmentSchema` for ``GET
    /evals/evaluator/schema`` (``EvaluatorInputs`` with ``EvaluatorRequestConfig``
    under ``$defs``). ``form_descriptor`` is the ``evaluator.config`` descriptor.
    """

    __tablename__ = "eval_environment_evaluator_schemas"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), index=True
    )
    schema_hash: Mapped[str] = mapped_column(String(64), nullable=False)
    schema_json: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, nullable=False)
    form_descriptor: Mapped[Optional[dict[str, Any]]] = mapped_column(
        BIG_JSON, nullable=True
    )
    fetched_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    first_seen_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint(
            "environment_id",
            "schema_hash",
            name="uq_eval_environment_evaluator_schema_hash",
        ),
    )


class EvalModelSlot(Base):
    """A proposed or confirmed grouping of LLM fields in an environment schema."""

    __tablename__ = "eval_model_slots"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), index=True
    )
    schema_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environment_schemas.id", ondelete="CASCADE"), index=True
    )
    slot_key: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[EvalModelSlotKind] = mapped_column(
        _string_enum(EvalModelSlotKind, 10), nullable=False
    )
    label: Mapped[str] = mapped_column(
        String(200), default="", server_default="", nullable=False
    )
    # {"model": "<json-pointer>", "base_url": "<ptr>|null", "api_key": "<ptr>|null"}
    field_map: Mapped[dict[str, Any]] = mapped_column(
        BIG_JSON, default=dict, nullable=False
    )
    # {"timeout": "<ptr>", "max_attempts": "<ptr>", ...} left editable per slot.
    transport_fields: Mapped[dict[str, Any]] = mapped_column(
        BIG_JSON, default=dict, nullable=False
    )
    # More key sets the same bound model fills, each shaped like ``field_map``
    # (e.g. VIZ_LLM_MODEL and CHART_LLM_MODEL under one "Visualization model").
    extra_field_maps: Mapped[list[dict[str, Any]]] = mapped_column(
        BIG_JSON, default=list, server_default="[]", nullable=False
    )
    required: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    status: Mapped[EvalModelSlotStatus] = mapped_column(
        _string_enum(EvalModelSlotStatus, 10),
        default=EvalModelSlotStatus.PROPOSED,
        server_default=EvalModelSlotStatus.PROPOSED.value,
        nullable=False,
    )
    confirmed_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    confirmed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    __table_args__ = (
        UniqueConstraint("schema_id", "slot_key", name="uq_eval_model_slot_schema_key"),
        CheckConstraint("kind IN ('endpoint', 'flat')", name="ck_eval_model_slots_kind"),
        CheckConstraint(
            "status IN ('proposed', 'confirmed', 'stale')",
            name="ck_eval_model_slots_status",
        ),
    )


class EvalExperiment(Base):
    """One launch: a sweep of config combinations over one or more environments.

    ``spec`` is the config document with sweeps; secrets appear in it only as
    refs, and ``secrets_encrypted`` holds the Fernet blob ``{ref_id: value}``
    for temporary-model keys until every job is terminal. ``qym_api_key_*`` is the
    creator's per-experiment platform API key, revoked once every job is terminal.
    """

    __tablename__ = "eval_experiments"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    environment_ids: Mapped[list[str]] = mapped_column(
        BIG_JSON, default=list, nullable=False
    )
    # {"kind": "official" | "saved" | "best_run" | "blank" | "clone", ...}
    base_source: Mapped[dict[str, Any]] = mapped_column(
        BIG_JSON, default=dict, nullable=False
    )
    spec: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict, nullable=False)
    # Keys copied into every launched run's ``versioning_details`` (0084).
    versioning_details: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    secrets_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The creator's dedicated qym API key, sent as ``qym_api_key`` on every submit
    # (migration 0077, ``services/eval_submitter_keys``). The id outlives revocation;
    # the Fernet blob is cleared when the key is revoked.
    qym_api_key_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "api_keys.id",
            ondelete="SET NULL",
            name="fk_eval_experiments_qym_api_key_id",
        ),
        nullable=True,
        index=True,
    )
    qym_api_key_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    # The per-experiment dataset read token (migration 0088,
    # ``services/eval_dataset_tokens``): same lifecycle as the API key above.
    dataset_read_token_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "dataset_read_tokens.id",
            ondelete="SET NULL",
            name="fk_eval_experiments_dataset_read_token_id",
        ),
        nullable=True,
        index=True,
    )
    dataset_read_token_encrypted: Mapped[Optional[str]] = mapped_column(
        Text, nullable=True
    )
    # Asks the Evaluation Service for a quiet gateway (guide v1.3 section 2.2).
    latency_sensitive: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default="0", nullable=False
    )
    priority: Mapped[EvalPriority] = mapped_column(
        _string_enum(EvalPriority, 10),
        default=EvalPriority.NORMAL,
        server_default=EvalPriority.NORMAL.value,
        nullable=False,
    )
    preemption_acknowledged_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime, nullable=True
    )
    status: Mapped[EvalExperimentStatus] = mapped_column(
        _string_enum(EvalExperimentStatus, 10),
        default=EvalExperimentStatus.QUEUED,
        server_default=EvalExperimentStatus.QUEUED.value,
        nullable=False,
    )
    job_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )
    cancelled_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    cancelled_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (
        Index("ix_eval_experiments_project_created", "project_id", "created_at"),
        CheckConstraint(
            "priority IN ('LOW', 'NORMAL', 'HIGH')", name="ck_eval_experiments_priority"
        ),
        CheckConstraint(
            "status IN ('QUEUED', 'RUNNING', 'COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED')",
            name="ck_eval_experiments_status",
        ),
        CheckConstraint("job_count >= 0", name="ck_eval_experiments_job_count"),
    )


class EvalExperimentJob(Base):
    """One attempt of one sweep combination submitted to one environment.

    A retry is a new row with the same ``combo_index``, ``attempt + 1`` and
    ``retry_of_job_id`` pointing at the attempt it replaces (migration 0075).

    The dispatcher claims rows by ``(status, next_attempt_at)`` under a lease
    (``lease_owner`` / ``lease_until``). ``run_id`` is set once ingest verifies
    the launch token whose sha256 is ``launch_token_hash``.
    """

    __tablename__ = "eval_experiment_jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    experiment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_experiments.id", ondelete="CASCADE"), nullable=False
    )
    # Cascades so a project hard-delete succeeds; the API soft-disables an
    # environment that jobs reference instead of deleting it.
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), nullable=False
    )
    combo_index: Mapped[int] = mapped_column(Integer, nullable=False)
    # Position of this job's dataset pair in ``evaluator.datasets`` when the platform
    # fanned the experiment out (one job per pair); 0 for every other job (0090).
    dataset_index: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    # 0 for the first submission of a combination; each retry adds a row with +1.
    attempt: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    # LOW / NORMAL / HIGH this job is submitted with (0093). Always set at launch;
    # NULL only on rows older than the migration (read as the experiment's priority).
    priority: Mapped[Optional[str]] = mapped_column(String(10), nullable=True)
    # The attempt this row retries (kept for history, left out of the aggregate).
    retry_of_job_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_experiment_jobs.id",
            ondelete="SET NULL",
            name="fk_eval_experiment_jobs_retry_of_job_id",
        ),
        nullable=True,
        index=True,
    )
    # Swept values for this combo (redacted; model slots as connection names).
    params: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict, nullable=False)
    # Materialized EvalJobCreate body with secret refs, never secret values.
    request_body: Mapped[dict[str, Any]] = mapped_column(
        BIG_JSON, default=dict, nullable=False
    )
    schema_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environment_schemas.id", ondelete="CASCADE"), nullable=False
    )
    launch_token_hash: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    remote_job_id: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    remote_status: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    remote_result: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    remote_versioning: Mapped[Optional[dict[str, Any]]] = mapped_column(
        BIG_JSON, nullable=True
    )
    status: Mapped[EvalJobStatus] = mapped_column(
        _string_enum(EvalJobStatus, 20),
        default=EvalJobStatus.QUEUED,
        server_default=EvalJobStatus.QUEUED.value,
        nullable=False,
    )
    run_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("runs.id", ondelete="SET NULL"), nullable=True
    )
    # When ingest linked a run (0076). Never cleared, so a job whose linked run was
    # hard-deleted (``run_id`` SET NULL) can't be claimed again by a replayed token.
    run_linked_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    submit_attempts: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    next_attempt_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    lease_owner: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    submitted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_polled_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    # Why a non-terminal job isn't progressing, e.g. "Environment is disabled".
    wait_reason: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # Admission state of a latency-sensitive job, copied from every poll (0088).
    admitted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    deferrals: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    deferral_reason: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    contaminated_attempts: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    cancel_requested_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    cancelled_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    cancel_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    __table_args__ = (
        UniqueConstraint(
            "experiment_id",
            "environment_id",
            "combo_index",
            "dataset_index",
            "attempt",
            name="uq_eval_experiment_job_attempt",
        ),
        Index("ix_eval_experiment_jobs_status_next_attempt", "status", "next_attempt_at"),
        Index("ix_eval_experiment_jobs_environment_status", "environment_id", "status"),
        # A run links to at most one job (the launch token is single-use).
        Index("ix_eval_experiment_jobs_run_id", "run_id", unique=True),
        CheckConstraint("combo_index >= 0", name="ck_eval_experiment_jobs_combo_index"),
        CheckConstraint(
            "dataset_index >= 0", name="ck_eval_experiment_jobs_dataset_index"
        ),
        CheckConstraint("attempt >= 0", name="ck_eval_experiment_jobs_attempt"),
        CheckConstraint(
            "submit_attempts >= 0", name="ck_eval_experiment_jobs_submit_attempts"
        ),
        CheckConstraint(
            "status IN ('QUEUED', 'SUBMITTING', 'SUBMITTED', 'RUNNING', 'SUCCEEDED', "
            "'FAILED', 'BLOCKED', 'CANCELLING', 'CANCELLED', 'TIMED_OUT')",
            name="ck_eval_experiment_jobs_status",
        ),
    )


class EvalRunScore(Base):
    """Best-run index (plan §4.7): one metric of one scored official run.

    Written by ``services/eval_run_scores.py`` once the run's job is terminal and the
    run completed, refreshed on re-score, and filled for older runs by the backfill.
    """

    __tablename__ = "eval_run_scores"

    run_id: Mapped[str] = mapped_column(
        ForeignKey("runs.id", ondelete="CASCADE", name="fk_eval_run_scores_run_id"),
        primary_key=True,
    )
    metric_name: Mapped[str] = mapped_column(String(200), primary_key=True)
    project_id: Mapped[str] = mapped_column(
        ForeignKey(
            "projects.id", ondelete="CASCADE", name="fk_eval_run_scores_project_id"
        ),
        nullable=False,
    )
    environment_id: Mapped[str] = mapped_column(
        ForeignKey(
            "eval_environments.id",
            ondelete="CASCADE",
            name="fk_eval_run_scores_environment_id",
        ),
        nullable=False,
    )
    dataset_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "datasets.id", ondelete="SET NULL", name="fk_eval_run_scores_dataset_id"
        ),
        nullable=True,
    )
    dataset_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "dataset_versions.id",
            ondelete="SET NULL",
            name="fk_eval_run_scores_dataset_version_id",
        ),
        nullable=True,
    )
    # The runs-list mean: errored items count as 0, unscored items are left out.
    mean_score: Mapped[float] = mapped_column(Float, nullable=False)
    # ``RunMetricSpec.direction`` ("maximize" when the run has no spec).
    direction: Mapped[str] = mapped_column(
        String(10), default="maximize", server_default="maximize", nullable=False
    )
    # {"k": pass@k}: k = 1..samples from the stored pass scores of a repeat run, else
    # the service result's single value for its analysis_metric; None otherwise.
    pass_at_k: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    item_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    error_item_count: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    completed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    computed_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        Index(
            "ix_eval_run_scores_ranking",
            "environment_id",
            "dataset_version_id",
            "metric_name",
            "mean_score",
        ),
        CheckConstraint(
            "direction IN ('maximize', 'minimize')",
            name="ck_eval_run_scores_direction",
        ),
        CheckConstraint(
            "item_count >= 0 AND error_item_count >= 0 "
            "AND error_item_count <= item_count",
            name="ck_eval_run_scores_counts",
        ),
    )


class EvalRemoteQueueSnapshot(Base):
    """Latest redacted view of an environment's remote queue.

    ``items`` keeps only ``{remote_job_id, status, priority, user_id,
    created_at, run_name}`` per PENDING/RUNNING job; ``env_overrides`` and
    ``eval_input`` are never stored.
    """

    __tablename__ = "eval_remote_queue_snapshots"

    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), primary_key=True
    )
    fetched_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    fetch_error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    items: Mapped[list[dict[str, Any]]] = mapped_column(BIG_JSON, default=list, nullable=False)


class EvalConfigPreset(Base):
    """A named config starting point for one environment.

    Each environment has at most one ``official`` preset (the published
    defaults); members may keep any number of ``saved`` ones. Content lives in
    immutable ``EvalConfigPresetVersion`` rows; ``current_version_id`` points
    at the latest published one.
    """

    __tablename__ = "eval_config_presets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    # Cascades so a project hard-delete succeeds; the API soft-disables an
    # environment that has presets instead of deleting it.
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[EvalConfigPresetKind] = mapped_column(
        _string_enum(EvalConfigPresetKind, 10), nullable=False
    )
    current_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_config_preset_versions.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_eval_config_presets_current_version",
        ),
        nullable=True,
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow
    )

    __table_args__ = (
        # At most one official preset per environment.
        Index(
            "ux_eval_config_presets_official_env",
            "environment_id",
            unique=True,
            postgresql_where=text("kind = 'official'"),
            sqlite_where=text("kind = 'official'"),
        ),
        CheckConstraint(
            "kind IN ('official', 'saved')", name="ck_eval_config_presets_kind"
        ),
    )


class EvalConfigPresetVersion(Base):
    """Immutable published content of a preset.

    ``config`` is a config document without sweeps (``evaluator``,
    secret-free ``env_overrides``, ``slot_bindings``) authored against
    ``schema_id``. Publishing adds ``version = n + 1``; rows are never updated.
    """

    __tablename__ = "eval_config_preset_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    preset_id: Mapped[str] = mapped_column(
        ForeignKey("eval_config_presets.id", ondelete="CASCADE"), nullable=False
    )
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    schema_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environment_schemas.id", ondelete="CASCADE"), index=True
    )
    config: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict, nullable=False)
    notes: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    published_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    published_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        UniqueConstraint("preset_id", "version", name="uq_eval_config_preset_version"),
        CheckConstraint("version >= 1", name="ck_eval_config_preset_versions_version"),
    )


@event.listens_for(EvalConfigPresetVersion, "before_update")
def _refuse_preset_version_update(mapper, connection, target) -> None:
    """Published preset versions are immutable; publish ``version + 1`` instead."""
    raise ValueError(
        "Preset versions are immutable; publish a new version instead"
    )


class EvalLaunchPreset(Base):
    """A ready-made evaluation that project members start in one click (0110).

    The eval team (project managers) picks an environment and one of its config
    presets (official or saved; ``config_preset_version`` pins a version, ``None``
    follows the current one), optionally a dataset, a locked product call limit
    (``max_concurrency``, written into ``evaluator.config`` at every launch and never
    exposed), the ``fields`` a member may change (``[{pointer, label, help, type,
    options, default}]``) and the ``summary_metrics`` the results summary shows
    (``[{name, label, pass_threshold}]``). Launches go through the experiment create
    path (``services/launch_presets``).
    """

    __tablename__ = "eval_launch_presets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    environment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_environments.id", ondelete="CASCADE"), nullable=False, index=True
    )
    config_preset_id: Mapped[str] = mapped_column(
        ForeignKey("eval_config_presets.id", ondelete="CASCADE"), nullable=False, index=True
    )
    config_preset_version: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    dataset: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    dataset_version: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    max_concurrency: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    fields: Mapped[list[dict[str, Any]]] = mapped_column(BIG_JSON, default=list, nullable=False)
    summary_metrics: Mapped[list[dict[str, Any]]] = mapped_column(
        BIG_JSON, default=list, nullable=False
    )
    enabled: Mapped[bool] = mapped_column(
        Boolean, default=True, server_default=true(), nullable=False
    )
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    updated_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        UniqueConstraint("project_id", "name", name="uq_eval_launch_presets_project_name"),
        CheckConstraint(
            "max_concurrency IS NULL OR max_concurrency >= 1",
            name="ck_eval_launch_presets_max_concurrency",
        ),
    )


class EvalLaunchPresetRun(Base):
    """One launch of an ``EvalLaunchPreset``: who started which experiment, with which values."""

    __tablename__ = "eval_launch_preset_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    launch_preset_id: Mapped[str] = mapped_column(
        ForeignKey("eval_launch_presets.id", ondelete="CASCADE"), nullable=False
    )
    experiment_id: Mapped[str] = mapped_column(
        ForeignKey("eval_experiments.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    values: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)

    __table_args__ = (
        Index("ix_eval_launch_preset_runs_preset_user", "launch_preset_id", "user_id"),
    )


class Run(Base):
    __tablename__ = "runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    external_run_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True, index=True)
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    owner_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)

    task: Mapped[str] = mapped_column(String(200), index=True)
    dataset: Mapped[str] = mapped_column(String(200), index=True)
    dataset_id: Mapped[Optional[str]] = mapped_column(ForeignKey("datasets.id"), nullable=True, index=True)
    dataset_version_id: Mapped[Optional[str]] = mapped_column(ForeignKey("dataset_versions.id"), nullable=True, index=True)
    model: Mapped[Optional[str]] = mapped_column(String(200), nullable=True, index=True)
    metrics: Mapped[list[str]] = mapped_column(JSON, default=list)
    run_metadata: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    run_config: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    # Free-form versioning the run's creator supplied, plus the launching
    # experiment's keys (0084; services/run_versioning.normalize_versioning_details).
    # NULL on runs created before it, read as {}.
    versioning_details: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    # Repeat runs: how many passes evaluate each item (1 = classic run).
    samples: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    # How many dataset versions the run evaluated (union runs, 0089): 1 for a
    # single-dataset run, which has no ``run_datasets`` rows.
    dataset_count: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    # "official" only when ingest verified an Evaluation Service launch token.
    origin: Mapped[RunOrigin] = mapped_column(
        _string_enum(RunOrigin, 10),
        default=RunOrigin.LOCAL,
        server_default=RunOrigin.LOCAL.value,
        nullable=False,
        index=True,
    )
    experiment_job_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey(
            "eval_experiment_jobs.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_runs_experiment_job_id",
        ),
        nullable=True,
        index=True,
    )

    status: Mapped[RunWorkflowStatus] = mapped_column(Enum(RunWorkflowStatus), default=RunWorkflowStatus.DRAFT, index=True)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    ended_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_event_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, index=True)
    status_reason: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)

    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, index=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, default=None, index=True)
    deleted_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    # When the Trash grace period of a deleted run started counting; NULL
    # counts it from deleted_at (services/retention.py). Purging pauses while
    # the run's project is archived, so unarchiving moves this forward by the
    # time the project spent archived.
    purge_clock_started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)

    items: Mapped[list["RunItem"]] = relationship("RunItem", lazy="noload", foreign_keys="RunItem.run_id")
    scores: Mapped[list["RunItemScore"]] = relationship("RunItemScore", lazy="noload", foreign_keys="RunItemScore.run_id")
    approval_rel: Mapped[Optional["Approval"]] = relationship("Approval", uselist=False, lazy="noload", foreign_keys="Approval.run_id")
    owner_user: Mapped[Optional["User"]] = relationship("User", foreign_keys=[owner_user_id], lazy="noload")

    __table_args__ = (
        CheckConstraint("origin IN ('local', 'official')", name="ck_runs_origin"),
    )

    @classmethod
    def active(cls, db: Session):
        return db.query(cls).filter(cls.deleted_at.is_(None))

    def audit_snapshot(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "project_id": self.project_id,
            "task": self.task,
            "dataset": self.dataset,
            "model": self.model,
            "status": self.status.value if self.status else None,
            "owner_user_id": self.owner_user_id,
            "created_by_user_id": self.created_by_user_id,
            "created_at": self.created_at.isoformat() if self.created_at else None,
            "external_run_id": self.external_run_id,
        }


class BookmarkVisibility(str, enum.Enum):
    """Who sees a run bookmark: its author only, or every member of the project."""

    PRIVATE = "private"
    PUBLIC = "public"


class BookmarkGroup(Base):
    """A user's folder of run bookmarks in a project (api/bookmarks.py).

    Every bookmark sits in one group of its author. The owner names the
    group and may ``pin`` it: pinned groups lead the owner's list, newest pin
    first. A group shows to other members when it holds a public bookmark;
    they see its public bookmarks only. Rows go with the project's owner
    (ON DELETE CASCADE); the bookmarks go with their group.
    """

    __tablename__ = "bookmark_groups"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), nullable=False, index=True)
    owner_user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    description: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    pinned: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false(), nullable=False)
    pinned_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        UniqueConstraint("project_id", "owner_user_id", "name", name="uq_bookmark_groups_owner_name"),
    )


class RunBookmark(Base):
    """A user's bookmark of a run, with a markdown note, in one of their
    bookmark groups (api/bookmarks.py).

    One per user and run. A ``public`` bookmark shows to every member of the
    project, a ``private`` one to its author only. Rows go with the run
    (ON DELETE CASCADE, so retention's purge needs no extra step), with the
    user and with the group. The unique key doubles as the run index.
    """

    __tablename__ = "run_bookmarks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), nullable=False)
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), nullable=False, index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    group_id: Mapped[str] = mapped_column(
        ForeignKey("bookmark_groups.id", ondelete="CASCADE"), nullable=False, index=True
    )
    visibility: Mapped[BookmarkVisibility] = mapped_column(
        _string_enum(BookmarkVisibility, 10),
        default=BookmarkVisibility.PRIVATE,
        server_default=BookmarkVisibility.PRIVATE.value,
        nullable=False,
    )
    note: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (UniqueConstraint("run_id", "user_id", name="uq_run_bookmarks_run_user"),)


class FactoryJobKind(str, enum.Enum):
    ANALYSIS = "analysis"
    GENERATION = "generation"


# Data factory job states, as the maintenance jobs (services/data_factory.py).
FACTORY_JOB_STATUSES = (
    "queued",
    "running",
    "succeeded",
    "failed",
    "cancel_requested",
    "cancelled",
)
FACTORY_ACTIVE_JOB_STATUSES = ("queued", "running", "cancel_requested")

# Factory access levels, lowest first (permissions.factory_access_levels).
FACTORY_LEVELS = ("none", "view", "modify", "approve", "manage")
FACTORY_GRANT_LEVELS = ("view", "modify", "approve")
# "rule" constrains an item; a "bridge" extends it into other categories (a join in SQL, a
# cross-sell in a FAQ) so generation can combine rules of those categories next.
FACTORY_RULE_KINDS = ("rule", "bridge")


class DataFactory(Base):
    """A project dataset connected to the data factory.

    The factory extracts business rules from the dataset's items (``FactoryRule``,
    grouped by the value of ``group_metadata_key`` in each item's metadata and
    sorted into ``FactoryRuleCategory`` rows) and generates new items from the
    rules into new datasets (``FactoryJob``). One factory per dataset. Access is
    its own, like a dataset's: ``project`` (every member may modify) or
    ``restricted`` (grants only); the ``approve`` grant level is who may make a
    rule official.
    """

    __tablename__ = "data_factories"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id"), nullable=False, index=True
    )
    dataset_id: Mapped[str] = mapped_column(
        ForeignKey("datasets.id", ondelete="CASCADE"), nullable=False, unique=True
    )
    # The item metadata key whose value groups the rules; NULL = one global group.
    group_metadata_key: Mapped[Optional[str]] = mapped_column(
        String(200), nullable=True
    )
    llm_connection_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("project_llm_connections.id", ondelete="SET NULL"), nullable=True
    )
    access_mode: Mapped[str] = mapped_column(
        String(16), default="project", server_default="project", nullable=False
    )
    # Optional extra instructions appended to the agent prompts.
    analysis_instructions: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    generation_instructions: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    created_by_user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id"), nullable=False
    )
    last_analyzed_at: Mapped[Optional[datetime]] = mapped_column(
        DateTime, nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )


class FactoryGrant(Base):
    """A per-user access grant on a factory (``view``, ``modify`` or ``approve``)."""

    __tablename__ = "factory_grants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    factory_id: Mapped[str] = mapped_column(
        ForeignKey("data_factories.id", ondelete="CASCADE"), nullable=False, index=True
    )
    user_id: Mapped[str] = mapped_column(
        ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True
    )
    level: Mapped[str] = mapped_column(String(16), nullable=False)
    granted_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        UniqueConstraint("factory_id", "user_id", name="uq_factory_grant_user"),
    )


class FactoryRuleCategory(Base):
    """A kind of rule the agent extracts: a description and an optional strict JSON schema for the rule body."""

    __tablename__ = "factory_rule_categories"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    factory_id: Mapped[str] = mapped_column(
        ForeignKey("data_factories.id", ondelete="CASCADE"), nullable=False, index=True
    )
    key: Mapped[str] = mapped_column(String(100), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    description: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    json_schema: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON(none_as_null=True), nullable=True, default=None
    )
    position: Mapped[int] = mapped_column(
        Integer, default=0, server_default="0", nullable=False
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        UniqueConstraint("factory_id", "key", name="uq_factory_category_key"),
    )


class FactoryRule(Base):
    """One business rule of a factory, in a category and a metadata group.

    ``official`` rules were approved by a person with the ``approve`` level;
    the agent's proposals and hand-written rules start non-official. ``body``
    follows the category's JSON schema when it has one. ``evidence`` lists the
    item ids the agent derived the rule from.
    """

    __tablename__ = "factory_rules"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    factory_id: Mapped[str] = mapped_column(
        ForeignKey("data_factories.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category_id: Mapped[str] = mapped_column(
        ForeignKey("factory_rule_categories.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    # The item metadata value this rule applies to; "" is the ungrouped / global group.
    group_value: Mapped[str] = mapped_column(
        String(500), default="", server_default="", nullable=False
    )
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    description: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    body: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON(none_as_null=True), nullable=True, default=None
    )
    official: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false(), nullable=False
    )
    # "rule" | "bridge" (FACTORY_RULE_KINDS). A bridge extends an item into other groups of
    # the grouping key (another table a query joins): ``bridge_to_groups`` lists their values.
    kind: Mapped[str] = mapped_column(
        String(16), default="rule", server_default="rule", nullable=False
    )
    bridge_to_groups: Mapped[list[str]] = mapped_column(
        JSON, default=list, server_default="[]", nullable=False
    )
    source: Mapped[str] = mapped_column(
        String(16), default="agent", server_default="agent", nullable=False
    )
    evidence: Mapped[list[str]] = mapped_column(JSON, default=list, nullable=False)
    job_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (
        Index("ix_factory_rules_factory_group", "factory_id", "group_value"),
    )


class FactoryRuleLink(Base):
    """A rule's further categories.

    ``category_id`` on the rule is its primary category (the one whose JSON
    schema its body follows); ``role`` ``"category"`` links list the other
    categories the rule belongs to. (Until migration ``0107`` the role
    ``"bridge"`` named the categories a bridge opened; a bridge now opens
    groups, ``FactoryRule.bridge_to_groups``.)
    """

    __tablename__ = "factory_rule_links"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    rule_id: Mapped[str] = mapped_column(
        ForeignKey("factory_rules.id", ondelete="CASCADE"), nullable=False, index=True
    )
    category_id: Mapped[str] = mapped_column(
        ForeignKey("factory_rule_categories.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role: Mapped[str] = mapped_column(String(16), nullable=False)

    __table_args__ = (
        UniqueConstraint(
            "rule_id",
            "category_id",
            "role",
            name="uq_factory_rule_links_rule_category_role",
        ),
    )


class FactoryJob(Base):
    """A factory job (rule analysis or data generation) run by the workers loop.

    Queued by the API, claimed under a lease and driven in committed steps by
    ``services.data_factory.FactoryWorker``; progress lives in the row so a
    restart resumes the report, not the paid calls. A generation job records
    the dataset it writes to in ``output_dataset_id``.
    """

    __tablename__ = "factory_jobs"

    id: Mapped[str] = mapped_column(
        String(36), primary_key=True, default=lambda: str(uuid4())
    )
    factory_id: Mapped[str] = mapped_column(
        ForeignKey("data_factories.id", ondelete="CASCADE"), nullable=False, index=True
    )
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    status: Mapped[str] = mapped_column(
        String(20), default="queued", server_default="queued", nullable=False
    )
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    progress: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict, nullable=False)
    log: Mapped[str] = mapped_column(
        Text, default="", server_default="", nullable=False
    )
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    output_dataset_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    requested_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    lease_owner: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    lease_until: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, nullable=False
    )
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime, default=datetime.utcnow, onupdate=datetime.utcnow, nullable=False
    )

    __table_args__ = (Index("ix_factory_jobs_status_created", "status", "created_at"),)


class RunDataset(Base):
    """One dataset version a union run evaluated (runs with two or more only)."""

    __tablename__ = "run_datasets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)
    # 0-based, the order of the request.
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    # The name as evaluated; kept when the dataset is deleted.
    dataset: Mapped[str] = mapped_column(String(200), nullable=False)
    dataset_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("datasets.id", ondelete="SET NULL"), nullable=True, index=True
    )
    dataset_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("dataset_versions.id", ondelete="SET NULL"), nullable=True
    )
    # The resolved version label at run time, and the alias used to resolve it.
    version: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    alias: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    item_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    disabled_count: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("run_id", "position", name="uq_run_datasets_run_position"),
        Index("ix_run_datasets_version_id", "dataset_version_id"),
    )


class AnalyzerDocument(Base):
    """A reference document shared by every member of a project."""

    __tablename__ = "analyzer_documents"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id", ondelete="CASCADE"), index=True)
    uploaded_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    content: Mapped[str] = mapped_column(Text, nullable=False)
    characters: Mapped[int] = mapped_column(Integer, nullable=False)
    truncated: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        Index("ix_analyzer_documents_project_created", "project_id", "created_at"),
    )


class AnalyzerRunDocument(Base):
    """A run's shared selection of documents from its project library."""

    __tablename__ = "analyzer_run_documents"

    run_id: Mapped[str] = mapped_column(
        ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True
    )
    document_id: Mapped[str] = mapped_column(
        ForeignKey("analyzer_documents.id", ondelete="CASCADE"), primary_key=True
    )
    selected: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)


class RunItem(Base):
    __tablename__ = "run_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    dataset_item_pk: Mapped[Optional[int]] = mapped_column(ForeignKey("dataset_items.id"), nullable=True, index=True)
    item_id: Mapped[str] = mapped_column(String(200))
    index: Mapped[int] = mapped_column(Integer, default=0)
    # Union runs (0089): the run_datasets position the item came from; NULL on
    # single-dataset runs.
    dataset_position: Mapped[Optional[int]] = mapped_column(SmallInteger, nullable=True)

    input: Mapped[Any] = mapped_column(BIG_JSON)
    expected: Mapped[Any] = mapped_column(BIG_JSON, nullable=True)
    output: Mapped[Any] = mapped_column(BIG_JSON, nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    item_metadata: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)

    latency_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    retry_count: Mapped[int] = mapped_column(Integer, default=0)
    trace_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    trace_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)

    @property
    def trace_content(self) -> list[dict[str, Any]]:
        """Return the native OpenTelemetry spans associated with this item."""
        session = object_session(self)
        if session is None or not self.trace_id:
            return []
        if not session.in_transaction():
            # Analysis ends its read transaction before awaiting a model call
            # and builds each prompt, which reads these spans, inside that
            # call. A read on the owning session would begin a transaction
            # left idle for the whole call (PostgreSQL ends it after 60 s), so
            # read on a short-lived session instead.
            with Session(bind=session.get_bind(Span)) as reader:
                return self._trace_content_from(reader)
        return self._trace_content_from(session)

    def _trace_content_from(self, session: Session) -> list[dict[str, Any]]:
        spans = (
            session.query(Span)
            .filter(Span.run_id == self.run_id, Span.trace_id == self.trace_id)
            .order_by(Span.start_time_ns.asc(), Span.id.asc())
            .all()
        )
        return [
            {
                "span_id": span.span_id,
                "parent_span_id": span.parent_span_id,
                "name": span.name,
                "kind": span.kind,
                "start_time_ns": span.start_time_ns,
                "end_time_ns": span.end_time_ns,
                "duration_ms": span.duration_ms,
                "status": span.status,
                "attributes": span.attributes or {},
                "events": span.events or [],
                "links": span.links or [],
            }
            for span in spans
        ]

    __table_args__ = (
        UniqueConstraint("run_id", "item_id", name="uq_run_item"),
        Index("ix_run_item_run_index", "run_id", "index"),
        Index("ix_run_item_run_trace", "run_id", "trace_id"),
    )


class Dataset(Base):
    __tablename__ = "datasets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"), index=True)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    slug: Mapped[str] = mapped_column(String(200), nullable=False, index=True)
    description: Mapped[str] = mapped_column(Text, default="")
    tags: Mapped[list[str]] = mapped_column(JSON, default=list)
    # Private test set: item contents, and those of runs evaluated on it, are
    # admin-only (``permissions.can_view_dataset_items``).
    private_test_set: Mapped[bool] = mapped_column(
        Boolean, default=False, server_default=false(), nullable=False
    )
    # 'project' = every project member can view and modify (the default);
    # 'restricted' = only managers, admins, the creator and granted users
    # (``DatasetGrant``). See ``permissions.dataset_access_level``.
    access_mode: Mapped[str] = mapped_column(
        String(16), default="project", server_default="project", nullable=False
    )
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, default=None, index=True)
    # Who deleted it (shown in Deleted datasets); the audit log keeps the full record.
    deleted_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True, default=None)

    versions: Mapped[list["DatasetVersion"]] = relationship("DatasetVersion", lazy="noload")
    aliases: Mapped[list["DatasetAlias"]] = relationship("DatasetAlias", lazy="noload")

    __table_args__ = (
        UniqueConstraint("project_id", "slug", name="uq_dataset_project_slug"),
        Index("ix_datasets_project_deleted", "project_id", "deleted_at"),
    )


class DatasetGrant(Base):
    """A per-user access grant on a dataset (``view`` or ``modify``)."""

    __tablename__ = "dataset_grants"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    dataset_id: Mapped[str] = mapped_column(ForeignKey("datasets.id", ondelete="CASCADE"), index=True)
    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    level: Mapped[str] = mapped_column(String(16), nullable=False)
    granted_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (UniqueConstraint("dataset_id", "user_id", name="uq_dataset_grant_user"),)


class DatasetVersion(Base):
    __tablename__ = "dataset_versions"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    dataset_id: Mapped[str] = mapped_column(ForeignKey("datasets.id"), index=True)
    version: Mapped[str] = mapped_column(String(100), nullable=False)
    # Optional human-friendly label shown alongside the immutable vN identifier.
    name: Mapped[str] = mapped_column(String(200), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    status: Mapped[DatasetVersionStatus] = mapped_column(
        Enum(DatasetVersionStatus, values_callable=lambda e: [x.value for x in e]),
        default=DatasetVersionStatus.DRAFT,
        index=True,
    )
    source_type: Mapped[str] = mapped_column(String(50), default="api")
    source_uri: Mapped[str] = mapped_column(Text, default="")
    parent_version_id: Mapped[Optional[str]] = mapped_column(ForeignKey("dataset_versions.id"), nullable=True, index=True)
    base_version_id: Mapped[Optional[str]] = mapped_column(ForeignKey("dataset_versions.id"), nullable=True, index=True)
    schema: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    labels: Mapped[list[str]] = mapped_column(JSON, default=list)
    item_count: Mapped[int] = mapped_column(Integer, default=0)
    content_hash: Mapped[str] = mapped_column(String(64), default="")
    created_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    published_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)
    published_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    is_default: Mapped[bool] = mapped_column(Boolean, default=False)
    # Added / modified / deleted / unchanged items relative to the parent, stored
    # once both sides are immutable (published); NULL means "compute on read".
    change_counts: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON(none_as_null=True), nullable=True, default=None)

    items: Mapped[list["DatasetItem"]] = relationship("DatasetItem", lazy="noload")

    __table_args__ = (
        UniqueConstraint("dataset_id", "version", name="uq_dataset_version"),
        Index("ix_dataset_versions_dataset_status", "dataset_id", "status"),
    )


class DatasetAlias(Base):
    __tablename__ = "dataset_aliases"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    dataset_id: Mapped[str] = mapped_column(ForeignKey("datasets.id"), index=True)
    alias: Mapped[str] = mapped_column(String(100), nullable=False)
    dataset_version_id: Mapped[str] = mapped_column(ForeignKey("dataset_versions.id"), index=True)
    updated_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (UniqueConstraint("dataset_id", "alias", name="uq_dataset_alias"),)


class DatasetItem(Base):
    __tablename__ = "dataset_items"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    dataset_version_id: Mapped[str] = mapped_column(ForeignKey("dataset_versions.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(200), nullable=False)
    index: Mapped[int] = mapped_column(Integer, default=0)
    input: Mapped[Any] = mapped_column(JSON)
    expected_output: Mapped[Any] = mapped_column(JSON, nullable=True)
    item_metadata: Mapped[dict[str, Any]] = mapped_column("metadata", JSON, default=dict)
    labels: Mapped[list[str]] = mapped_column(JSON, default=list)
    fingerprint: Mapped[str] = mapped_column(String(64), index=True)
    # Normalized text of item_id, input, expected output and metadata, written on
    # every insert/update (see the listeners below) so search is a plain LIKE that
    # a trigram index can serve. NULL only on rows written before migration 0068
    # until the backfill_dataset_search_text maintenance job reaches them.
    search_text: Mapped[Optional[str]] = mapped_column(Text, nullable=True, default=None)
    # Disabled items stay in a draft but are left out of runs once it is
    # published (draft-only edits; see api/datasets.py ``:disable`` / ``:enable``).
    disabled_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True, default=None)
    disabled_by_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True, default=None)
    disabled_reason: Mapped[str] = mapped_column(String(500), default="", server_default="", nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("dataset_version_id", "item_id", name="uq_dataset_item_id"),
        Index("ix_dataset_item_version_fingerprint", "dataset_version_id", "fingerprint"),
        Index("ix_dataset_items_version_disabled", "dataset_version_id", "disabled_at"),
    )


@event.listens_for(DatasetItem, "before_insert")
@event.listens_for(DatasetItem, "before_update")
def _dataset_item_search_text(_mapper, _connection, target: DatasetItem) -> None:
    from qym_platform.services.dataset_search import dataset_item_search_text

    target.search_text = dataset_item_search_text(
        target.item_id, target.input, target.expected_output, target.item_metadata
    )


class DatasetItemRevision(Base):
    __tablename__ = "dataset_item_revisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    dataset_item_id: Mapped[Optional[int]] = mapped_column(ForeignKey("dataset_items.id"), nullable=True, index=True)
    dataset_version_id: Mapped[str] = mapped_column(ForeignKey("dataset_versions.id"), index=True)
    revision_number: Mapped[int] = mapped_column(Integer)
    change_type: Mapped[str] = mapped_column(String(30))
    before: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    after: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    actor_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"), index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        Index("ix_dataset_item_revisions_version_item", "dataset_version_id", "dataset_item_id"),
    )


class DatasetVersionChange(Base):
    __tablename__ = "dataset_version_changes"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    dataset_version_id: Mapped[str] = mapped_column(ForeignKey("dataset_versions.id"), index=True)
    parent_version_id: Mapped[Optional[str]] = mapped_column(ForeignKey("dataset_versions.id"), nullable=True, index=True)
    change_summary: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class RunItemAttempt(Base):
    __tablename__ = "run_item_attempts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(200), index=True)
    # Repeat runs: which pass this attempt belongs to (1 = classic run).
    pass_number: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    attempt_number: Mapped[int] = mapped_column(Integer)
    status: Mapped[str] = mapped_column(String(20), default="FAILED")
    latency_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    task_started_at_ms: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    trace_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    trace_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    is_last_attempt: Mapped[bool] = mapped_column(Boolean, default=False)
    # The pass's output — populated on the final attempt of each pass so the
    # UI can show per-pass outputs without bloating every retry row.
    output: Mapped[Any] = mapped_column(BIG_JSON, nullable=True)

    __table_args__ = (
        UniqueConstraint(
            "run_id",
            "item_id",
            "pass_number",
            "attempt_number",
            name="uq_run_item_pass_attempt",
        ),
        Index("ix_run_item_attempt_run_item", "run_id", "item_id"),
    )


class RunItemScore(Base):
    __tablename__ = "run_item_scores"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(200), index=True)
    metric_name: Mapped[str] = mapped_column(String(200), index=True)
    score_numeric: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    score_raw: Mapped[Any] = mapped_column(BIG_JSON, nullable=True)
    meta: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    label: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    __table_args__ = (UniqueConstraint("run_id", "item_id", "metric_name", name="uq_run_item_metric"),)


class RunMetricSpec(Base):
    """Immutable metric semantics captured when a run is created."""

    __tablename__ = "run_metric_specs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    metric_name: Mapped[str] = mapped_column(String(200))
    position: Mapped[int] = mapped_column(Integer, default=0)
    schema_version: Mapped[int] = mapped_column(Integer, default=1)
    score_type: Mapped[str] = mapped_column(String(30))
    # "maximize" / "minimize"; NULL when the metric declares no direction
    # (views then show it neutrally).
    direction: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    pass_threshold: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    sample_reducer: Mapped[str] = mapped_column(String(20), default="mean")
    run_reducer: Mapped[str] = mapped_column(String(20), default="mean")
    unit: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    precision: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # The run's declared headline metric (at most one per run).
    is_primary: Mapped[Optional[bool]] = mapped_column(Boolean, nullable=True)

    __table_args__ = (
        UniqueConstraint("run_id", "metric_name", name="uq_run_metric_spec"),
        Index("ix_run_metric_specs_run_position", "run_id", "position"),
    )


class RunItemPassScore(Base):
    """One numeric score per (run, item, metric, pass) for repeat runs.

    ``RunItemScore`` keeps its one-row-per-(run, item, metric) contract and
    holds the REDUCED mean over passes — this narrow table carries the
    per-pass detail (accuracy-vs-k, attempt pooling) without JSON parsing.
    """

    __tablename__ = "run_item_pass_scores"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(200))
    metric_name: Mapped[str] = mapped_column(String(200))
    pass_number: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    score_numeric: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    label: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    # Per-pass judge output (explanation, criteria, judge model, …) — the
    # same shape RunItemScore.meta holds for the reduced score.
    meta: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)

    __table_args__ = (
        UniqueConstraint(
            "run_id",
            "item_id",
            "metric_name",
            "pass_number",
            name="uq_run_item_metric_pass",
        ),
        Index("ix_run_item_pass_scores_run_metric", "run_id", "metric_name"),
        # Migration 0101 (C073): the numbers read from the index alone.
        Index(
            "ix_run_item_pass_scores_cover",
            "run_id",
            "metric_name",
            "item_id",
            "pass_number",
            postgresql_include=["score_numeric"],
        ),
    )


class RunMetricAnalysis(Base):
    """Cached repeat-analysis curves for one run metric and pass threshold."""

    __tablename__ = "run_metric_analyses"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    metric_name: Mapped[str] = mapped_column(String(200))
    # Integer micros avoid floating-point equality in the cache key.
    threshold_micros: Mapped[int] = mapped_column(Integer)
    method_version: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    source_signature: Mapped[str] = mapped_column(String(64))
    payload: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint(
            "run_id", "metric_name", "threshold_micros", "method_version",
            name="uq_run_metric_analysis_cache",
        ),
        Index(
            "ix_run_metric_analyses_lookup", "run_id", "metric_name", "threshold_micros"
        ),
    )


class Approval(Base):
    __tablename__ = "approvals"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), unique=True, index=True)
    submitted_by_user_id: Mapped[str] = mapped_column(ForeignKey("users.id"))
    submitted_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    decision_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    decision_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    decision: Mapped[Optional[ApprovalDecision]] = mapped_column(Enum(ApprovalDecision), nullable=True)
    comment: Mapped[str] = mapped_column(Text, default="")
    # runs.status shows the review state while a run is in review. This keeps
    # the execution outcome (COMPLETED/FAILED) it had when it was submitted so
    # withdrawing a decision restores it. NULL for reviews started before 0062.
    execution_status: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)


class RunWorkflowEvent(Base):
    """Append-only history of a run's review transitions (submit/approve/...)."""

    __tablename__ = "run_workflow_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"))
    action: Mapped[str] = mapped_column(String(20))
    from_status: Mapped[str] = mapped_column(String(20))
    to_status: Mapped[str] = mapped_column(String(20))
    actor_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    comment: Mapped[str] = mapped_column(Text, default="")
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    # Copied from the approval row of a review that started before history
    # was kept, just before its first recorded transition overwrote the row.
    reconstructed: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    # The run owner, when a project manager or admin submitted the run for them.
    on_behalf_of_user_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)

    __table_args__ = (Index("ix_run_workflow_events_run", "run_id", "id"),)


class AuditLog(Base):
    __tablename__ = "audit_logs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    actor_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    action: Mapped[str] = mapped_column(String(200), index=True)
    entity_type: Mapped[str] = mapped_column(String(200), index=True)
    entity_id: Mapped[str] = mapped_column(String(200), index=True)
    before: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    after: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class RunEvent(Base):
    """Structural run history. Bodies live in run_items/attempts/scores; spans in ``spans``."""

    __tablename__ = "run_events"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    # (run_id, event_id) and (run_id, sequence) unique constraints already
    # serve run_id lookups; no separate single-column indexes.
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"))
    event_id: Mapped[str] = mapped_column(String(36))
    sequence: Mapped[int] = mapped_column(Integer)
    type: Mapped[str] = mapped_column(String(50))
    sent_at: Mapped[datetime] = mapped_column(DateTime)
    payload: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)

    __table_args__ = (
        UniqueConstraint("run_id", "event_id", name="uq_run_event_event_id"),
        UniqueConstraint("run_id", "sequence", name="uq_run_event_sequence"),
        # Every reader filters by type; on production this index is built by a
        # maintenance job (CONCURRENTLY), see migration 0051.
        Index("ix_run_events_run_type_seq", "run_id", "type", "sequence"),
    )


class Span(Base):
    """One OTEL span. On PostgreSQL the table is RANGE-partitioned by
    ``run_created_at`` (monthly) so raw-trace retention is a partition drop;
    ``create_all`` (tests) builds a plain table with the same columns.
    """

    __tablename__ = "spans"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    # Partition key, denormalized from runs.created_at at ingest. On PostgreSQL
    # the physical primary key is (id, run_created_at) — migration 0053 — but the
    # ORM identity stays ``id`` (globally unique via one identity sequence), which
    # also keeps SQLite's single-column autoincrement happy.
    run_created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)
    # uq_span (run_id, span_id) and ix_span_run_trace already lead with run_id.
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"))
    trace_id: Mapped[str] = mapped_column(String(64))
    span_id: Mapped[str] = mapped_column(String(32))
    parent_span_id: Mapped[Optional[str]] = mapped_column(String(32), nullable=True)
    name: Mapped[str] = mapped_column(String(500))
    kind: Mapped[str] = mapped_column(String(20), default="INTERNAL")
    start_time_ns: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    end_time_ns: Mapped[Optional[int]] = mapped_column(BigInteger, nullable=True)
    duration_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="UNSET")
    attributes: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    events: Mapped[list] = mapped_column(BIG_JSON, default=list)
    links: Mapped[list] = mapped_column(BIG_JSON, default=list)
    # Promoted from attributes at ingest so statistics/step-latency never load JSON.
    oi_kind: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    usage_scope: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    model_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    tool_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    token_total: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    token_prompt: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    token_completion: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)

    __table_args__ = (
        Index("ix_span_run_trace", "run_id", "trace_id"),
        # Migration 0101 (C073): step latency reads these columns from the index alone.
        Index(
            "ix_span_run_start_cover",
            "run_id",
            "start_time_ns",
            postgresql_include=[
                "id", "run_created_at", "trace_id", "span_id", "parent_span_id", "name",
                "duration_ms", "end_time_ns", "status", "oi_kind", "usage_scope", "model_name",
                "tool_name", "token_total", "token_prompt", "token_completion",
            ],
        ),
        UniqueConstraint("run_id", "span_id", "run_created_at", name="uq_span"),
    )


class RunTraceAggregate(Base):
    __tablename__ = "run_trace_aggregates"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    trace_id: Mapped[str] = mapped_column(String(64))
    span_count: Mapped[int] = mapped_column(Integer, default=0)
    tokens: Mapped[int] = mapped_column(Integer, default=0)
    cost: Mapped[float] = mapped_column(Float, default=0.0)
    llm_calls: Mapped[int] = mapped_column(Integer, default=0)
    tool_calls: Mapped[int] = mapped_column(Integer, default=0)
    tool_errors: Mapped[int] = mapped_column(Integer, default=0)
    malformed_tool_calls: Mapped[int] = mapped_column(Integer, default=0)
    noisy_reasoning: Mapped[int] = mapped_column(Integer, default=0)
    provider_errors: Mapped[int] = mapped_column(Integer, default=0)
    has_reasoning: Mapped[bool] = mapped_column(Boolean, default=False)
    has_reasoning_tokens: Mapped[bool] = mapped_column(Boolean, default=False)
    reasoning_tokens: Mapped[int] = mapped_column(Integer, default=0)
    # Full span-derived bucket (incl. latency totals/counts) so live trace
    # stats can be rebuilt without reloading every span of the run.
    # Plain JSON on purpose: named outer-scope buckets rely on insertion order,
    # which jsonb does not preserve.
    raw_bucket: Mapped[Optional[dict[str, Any]]] = mapped_column(JSON, nullable=True)

    __table_args__ = (
        Index("ix_run_trace_aggregate_run_trace", "run_id", "trace_id"),
        UniqueConstraint("run_id", "trace_id", name="uq_run_trace_aggregate"),
    )


class CorrectionStatus(str, enum.Enum):
    PENDING = "pending"
    APPROVED = "approved"
    REJECTED = "rejected"
    SUPERSEDED = "superseded"
    WITHDRAWN = "withdrawn"


class RootCauseRevision(Base):
    __tablename__ = "root_cause_revisions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(200), index=True)
    revision_number: Mapped[int] = mapped_column(Integer, nullable=False)
    actor_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    actor_source: Mapped[str] = mapped_column(String(20), nullable=False, default="human")
    before_state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    after_state: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    backfilled_from_legacy: Mapped[bool] = mapped_column(Boolean, default=False, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("run_id", "item_id", "revision_number", name="uq_root_cause_revision_number"),
        Index("ix_root_cause_revisions_run_item_created", "run_id", "item_id", "created_at"),
    )


class ReviewCorrection(Base):
    __tablename__ = "review_corrections"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id"), index=True)
    item_id: Mapped[str] = mapped_column(String(200), index=True)
    metric_name: Mapped[Optional[str]] = mapped_column(String(200), nullable=True, index=True)
    # NULL identifies the aggregate/classic review; positive values identify a repeat pass.
    pass_number: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    # Preserve deleted-pass evidence without associating it with a renumbered pass.
    pass_deleted_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    task: Mapped[str] = mapped_column(String(200), index=True)

    input_snapshot: Mapped[Any] = mapped_column(JSON, nullable=True)
    expected_snapshot: Mapped[Any] = mapped_column(JSON, nullable=True)
    output_snapshot: Mapped[Any] = mapped_column(JSON, nullable=True)
    scores_snapshot: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)

    ai_root_cause: Mapped[str] = mapped_column(String(200))
    # Plural category storage. The singular columns remain as the primary
    # category for compatibility with existing queries and clients.
    ai_root_causes: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    ai_root_cause_issues: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    ai_category_taxonomy: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    ai_root_cause_detail: Mapped[str] = mapped_column(Text, default="")
    ai_root_cause_note: Mapped[str] = mapped_column(Text, default="")
    ai_confidence: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    ai_solution: Mapped[str] = mapped_column(String(200), default="")
    ai_solution_note: Mapped[str] = mapped_column(Text, default="")

    human_root_cause: Mapped[str] = mapped_column(String(200))
    human_root_causes: Mapped[Optional[list[str]]] = mapped_column(JSON, nullable=True)
    human_root_cause_issues: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(
        JSON, nullable=True
    )
    human_category_taxonomy: Mapped[Optional[dict[str, Any]]] = mapped_column(
        JSON, nullable=True
    )
    human_root_cause_detail: Mapped[str] = mapped_column(Text, default="")
    human_root_cause_note: Mapped[str] = mapped_column(Text, default="")
    human_solution: Mapped[str] = mapped_column(String(200), default="")
    human_solution_note: Mapped[str] = mapped_column(Text, default="")

    corrected_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True, index=True)
    revision_id: Mapped[Optional[int]] = mapped_column(ForeignKey("root_cause_revisions.id"), nullable=True, index=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    status: Mapped[CorrectionStatus] = mapped_column(
        Enum(CorrectionStatus, values_callable=lambda e: [x.value for x in e]),
        default=CorrectionStatus.PENDING,
        index=True,
    )
    reviewed_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    reviewed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    review_comment: Mapped[str] = mapped_column(Text, default="")

    __table_args__ = (
        Index("ix_review_corrections_pass_scope", "run_id", "item_id", "metric_name", "pass_number", "is_active"),
        Index("ix_review_corrections_task_created", "task", "created_at"),
        Index("ix_review_corrections_run_item_active", "run_id", "item_id", "is_active"),
        Index(
            "ix_review_corrections_run_item_metric_active",
            "run_id",
            "item_id",
            "metric_name",
            "is_active",
        ),
    )


class RunTraceSummary(Base):
    """Private numeric accumulator for incremental live trace statistics."""

    __tablename__ = "run_trace_summaries"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True)
    totals: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)


class RunTraceContribution(Base):
    """Last applied item contribution, independent of mutable item metadata."""

    __tablename__ = "run_trace_contributions"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True)
    item_id: Mapped[str] = mapped_column(String(200), primary_key=True)
    item_order: Mapped[int] = mapped_column(BigInteger)
    trace_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    included: Mapped[bool] = mapped_column(Boolean, default=False)
    bucket: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    __table_args__ = (Index("ix_trace_contribution_run_trace", "run_id", "trace_id"),)


class RunCreateKey(Base):
    """An Idempotency-Key of ``POST /v1/runs`` and the run it created, kept 24 hours (C190, migration 0100)."""

    __tablename__ = "run_create_keys"
    project_id: Mapped[str] = mapped_column(String(36), primary_key=True)
    idempotency_key: Mapped[str] = mapped_column(String(200), primary_key=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"))
    created_at: Mapped[datetime] = mapped_column(DateTime, index=True)


class RunStepLatencySummary(Base):
    """The run page's step-latency summary of a run or one pass, stored on first read (C022, migration 0099)."""

    __tablename__ = "run_step_latency_summaries"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True)
    # 0 = every pass of the run
    pass_number: Mapped[int] = mapped_column(Integer, primary_key=True)
    rollup: Mapped[str] = mapped_column(String(8), primary_key=True)
    # The span set it was built from: run status, span count and highest span id.
    fingerprint: Mapped[str] = mapped_column(String(200))
    payload: Mapped[dict[str, Any]] = mapped_column(BIG_JSON)
    computed_at: Mapped[datetime] = mapped_column(DateTime)


class RunTraceNamedContribution(Base):
    """Indexed first-contributor order for named outer-scope trace latencies."""

    __tablename__ = "run_trace_named_contributions"
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), primary_key=True)
    item_id: Mapped[str] = mapped_column(String(200), primary_key=True)
    name: Mapped[str] = mapped_column(String(500), primary_key=True)
    item_order: Mapped[int] = mapped_column(BigInteger)
    name_position: Mapped[int] = mapped_column(Integer)
    __table_args__ = (Index("ix_trace_named_first", "run_id", "name", "item_order", "name_position"),)

# Import projection mappings so Base.metadata includes their durable tables.
from qym_platform.db.maintenance_models import MaintenanceJob  # noqa: E402,F401
from qym_platform.db.background_job_models import BackgroundJob, ServiceHeartbeat  # noqa: E402,F401
from qym_platform.db.feedback_models import (  # noqa: E402,F401
    FeedbackAgentConnection, FeedbackMessage, FeedbackRequest, FeedbackRequestEvent,
)
from qym_platform.db.dashboard_models import (  # noqa: E402,F401
    DashboardChangeEvent, DashboardEventCause, DashboardRecordState,
    DashboardRecordCause, DashboardRunDimension, DashboardRunSummary,
    DashboardBucketRollup, DashboardHistogram, DashboardPartitionState,
    DashboardDeadLetter,
)
from qym_platform.services.dashboard_outbox import install_dashboard_outbox_hooks
install_dashboard_outbox_hooks()


class LiveSource(Base):
    __tablename__ = "live_sources"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    key: Mapped[str] = mapped_column(String(100))
    name: Mapped[str] = mapped_column(String(200))
    environment: Mapped[str] = mapped_column(String(50))
    product: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    last_heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_turn_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_poll_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    worker: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    day_key_timezone: Mapped[str] = mapped_column(String(40), default="UTC")
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    desired_state: Mapped[str] = mapped_column(String(10), default="running", server_default="running")
    state_changed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    state_changed_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    worker_key_id: Mapped[Optional[str]] = mapped_column(ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True)
    worker_key_changed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    worker_key_changed_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    settings_versions: Mapped[list["LiveWorkerSettings"]] = relationship(cascade="all, delete-orphan")
    jobs: Mapped[list["LiveJob"]] = relationship(cascade="all, delete-orphan")
    events: Mapped[list["LiveWorkerEvent"]] = relationship(cascade="all, delete-orphan")

    __table_args__ = (UniqueConstraint("project_id", "key", name="uq_live_source_key"),)


class LiveWorkerSettings(Base):
    __tablename__ = "live_worker_settings"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id", ondelete="CASCADE"))
    version: Mapped[int] = mapped_column(Integer)
    values: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    secrets_encrypted: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    secret_hints: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    note: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("source_id", "version", name="uq_live_worker_settings_version"),
    )


class LiveJob(Base):
    __tablename__ = "live_jobs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id", ondelete="CASCADE"))
    kind: Mapped[str] = mapped_column(String(30))
    params: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    status: Mapped[str] = mapped_column(String(20))
    progress: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    requested_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    requested_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    cancel_requested_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        Index("ix_live_jobs_source_status", "source_id", "status"),
        Index(
            "uq_live_jobs_active",
            "source_id",
            "kind",
            unique=True,
            postgresql_where=text("status IN ('queued','running')"),
            sqlite_where=text("status IN ('queued','running')"),
        ),
    )


class LiveWorkerEvent(Base):
    __tablename__ = "live_worker_events"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id", ondelete="CASCADE"))
    level: Mapped[str] = mapped_column(String(10))
    component: Mapped[str] = mapped_column(String(30))
    code: Mapped[str] = mapped_column(String(60))
    message: Mapped[str] = mapped_column(Text)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    fingerprint: Mapped[str] = mapped_column(String(64))
    count: Mapped[int] = mapped_column(Integer, default=1)
    first_at: Mapped[datetime] = mapped_column(DateTime)
    last_at: Mapped[datetime] = mapped_column(DateTime)

    __table_args__ = (
        Index("ix_live_worker_events_source_last", "source_id", "last_at"),
        Index("ix_live_worker_events_source_fp", "source_id", "fingerprint"),
    )


class LiveMetricSpec(Base):
    __tablename__ = "live_metric_specs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id"))
    metric_name: Mapped[str] = mapped_column(String(200))
    position: Mapped[int] = mapped_column(Integer, default=0)
    score_type: Mapped[str] = mapped_column(String(30))
    direction: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    pass_threshold: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    unit: Mapped[Optional[str]] = mapped_column(String(80), nullable=True)
    precision: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    is_primary: Mapped[bool] = mapped_column(Boolean, default=False)
    group_name: Mapped[str] = mapped_column("group", String(50))
    label: Mapped[str] = mapped_column(String(120))
    description: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    values: Mapped[Optional[list[dict[str, Any]]]] = mapped_column(BIG_JSON, nullable=True)

    __table_args__ = (
        UniqueConstraint("source_id", "metric_name", name="uq_live_metric_spec"),
    )


class LiveDay(Base):
    __tablename__ = "live_days"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id"))
    day: Mapped[date] = mapped_column(Date)
    run_ref: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    status: Mapped[str] = mapped_column(String(20), default="running")
    turns_seen: Mapped[int] = mapped_column(Integer, default=0)
    evaluated: Mapped[int] = mapped_column(Integer, default=0)
    failed: Mapped[int] = mapped_column(Integer, default=0)
    incomplete: Mapped[int] = mapped_column(Integer, default=0)
    excluded: Mapped[int] = mapped_column(Integer, default=0)
    first_poll_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_poll_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    closed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    polls: Mapped[int] = mapped_column(Integer, default=0)
    max_poll_gap_s: Mapped[int] = mapped_column(Integer, default=0)
    parameters: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)

    __table_args__ = (UniqueConstraint("source_id", "day", name="uq_live_day"),)


class LiveTurn(Base):
    __tablename__ = "live_turns"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id"))
    day: Mapped[date] = mapped_column(Date)
    turn_id: Mapped[str] = mapped_column(String(200))
    conversation_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    turn_index: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    turn_at: Mapped[datetime] = mapped_column(DateTime)
    evaluated_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    user_ref: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    mode: Mapped[Optional[str]] = mapped_column(String(50), nullable=True)
    status: Mapped[str] = mapped_column(String(30))
    outcome: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    label: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    label_reason: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    question: Mapped[str] = mapped_column(Text)
    answer: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    sql: Mapped[list[dict[str, Any]]] = mapped_column(BIG_JSON, default=list)
    latency_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    result_rows: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    tool_calls: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    trace_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)
    eval_trace_url: Mapped[Optional[str]] = mapped_column(String(2000), nullable=True)
    summary: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    detail: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    rejected: Mapped[Optional[list[str]]] = mapped_column(BIG_JSON, nullable=True)

    __table_args__ = (
        UniqueConstraint("source_id", "turn_id", name="uq_live_turn"),
        Index("ix_live_turns_source_day", "source_id", "day"),
        Index("ix_live_turns_source_turn_at", "source_id", "turn_at"),
        Index("ix_live_turns_source_label", "source_id", "label"),
        Index("ix_live_turns_source_conv", "source_id", "conversation_id", "turn_at"),
        Index("ix_live_turns_source_user", "source_id", "user_ref"),
    )


class LiveTurnScore(Base):
    __tablename__ = "live_turn_scores"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    turn_pk: Mapped[int] = mapped_column(BIG_ID, ForeignKey("live_turns.id", ondelete="CASCADE"))
    metric_name: Mapped[str] = mapped_column(String(200))
    score_numeric: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    score_raw: Mapped[Any] = mapped_column(BIG_JSON, nullable=True)
    label: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    explanation: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    meta: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    skipped: Mapped[bool] = mapped_column(Boolean, default=False)
    skip_reason: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)

    __table_args__ = (
        UniqueConstraint("turn_pk", "metric_name", name="uq_live_turn_metric"),
    )


class LiveChartImage(Base):
    __tablename__ = "live_chart_images"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    turn_pk: Mapped[int] = mapped_column(BIG_ID, ForeignKey("live_turns.id", ondelete="CASCADE"), index=True)
    ref: Mapped[str] = mapped_column(String(100))
    content_type: Mapped[str] = mapped_column(String(32))
    byte_size: Mapped[int] = mapped_column(Integer)
    width: Mapped[int] = mapped_column(Integer)
    height: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    image: Mapped[bytes] = mapped_column(LargeBinary)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("turn_pk", "ref", name="uq_live_chart_image"),
    )


class LiveChartSnapshot(Base):
    """The drawn chart of a live turn as text; the page redraws it in a locked frame."""

    __tablename__ = "live_chart_snapshots"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    turn_pk: Mapped[int] = mapped_column(BIG_ID, ForeignKey("live_turns.id", ondelete="CASCADE"), index=True)
    ref: Mapped[str] = mapped_column(String(100))
    # zlib-compressed UTF-8 markup; html_size is its size before compression, byte_size as stored.
    html: Mapped[bytes] = mapped_column(LargeBinary)
    html_size: Mapped[int] = mapped_column(Integer)
    byte_size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    style_sha256: Mapped[str] = mapped_column(String(64))
    viewport_width: Mapped[int] = mapped_column(Integer)
    viewport_height: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    box_x: Mapped[int] = mapped_column(Integer)
    box_y: Mapped[int] = mapped_column(Integer)
    box_width: Mapped[int] = mapped_column(Integer)
    box_height: Mapped[int] = mapped_column(Integer)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("turn_pk", "ref", name="uq_live_chart_snapshot"),
        Index("ix_live_chart_snapshots_style_sha256", "style_sha256"),
    )


class LiveChartStyle(Base):
    """A stylesheet that chart snapshots of one source refer to by content hash."""

    __tablename__ = "live_chart_styles"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id", ondelete="CASCADE"))
    sha256: Mapped[str] = mapped_column(String(64))
    # zlib-compressed UTF-8 stylesheet; css_size is its size before compression, byte_size as stored.
    css: Mapped[bytes] = mapped_column(LargeBinary)
    css_size: Mapped[int] = mapped_column(Integer)
    byte_size: Mapped[int] = mapped_column(Integer)
    received_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("source_id", "sha256", name="uq_live_chart_style"),
    )


class LiveCanaryResult(Base):
    __tablename__ = "live_canary_results"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    source_id: Mapped[str] = mapped_column(ForeignKey("live_sources.id"))
    canary: Mapped[str] = mapped_column(String(50))
    checked_at: Mapped[datetime] = mapped_column(DateTime)
    status: Mapped[str] = mapped_column(String(20))
    fault: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    latency_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    detail: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    eval_code_version: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)

    __table_args__ = (
        UniqueConstraint("source_id", "canary", "checked_at", name="uq_live_canary_result"),
        Index("ix_live_canary_results_source_canary_checked", "source_id", "canary", "checked_at"),
    )


# ---------------------------------------------------------------------------
# Performance: load tests of a target system, executed by a separate runner
# (docs/performance-runner-protocol-v1.0.md). Migration 0108.
# ---------------------------------------------------------------------------

PERFORMANCE_TEST_TYPES = ("breakpoint", "smoke", "soak")
# A status says where the process is or how it ended; the result of the test is the
# verdict. Nothing returns to ``queued``; the last five are final.
PERFORMANCE_RUN_STATUSES = (
    "queued",
    "starting",
    "running",
    "stopping",
    "finished",
    "stopped",
    "failed",
    "interrupted",
    "expired",
)
PERFORMANCE_ACTIVE_RUN_STATUSES = ("queued", "starting", "running", "stopping")
PERFORMANCE_FINAL_RUN_STATUSES = ("finished", "stopped", "failed", "interrupted", "expired")
# Why a run ended other than by running to its end (``PerformanceRun.status_reason``).
PERFORMANCE_STATUS_REASONS = (
    "stopped_before_claim",
    "stopped_by_person",
    "preflight_failed",
    "k6_failed",
    "runner_restarted",
    "runner_silent",
    "runner_shutdown",
    "stopped_while_runner_silent",
    "not_claimed",
)
PERFORMANCE_TOKEN_NAMES = ("refresh_token", "access_token")
# The suite's own paths and cookie name: a new target gets them unless a Manager says otherwise.
PERFORMANCE_DEFAULT_CHAT_PATH = "/change/api/chat"
PERFORMANCE_DEFAULT_AUTH_PATH = "/auth/token"
PERFORMANCE_DEFAULT_REFRESH_COOKIE_NAME = "estishraf_rt"

# The partial unique indexes below repeat this condition as SQL text.
_PERFORMANCE_ACTIVE_RUN = "status IN ('queued','starting','running','stopping')"
_PERFORMANCE_TARGET_LISTED = "archived_at IS NULL"


def _performance_target_settings() -> dict[str, Any]:
    return {
        "auth_server": None,
        "refresh_cookie_name": PERFORMANCE_DEFAULT_REFRESH_COOKIE_NAME,
    }


class PerformanceRunner(Base):
    """The runner process of a project, as it registered itself.

    ``instance_id`` is new at every process start; only a registration replaces it.
    ``last_heartbeat_at`` is qym's receive time. ``runner_key_id`` is the API key a
    Manager chose: token values are disclosed to that key alone. ``registered_key_id``
    is the key the runner last registered with.
    """

    __tablename__ = "performance_runners"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    key: Mapped[str] = mapped_column(String(100))
    name: Mapped[str] = mapped_column(String(200))
    info: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    instance_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    registered_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    registered_key_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True
    )
    # idle, preflight, running, stopping or finishing: the runner's own word in its last heartbeat.
    reported_state: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    # The run the runner says it works on; not a foreign key (the run may be purged).
    current_run_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    last_heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    runner_key_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True
    )
    runner_key_changed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    runner_key_changed_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (UniqueConstraint("project_id", "key", name="uq_performance_runner_key"),)


class PerformanceTarget(Base):
    """A system under test, added by a Manager. Archived, never deleted, once it has runs.

    ``base_url`` is the origin (scheme and host, no path). Among the targets of a
    project that are not archived, ``name`` and ``base_url`` are each unique.
    ``settings`` holds ``auth_server`` (null = ``base_url``) and ``refresh_cookie_name``.
    """

    __tablename__ = "performance_targets"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    kind: Mapped[str] = mapped_column(String(30), default="chat", server_default="chat")
    name: Mapped[str] = mapped_column(String(200))
    base_url: Mapped[str] = mapped_column(String(500))
    chat_path: Mapped[str] = mapped_column(String(500), default=PERFORMANCE_DEFAULT_CHAT_PATH)
    # Path of the sign-in renewal route (``token_refresh_path`` in the API).
    auth_path: Mapped[str] = mapped_column(String(500), default=PERFORMANCE_DEFAULT_AUTH_PATH)
    is_production: Mapped[bool] = mapped_column(Boolean, default=False, server_default=false())
    # The target's own limits; NULL means only the platform limit applies.
    max_users: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    max_duration_s: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    settings: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=_performance_target_settings)
    archived_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    tokens: Mapped[list["PerformanceTargetToken"]] = relationship(
        cascade="all, delete-orphan", order_by="PerformanceTargetToken.name"
    )

    __table_args__ = (
        Index(
            "uq_performance_target_name",
            "project_id",
            "name",
            unique=True,
            postgresql_where=text(_PERFORMANCE_TARGET_LISTED),
            sqlite_where=text(_PERFORMANCE_TARGET_LISTED),
        ),
        Index(
            "uq_performance_target_base_url",
            "project_id",
            "kind",
            "base_url",
            unique=True,
            postgresql_where=text(_PERFORMANCE_TARGET_LISTED),
            sqlite_where=text(_PERFORMANCE_TARGET_LISTED),
        ),
    )


class PerformanceTargetToken(Base):
    """One saved sign-in token of a target, encrypted at rest (``secrets.encrypt_llm_api_key``).

    ``token_hint`` is the last 4 characters; ``version`` rises by 1 with every
    replacement. ``updated_by_user_id`` is NULL when the runner reported a rotated token.
    """

    __tablename__ = "performance_target_tokens"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    target_id: Mapped[str] = mapped_column(ForeignKey("performance_targets.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(100))
    token_encrypted: Mapped[str] = mapped_column(Text)
    token_hint: Mapped[str] = mapped_column(String(200))
    history_encrypted: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    generation: Mapped[int] = mapped_column(Integer, default=1, server_default="1")
    version: Mapped[int] = mapped_column(Integer, default=1)
    expires_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    updated_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (UniqueConstraint("target_id", "name", name="uq_performance_target_token"),)


class PerformanceRun(Base):
    """One load test: started by a person, claimed once by the runner, never resumed.

    ``number`` counts the runs of a project ("Run 24"). ``config`` is the frozen
    snapshot written at the start (target, token names with hints and versions,
    plan, mix, dataset facts, options, note) and never changes. ``progress`` is the
    runner's last report, ``progress_seq`` its sequence number. ``last_seen_at`` is
    qym's receive time of the last sign of life from the claiming instance (the
    claim, a heartbeat, a progress report). The headline columns are copied from the
    summary for the history table. ``report_received_at`` stays after retention has
    deleted the report file. At most one run per runner and one per target is active.
    """

    __tablename__ = "performance_runs"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(ForeignKey("projects.id"))
    number: Mapped[int] = mapped_column(Integer)
    runner_id: Mapped[str] = mapped_column(ForeignKey("performance_runners.id"))
    target_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("performance_targets.id", ondelete="SET NULL"), nullable=True
    )
    # The dataset as it was at the start is in ``config``; the ids are for reading the items.
    target_kind: Mapped[str] = mapped_column(String(30), default="chat", server_default="chat")
    credential_generation: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    dataset_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    dataset_version_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("dataset_versions.id", ondelete="SET NULL"), nullable=True
    )
    test_type: Mapped[str] = mapped_column(String(30))
    status: Mapped[str] = mapped_column(String(20), default="queued")
    # The suite's own word, stored as it came.
    verdict: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    config: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    progress: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    progress_seq: Mapped[int] = mapped_column(Integer, default=0)
    requested_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    requested_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    claimed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    claim_instance_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_report_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_seen_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    stop_requested_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    stop_requested_by_user_id: Mapped[Optional[str]] = mapped_column(ForeignKey("users.id"), nullable=True)
    stop_reason: Mapped[Optional[str]] = mapped_column(String(500), nullable=True)
    # One of PERFORMANCE_STATUS_REASONS, written with the final status; NULL while all is normal.
    status_reason: Mapped[Optional[str]] = mapped_column(String(40), nullable=True)
    token_needed: Mapped[Optional[str]] = mapped_column(String(100), nullable=True)
    error: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    exit_code: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    safe_load_users: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    breaking_level_users: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    breaking_reason: Mapped[Optional[str]] = mapped_column(String(20), nullable=True)
    recommended_max_users: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    p95_at_safe_load_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    answers_measured: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    answers_total: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    errors_total: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    error_rate_pct: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    p95_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    ttfb_p95_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    max_users: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    duration_s: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    quality_mean: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    discovery: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    steps_received: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    steps_dropped: Mapped[int] = mapped_column(Integer, default=0, server_default="0")
    p95_at_break_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    open_p95_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    filter_p95_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    highest_tested_users: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    opens_measured: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    opens_total: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    filters_total: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    charts_drawn: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    charts_failed: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    questions_received: Mapped[int] = mapped_column(Integer, default=0)
    questions_dropped: Mapped[int] = mapped_column(Integer, default=0)
    log_lines_received: Mapped[int] = mapped_column(Integer, default=0)
    log_lines_dropped: Mapped[int] = mapped_column(Integer, default=0)
    summary: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    report_received_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, onupdate=datetime.utcnow)

    __table_args__ = (
        UniqueConstraint("project_id", "number", name="uq_performance_run_number"),
        Index("ix_performance_runs_project_requested", "project_id", "requested_at"),
        Index("ix_performance_runs_target", "target_id", "requested_at"),
        Index(
            "uq_performance_runs_active_runner",
            "runner_id",
            unique=True,
            postgresql_where=text(_PERFORMANCE_ACTIVE_RUN),
            sqlite_where=text(_PERFORMANCE_ACTIVE_RUN),
        ),
        Index(
            "uq_performance_runs_active_target",
            "target_id",
            unique=True,
            postgresql_where=text(_PERFORMANCE_ACTIVE_RUN),
            sqlite_where=text(_PERFORMANCE_ACTIVE_RUN),
        ),
    )


class PerformanceQuestion(Base):
    """One asked question of a run; ``(run_id, seq)`` is its identity.

    ``level`` is NULL for an answer no level counts. ``user_number`` is the
    simulated user (``user`` in the API). qym keeps the first 2,000 characters of
    the question and the first 1,000 of the answer.
    """

    __tablename__ = "performance_questions"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("performance_runs.id", ondelete="CASCADE"))
    seq: Mapped[int] = mapped_column(Integer)
    asked_at: Mapped[datetime] = mapped_column(DateTime)
    elapsed_s: Mapped[float] = mapped_column(Float)
    stage: Mapped[str] = mapped_column(String(20))
    level: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    user_number: Mapped[int] = mapped_column(Integer)
    tier: Mapped[str] = mapped_column(String(50))
    question_id: Mapped[str] = mapped_column(String(200))
    is_followup: Mapped[bool] = mapped_column(Boolean, default=False)
    question: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(20))
    http_status: Mapped[int] = mapped_column(Integer)
    error_kind: Mapped[Optional[str]] = mapped_column(String(60), nullable=True)
    duration_ms: Mapped[float] = mapped_column(Float)
    ttfb_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    quality: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    no_data: Mapped[bool] = mapped_column(Boolean, default=False)
    warmup: Mapped[bool] = mapped_column(Boolean, default=False)
    attempts: Mapped[int] = mapped_column(Integer, default=1)
    answer: Mapped[Optional[str]] = mapped_column(Text, nullable=True)
    answer_truncated: Mapped[bool] = mapped_column(Boolean, default=False)

    __table_args__ = (
        UniqueConstraint("run_id", "seq", name="uq_performance_question"),
        Index("ix_performance_questions_run_status", "run_id", "status"),
        Index("ix_performance_questions_run_level", "run_id", "level"),
        Index("ix_performance_questions_run_tier", "run_id", "tier"),
    )


class PerformanceDashboardStep(Base):
    """One dashboard operation; canonical IDs preserve JSON type and comparisons."""

    __tablename__ = "performance_dashboard_steps"
    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("performance_runs.id", ondelete="CASCADE"))
    seq: Mapped[int] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime)
    elapsed_s: Mapped[float] = mapped_column(Float)
    stage: Mapped[str] = mapped_column(String(20))
    level: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    user_number: Mapped[int] = mapped_column(Integer)
    type: Mapped[str] = mapped_column(String(10))
    dashboard_id: Mapped[Any] = mapped_column(JSON, nullable=False)
    dashboard_key: Mapped[str] = mapped_column(String(1024))
    title: Mapped[str] = mapped_column(String(500))
    insight_id: Mapped[Optional[Any]] = mapped_column(JSON, nullable=True)
    control: Mapped[Optional[Any]] = mapped_column(JSON, nullable=True)
    step: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    http_status: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    error_class: Mapped[Optional[str]] = mapped_column(String(30), nullable=True)
    duration_ms: Mapped[Optional[float]] = mapped_column(Float, nullable=True)
    charts: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    charts_ok: Mapped[Optional[int]] = mapped_column(Integer, nullable=True)
    errors: Mapped[dict[str, Any]] = mapped_column(JSON)
    __table_args__ = (
        UniqueConstraint("run_id", "seq", name="uq_performance_dashboard_step"),
        Index("ix_performance_steps_run_type", "run_id", "type"),
        Index("ix_performance_steps_run_dashboard", "run_id", "dashboard_key"),
        Index("ix_performance_steps_run_level", "run_id", "level"),
    )


class PerformanceLogLine(Base):
    """One line of a run's log; ``(run_id, seq)`` is its identity and its order."""

    __tablename__ = "performance_log_lines"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    run_id: Mapped[str] = mapped_column(ForeignKey("performance_runs.id", ondelete="CASCADE"))
    seq: Mapped[int] = mapped_column(Integer)
    at: Mapped[datetime] = mapped_column(DateTime)
    level: Mapped[str] = mapped_column(String(10))
    message: Mapped[str] = mapped_column(Text)

    __table_args__ = (UniqueConstraint("run_id", "seq", name="uq_performance_log_line"),)


class PerformanceReport(Base):
    """The report file of a run, kept apart so that reading a run never loads it."""

    __tablename__ = "performance_reports"

    run_id: Mapped[str] = mapped_column(
        String(36), ForeignKey("performance_runs.id", ondelete="CASCADE"), primary_key=True
    )
    content_type: Mapped[str] = mapped_column(String(64))
    # zlib-compressed UTF-8 markup; html_size and byte_size are both the size of the file as a
    # person downloads it (before compression).
    html: Mapped[bytes] = mapped_column(LargeBinary)
    html_size: Mapped[int] = mapped_column(Integer)
    byte_size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64))
    received_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PerformanceEvent(Base):
    """One entry of a runner's timeline: reported by the runner or written by qym itself.

    ``run_id`` puts the event on that run's timeline; it is not a foreign key.
    A repeat (same runner, ``run_id``, ``at`` and ``code``) is ignored by the writer.
    """

    __tablename__ = "performance_events"

    id: Mapped[int] = mapped_column(BIG_ID, primary_key=True, autoincrement=True)
    runner_id: Mapped[str] = mapped_column(ForeignKey("performance_runners.id", ondelete="CASCADE"))
    run_id: Mapped[Optional[str]] = mapped_column(String(36), nullable=True)
    at: Mapped[datetime] = mapped_column(DateTime)
    level: Mapped[str] = mapped_column(String(10))
    code: Mapped[str] = mapped_column(String(60))
    message: Mapped[str] = mapped_column(Text)
    details: Mapped[dict[str, Any]] = mapped_column(JSON, default=dict)
    # ``runner`` or ``qym``.
    source: Mapped[str] = mapped_column(String(10), default="runner")

    __table_args__ = (
        Index("ix_performance_events_runner_at", "runner_id", "at"),
        Index("ix_performance_events_run", "run_id", "id"),
    )


# --------------------------------------------------------------------------- RCA runner (0109)

# An investigation still owes work while it has one of these statuses.
RCA_ACTIVE_STATUSES: tuple[str, ...] = ("queued", "preparing", "running", "reviewing")
RCA_FINAL_STATUSES: tuple[str, ...] = ("done", "failed", "canceled")
RCA_TASK_KINDS: tuple[str, ...] = ("prepare", "item", "review")
RCA_TASK_STATUSES: tuple[str, ...] = ("queued", "running", "done", "failed", "canceled")


class RcaSettings(Base):
    """A project's root cause analysis settings: one row per project, made on first save.

    ``runner_key_id`` is the ``rca_runner`` API key the project's runner uses; only
    that key may call the runner routes. Secrets for the model, Langfuse and Dataiku
    are not here: they live in the runner's own deployment.
    """

    __tablename__ = "rca_settings"

    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    enabled: Mapped[bool] = mapped_column(Boolean, default=False)
    max_sessions: Mapped[int] = mapped_column(Integer, default=5)
    session_minutes: Mapped[int] = mapped_column(Integer, default=45)
    max_items: Mapped[int] = mapped_column(Integer, default=100)
    threshold: Mapped[float] = mapped_column(Float, default=0.0)
    score_metric: Mapped[str] = mapped_column(String(200), default="accuracy")
    instructions: Mapped[str] = mapped_column(Text, default="")
    runner_key_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True
    )
    version: Mapped[int] = mapped_column(Integer, default=1)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )


class RcaRunner(Base):
    """The RCA runner process of a project, as it registered itself (one per project).

    ``instance_id`` is new at every process start; a new registration takes over
    and the tasks the old instance held go back to the queue.
    """

    __tablename__ = "rca_runners"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), unique=True
    )
    key: Mapped[str] = mapped_column(String(100))
    name: Mapped[str] = mapped_column(String(200))
    info: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    instance_id: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    registered_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    last_heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class RcaInvestigation(Base):
    """One root cause analysis of a run: a whole run, or a few chosen items.

    Its tasks do the work; this row keeps the counts, the status and the frozen
    settings the tasks run with.
    """

    __tablename__ = "rca_investigations"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    project_id: Mapped[str] = mapped_column(
        ForeignKey("projects.id", ondelete="CASCADE"), index=True
    )
    run_id: Mapped[str] = mapped_column(ForeignKey("runs.id", ondelete="CASCADE"), index=True)
    created_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    # run: every item at or under the threshold; items: the chosen items only.
    scope: Mapped[str] = mapped_column(String(10), default="run")
    requested_items: Mapped[list[Any]] = mapped_column(BIG_JSON, default=list)
    interactive: Mapped[bool] = mapped_column(Boolean, default=False)
    metric_name: Mapped[str] = mapped_column(String(200))
    threshold: Mapped[float] = mapped_column(Float, default=0.0)
    status: Mapped[str] = mapped_column(String(20), default="queued")
    status_message: Mapped[str] = mapped_column(Text, default="")
    settings: Mapped[dict[str, Any]] = mapped_column(BIG_JSON, default=dict)
    run_name: Mapped[str] = mapped_column(String(400), default="")
    items_total: Mapped[int] = mapped_column(Integer, default=0)
    items_done: Mapped[int] = mapped_column(Integer, default=0)
    items_failed: Mapped[int] = mapped_column(Integer, default=0)
    items_skipped: Mapped[int] = mapped_column(Integer, default=0)
    review_round: Mapped[int] = mapped_column(Integer, default=0)
    published_items: Mapped[int] = mapped_column(Integer, default=0)
    protected_items: Mapped[int] = mapped_column(Integer, default=0)
    started_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    canceled_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )

    __table_args__ = (Index("ix_rca_investigations_project_status", "project_id", "status"),)


class RcaTask(Base):
    """One unit of runner work: prepare the run, analyze one item, or review all findings.

    A runner holds a task with a lease (``lease_instance`` and ``heartbeat_at``);
    a task whose runner went silent goes back to the queue until ``attempt``
    reaches the limit.
    """

    __tablename__ = "rca_tasks"

    id: Mapped[str] = mapped_column(String(36), primary_key=True, default=lambda: str(uuid4()))
    investigation_id: Mapped[str] = mapped_column(
        ForeignKey("rca_investigations.id", ondelete="CASCADE"), index=True
    )
    project_id: Mapped[str] = mapped_column(String(36))
    kind: Mapped[str] = mapped_column(String(10))
    item_id: Mapped[Optional[str]] = mapped_column(String(200), nullable=True)
    status: Mapped[str] = mapped_column(String(10), default="queued")
    attempt: Mapped[int] = mapped_column(Integer, default=0)
    lease_instance: Mapped[Optional[str]] = mapped_column(String(64), nullable=True)
    claimed_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    heartbeat_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    finished_at: Mapped[Optional[datetime]] = mapped_column(DateTime, nullable=True)
    message: Mapped[str] = mapped_column(Text, default="")
    error: Mapped[str] = mapped_column(Text, default="")
    result: Mapped[Optional[dict[str, Any]]] = mapped_column(BIG_JSON, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)

    __table_args__ = (
        Index("ix_rca_tasks_project_status", "project_id", "status"),
        UniqueConstraint("investigation_id", "kind", "item_id", name="uq_rca_task_item"),
    )


class RcaArtifact(Base):
    """A file of an investigation: the prepared run report, the review's report files."""

    __tablename__ = "rca_artifacts"

    investigation_id: Mapped[str] = mapped_column(
        ForeignKey("rca_investigations.id", ondelete="CASCADE"), primary_key=True
    )
    name: Mapped[str] = mapped_column(String(100), primary_key=True)
    content_type: Mapped[str] = mapped_column(String(100))
    # zlib-compressed bytes.
    data: Mapped[bytes] = mapped_column(LargeBinary)
    size: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)


class PlatformControl(Base):
    """A switch an admin flips at run time, such as ``drain`` (finish running work, start none)."""

    __tablename__ = "platform_controls"

    key: Mapped[str] = mapped_column(String(64), primary_key=True)
    value: Mapped[Any] = mapped_column(BIG_JSON)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow)
    updated_by_user_id: Mapped[Optional[str]] = mapped_column(
        ForeignKey("users.id", ondelete="SET NULL"), nullable=True
    )
