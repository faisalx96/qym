"""Shared, validated contract between the web app and a multi-project RCA worker."""

from __future__ import annotations

import re
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, model_validator
from qym_platform.db.models import ProjectLlmConnection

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
