"""Shared, validated contract between the web app and a multi-project RCA worker."""

from __future__ import annotations

import json
import re
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator
from qym_platform.db.models import PlatformSetting, ProjectLlmConnection

DEFAULT_CATEGORIES = """Application > Missing context
Application > Incorrect tool selection
Model behavior > Reasoning / rule-following
Data > Incomplete or stale data
Evaluation > Incorrect reference
Evaluation > Judge error
Platform > Infrastructure"""


def vocabulary(text):
    result = {"Unclassified": {"Indeterminate"}}
    for line in text.splitlines():
        if not line.strip():
            continue
        pair = [part.strip() for part in line.split(">")]
        if len(pair) != 2 or any(not part or len(part) > 120 for part in pair):
            raise ValueError(
                "Use one Category > Subcategory per line, up to 120 characters per name"
            )
        if pair[0].casefold() == "unclassified":
            raise ValueError("Unclassified is reserved for unresolved passes")
        group = result.setdefault(pair[0], set())
        if pair[1] in group:
            raise ValueError("Remove the duplicate category and subcategory")
        group.add(pair[1])
    if len(result) == 1:
        raise ValueError("Add at least one category")
    return result


def endpoint(url):
    try:
        parts = urlsplit(url)
        if (
            parts.scheme == "https"
            and parts.hostname
            and parts.username is None
            and not parts.query
            and not parts.fragment
            and (parts.port is None or parts.port)
            and not re.search(r"[\s\\\x00-\x1f]", url)
        ):
            return url.rstrip("/")
    except ValueError:
        pass
    raise ValueError(
        "Use an HTTPS endpoint without embedded credentials, queries or fragments"
    )


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)


class Agent(Strict):
    connection: str = Field("", max_length=36)
    prompt: str = Field("", max_length=40000)
    reasoning: Literal["", "low", "medium", "high"] = ""


class Connector(Strict):
    url: str = Field("", max_length=512)
    enabled: bool = False

    @model_validator(mode="after")
    def validate_url(self):
        if self.url or self.enabled:
            self.url = endpoint(self.url)
        return self


class Trace(Connector):
    field: str = Field("", max_length=128, pattern=r"^[A-Za-z0-9_.-]*$")


class Langfuse(Trace):
    project: str = Field("", max_length=160, pattern=r"^[A-Za-z0-9_-]*$")
    link: str = Field("", max_length=512)


class Datadog(Trace):
    service: str = Field("", max_length=100, pattern=r"^[\w./-]*$")
    hours: int = Field(24, ge=1, le=720)


class Dataiku(Connector):
    database: str = Field("dataiku", max_length=128, pattern=r"^[\w-]+$")
    views: str = Field("", max_length=4000)


class Server(Connector):
    name: str = Field(pattern=r"^[a-z][a-z0-9_]{0,15}$")
    tools: list[str] = Field(default_factory=list, max_length=24)
    audience: Literal["both", "investigator", "reviewer"] = "both"


class RunDetails(Strict):
    """Lets an agent read the run it investigates through the worker."""

    enabled: bool = False
    audience: Literal["both", "investigator", "reviewer"] = "both"
    # "project" also opens the project's other runs the requester may view.
    scope: Literal["run", "project"] = "run"
    # Run config, versioning and item metadata reach a model only under these
    # top-level keys. Empty withholds all three.
    keys: list[str] = Field(default_factory=list, max_length=40)


class CommitResults(Strict):
    """Lets the investigator write verified findings to ``rca_results``."""

    enabled: bool = False
    max_records: int = Field(20, ge=1, le=100)


class QymTools(Strict):
    run_details: RunDetails = Field(default_factory=RunDetails)
    commit_results: CommitResults = Field(default_factory=CommitResults)


class Config(Strict):
    enabled: bool = False
    investigator: Agent = Field(
        default_factory=lambda: Agent(
            prompt="Find the earliest supported cause. Compare successful and failed passes and test alternative explanations."
        )
    )
    reviewer: Agent = Field(
        default_factory=lambda: Agent(
            prompt="Verify each attribution against the original observations. Request rework for unsupported claims or incorrect pass coverage."
        )
    )
    method: str = Field("", max_length=60000)
    examples: str = Field("", max_length=160000)
    taxonomy: str = Field(DEFAULT_CATEGORIES, max_length=24000)
    parallel: int = Field(2, ge=1, le=10)
    max_items: int = Field(60, ge=1, le=500)
    timeout: int = Field(300, ge=30, le=900)
    context: int = Field(65536, ge=8192, le=1048576)
    output: int = Field(4096, ge=512, le=32768)
    review_group: int = Field(3, ge=1, le=5)
    retention: int = Field(14, ge=1, le=90)
    turns: int = Field(22, ge=3, le=60)
    # Further attempts for an item whose session failed or returned without
    # committing results.
    retries: int = Field(1, ge=0, le=5)
    legacy_binary: bool = False
    native: bool = True
    require_product: bool = False
    require_probe: bool = False
    sql_method: bool = False
    code: bool = False
    retrieval_stage: str = Field("retrieve-definition", min_length=1, max_length=120)
    generation_stage: str = Field("generate-response", min_length=1, max_length=120)
    rules_field: str = Field("definitions", min_length=1, max_length=120)
    langfuse: Langfuse = Field(default_factory=Langfuse)
    datadog: Datadog = Field(default_factory=lambda: Datadog(field="datadog_trace_id"))
    dataiku: Dataiku = Field(default_factory=Dataiku)
    mcp: list[Server] = Field(default_factory=list, max_length=8)
    # Built-in tools, off until a manager enables them.
    qym: QymTools = Field(default_factory=QymTools)

    @model_validator(mode="after")
    def consistent(self):
        vocabulary(self.taxonomy)
        if self.langfuse.link:
            self.langfuse.link = endpoint(self.langfuse.link)
        if self.langfuse.enabled and not self.langfuse.project:
            raise ValueError("Enter the Langfuse project ID")
        if self.datadog.enabled and not self.datadog.field:
            raise ValueError("Enter the Datadog trace ID field")
        if self.dataiku.enabled or self.dataiku.views:
            views = [v.strip() for v in self.dataiku.views.split(",")]
            if not all(
                re.fullmatch(r"[A-Za-z_]\w*(\.[A-Za-z_]\w*)*", v) for v in views
            ):
                raise ValueError(
                    "Enter approved views as comma-separated schema.table names"
                )
            self.dataiku.views = ",".join(views)
        if self.require_probe and not self.dataiku.enabled:
            raise ValueError("Enable Dataiku before requiring SQL probes")
        product = self.langfuse.enabled or self.datadog.enabled
        if (self.require_product or not self.native) and not product:
            raise ValueError("Enable a product trace source")
        if self.output >= self.context:
            raise ValueError("Output tokens must be below context tokens")
        if self.enabled and not self.investigator.connection:
            raise ValueError("Choose an investigator model")
        keys = self.qym.run_details.keys
        if len(set(keys)) != len(keys) or not all(
            re.fullmatch(r"[^\s,]{1,120}", key) for key in keys
        ):
            raise ValueError(
                "Enter unique run detail keys without spaces or commas, up to 120 characters each"
            )
        if len({s.name for s in self.mcp}) != len(self.mcp):
            raise ValueError("MCP server names must be unique")
        for s in self.mcp:
            if len(set(s.tools)) != len(s.tools) or not all(
                re.fullmatch(r"[A-Za-z0-9_.-]{1,40}", name) for name in s.tools
            ):
                raise ValueError(
                    "Choose unique MCP tool names with at most 40 letters, digits, dots, dashes or underscores"
                )
        return self

    def bindings(self):
        return {
            "lf_public": self.langfuse.url,
            "lf_secret": self.langfuse.url,
            "dd_api": self.datadog.url,
            "dd_app": self.datadog.url,
            "dss": self.dataiku.url,
            **{"mcp_" + s.name: s.url for s in self.mcp},
        }


TOOLS = ("run_details", "commit_results")
TOOLS_KEY = "rca_tools"


def allowed_tools(db):
    """The built-in tools a platform admin lets projects enable. None by default."""
    row = db.get(PlatformSetting, TOOLS_KEY)
    try:
        data = json.loads(row.value) if row else {}
    except ValueError:
        data = {}
    return {name: data.get(name) is True for name in TOOLS}


def connections(db, project_id, config):
    """A missing connection must never silently fall back to a different model."""
    result = {}
    for role in ("investigator", "reviewer"):
        ident = getattr(config, role).connection or config.investigator.connection
        if not ident:
            continue
        conn = db.get(ProjectLlmConnection, ident)
        if not conn or conn.project_id != project_id or not conn.llm_model:
            raise ValueError("Select an existing project model for the " + role)
        endpoint(conn.llm_base_url)
        result[role] = conn
    return result
