"""Validated, append-only project settings for Viz agent."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Any, Literal, Optional

from pydantic import AnyHttpUrl, BaseModel, ConfigDict, Field, field_validator, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from qym_platform.datetime_utils import to_api_timestamp
from qym_platform.db.models import ProjectLlmConnection, VizAgentSettings
from qym_platform.llm_endpoint_security import experiment_base_url_needs_https
from qym_platform.settings import PlatformSettings
from qym_platform.services.performance_redaction import drop_credential_keys
from qym_platform.services.performance_runs import PerformanceError
from qym_platform.services.performance_targets import user_names
from qym_platform.services.performance_views import Access

Points = Annotated[int, Field(ge=0, le=100)]
Name = Annotated[str, Field(min_length=1, max_length=200)]
TypeKey = Annotated[str, Field(min_length=1, max_length=60)]
ToolKey = Annotated[str, Field(pattern=r"^[a-z0-9_-]{1,40}$")]
Count = Literal[1, 3, 5]
ChartTheme = Literal["account", "default", "gold", "executive"]


def http_url(value: str) -> str:
    """Validate a link without rewriting its path or query."""
    scheme, _, address = value.partition("://")
    if scheme.lower() not in ("http", "https") or not address or address.startswith("/") or any(
        c.isspace() or c == "\\" or ord(c) < 32 for c in value
    ):
        raise ValueError("Use an http or https address.")
    AnyHttpUrl(value)
    return value


class Values(BaseModel):
    model_config = ConfigDict(
        extra="forbid", str_strip_whitespace=True, allow_inf_nan=False,
    )


class Judge(Values):
    connection_id: Optional[str] = Field(default=None, min_length=1, max_length=36)
    models: list[Name] = Field(default_factory=list, max_length=5)
    readings: Count = 3
    parallel: int = Field(default=3, ge=1, le=64)
    timeout_s: int = Field(default=120, ge=1, le=3600)
    max_tokens: int = Field(default=16384, ge=1, le=262144)
    retries: int = Field(default=2, ge=0, le=10)
    sample_rows: int = Field(default=30, ge=1, le=1000)
    uncertain_spread: Points = 1


class Instructions(Values):
    text: Optional[str] = Field(default=None, min_length=1, max_length=100000)


class Weights(Values):
    @model_validator(mode="after")
    def total(self) -> Weights:
        if sum(self.model_dump().values()) != 100:
            raise ValueError("Weights must add up to 100.")
        return self


class JudgeWeights(Weights):
    answers: Points = 30
    type: Points = 20
    numbers: Points = 20
    clear: Points = 20
    title: Points = 10


class CodeWeights(Weights):
    type: Points = 35
    numbers: Points = 30
    drawing: Points = 20
    text: Points = 15


class Scoring(Values):
    weights: JudgeWeights = Field(default_factory=JudgeWeights)
    code_weights: CodeWeights = Field(default_factory=CodeWeights)
    good_min: Points = 50
    better_by: Points = 9
    serious_drawing_below: Points = 50
    clear_cap: Points = 50


class Drawing(Values):
    width: int = Field(default=736, ge=100, le=4096)
    mode: Literal["dark", "light"] = "dark"
    scale: float = Field(default=2, ge=0.5, le=4)
    tiny_text_px: int = Field(default=11, ge=1, le=100)
    map_min_area_px2: int = Field(default=36, ge=0, le=1000000)
    map_name_limit: int = Field(default=7, ge=0, le=1000)
    shortened_weight: Points = 50
    shortened_cap: Points = 50
    theme: ChartTheme = "account"


class Links(Values):
    langfuse_url: Optional[str] = Field(default=None, max_length=500)

    @field_validator("langfuse_url")
    @classmethod
    def address(cls, value: Optional[str]) -> Optional[str]:
        return http_url(value).rstrip("/") if value else None


class TypeName(Values):
    tool: ToolKey
    raw: Annotated[str, Field(min_length=1, max_length=100)]
    key: TypeKey


class ListScores(Values):
    best: Points = 100
    acceptable: Points = 70
    unlisted: Points = 40
    never: Points = 0


class ChartTypes(Values):
    same: list[tuple[TypeKey, TypeKey]] = Field(
        default=[("bar", "horizontal_bar")], max_length=500
    )
    names: list[TypeName] = Field(default_factory=list, max_length=1000)
    use_lists: bool = True
    list_scores: ListScores = Field(default_factory=ListScores)


class Answers(Values):
    contract: Optional[dict[str, Any]] = None


class Asking(Values):
    asks: Count = 3
    parallel: int = Field(default=1, ge=1, le=64)
    timeout_s: int = Field(default=300, ge=1, le=3600)
    pause_s: float = Field(default=0, ge=0, le=3600)


class SettingsValues(Values):
    judge: Judge = Field(default_factory=Judge)
    instructions: Instructions = Field(default_factory=Instructions)
    scoring: Scoring = Field(default_factory=Scoring)
    drawing: Drawing = Field(default_factory=Drawing)
    chart_types: ChartTypes = Field(default_factory=ChartTypes)
    answers: Answers = Field(default_factory=Answers)
    asking: Asking = Field(default_factory=Asking)
    links: Links = Field(default_factory=Links)


class SaveSettings(Values):
    values: SettingsValues
    note: Optional[str] = Field(default=None, max_length=2000)
    based_on: int = Field(ge=0, le=2147483646)


def defaults() -> dict[str, Any]:
    return SettingsValues().model_dump(mode="json")


def pinned_values(values: dict[str, Any]) -> dict[str, Any]:
    """Fill missing fields without changing any setting pinned by a run."""
    return {
        **values,
        "drawing": {"theme": Drawing().theme, **values.get("drawing", {})},
        "links": {"langfuse_url": None, **values.get("links", {})},
    }


def stored_values(values: dict[str, Any]) -> dict[str, Any]:
    """Read a project settings version for editing or starting a new run."""
    result = pinned_values(values)
    # 702 was the default before the worker matched the site's 736 px chat column.
    if result["drawing"].get("width") == 702:
        result["drawing"]["width"] = Drawing().width
    return result


def current(db: Session, project_id: str) -> Optional[VizAgentSettings]:
    return db.scalar(
        select(VizAgentSettings)
        .where(VizAgentSettings.project_id == project_id)
        .order_by(VizAgentSettings.version.desc()).limit(1)
    )


def _worker_eligible(row: ProjectLlmConnection, config: PlatformSettings) -> bool:
    return bool(
        row.available_for_experiments and row.llm_base_url and row.llm_base_url.strip()
        and not experiment_base_url_needs_https(
            row.llm_base_url, allow_private=config.allow_private_llm_base_urls
        )
    )


def connection(db: Session, project_id: str, values: dict) -> Optional[ProjectLlmConnection]:
    connection_id = values["judge"]["connection_id"]
    if not connection_id:
        return None
    row = db.scalar(select(ProjectLlmConnection).where(
        ProjectLlmConnection.project_id == project_id,
        ProjectLlmConnection.id == connection_id,
    ))
    return row if row and _worker_eligible(row, PlatformSettings()) else None


def judge_ready(db: Session, project_id: str, values: dict) -> bool:
    row = connection(db, project_id, values)
    return bool(values["judge"]["models"] and row and row.llm_base_url and row.llm_api_key_encrypted)


def save(
    db: Session, project_id: str, body: SaveSettings, user_id: str, now: datetime
) -> VizAgentSettings:
    """The version constraint also guards against two simultaneous first saves."""
    from qym_platform.services import viz_agent_workers as workers

    workers.lock_project(db, project_id)
    latest = current(db, project_id)
    conflict = PerformanceError(
        "settings_changed", 409, "Settings have changed. Reload and try again."
    )
    if body.based_on != (latest.version if latest else 0):
        raise conflict
    values = body.values.model_dump(mode="json")
    gateway = connection(db, project_id, values)
    if body.values.judge.connection_id and not gateway:
        raise PerformanceError("connection_not_found", 422, "Choose a project connection.")
    contract = body.values.answers.contract
    if contract and drop_credential_keys(contract) != contract:
        raise PerformanceError("contains_token", 422, "Remove credentials from the answer contract.")
    workers.check_public_data(
        db, project_id, [values, body.note],
        gateway_key_encrypted=gateway.llm_api_key_encrypted if gateway else None,
    )
    row = VizAgentSettings(
        project_id=project_id, version=body.based_on + 1,
        values=values, note=body.note or None,
        created_by_user_id=user_id, created_at=now,
    )
    db.add(row)
    try:
        db.flush()
    except IntegrityError:
        db.rollback()
        raise conflict from None
    return row


def version_payload(
    row: VizAgentSettings, previous: dict, names: dict, *, include_values: bool
) -> dict:
    values = stored_values(row.values)
    previous = stored_values(previous)
    result = {
        "version": row.version, "note": row.note,
        "created_at": to_api_timestamp(row.created_at),
        "created_by": names.get(row.created_by_user_id),
        "changed_sections": [
            key for key in SettingsValues.model_fields if values.get(key) != previous.get(key)
        ],
    }
    if include_values:
        result["values"] = values
    return result


def version(db: Session, project_id: str, number: int) -> dict:
    rows = db.scalars(
        select(VizAgentSettings).where(
            VizAgentSettings.project_id == project_id,
            VizAgentSettings.version.in_([number, number - 1]),
        ).order_by(VizAgentSettings.version.desc())
    ).all()
    if not rows or rows[0].version != number:
        raise PerformanceError("version_not_found", 404, "Settings version not found")
    return version_payload(
        rows[0], rows[1].values if len(rows) > 1 else defaults(),
        user_names(db, [rows[0].created_by_user_id]), include_values=True,
    )


def page(db: Session, project_id: str, access: Access, now: datetime) -> dict:
    from qym_platform.services import viz_agent_workers as workers

    rows = db.scalars(
        select(VizAgentSettings).where(VizAgentSettings.project_id == project_id)
        .order_by(VizAgentSettings.version.desc())
    ).all()
    names = user_names(db, (row.created_by_user_id for row in rows))
    history = [
        version_payload(
            row, rows[i + 1].values if i + 1 < len(rows) else defaults(),
            names, include_values=False,
        )
        for i, row in enumerate(rows)
    ]
    latest = {**history[0], "values": stored_values(rows[0].values)} if rows else {
        "version": 0, "created_at": "", "created_by": None, "note": None,
        "changed_sections": [], "values": defaults(),
    }
    config = PlatformSettings()
    connections = db.scalars(
        select(ProjectLlmConnection).where(ProjectLlmConnection.project_id == project_id)
        .order_by(ProjectLlmConnection.name, ProjectLlmConnection.id)
    )
    worker = workers.find(db, project_id)
    active = workers.active_run(db, project_id)
    return {
        "current": latest, "versions": history,
        "running_version": active.settings_version if active else None,
        "worker": workers.card(db, project_id, access, now),
        "defaults": worker.defaults if worker and worker.registered_at else None,
        "connections": [
            {"id": c.id, "name": c.name, "base_url": c.llm_base_url,
             "has_key": bool(c.llm_api_key_encrypted)}
            for c in connections if _worker_eligible(c, config)
        ],
        "can": {"save": access.can_manage},
    }
