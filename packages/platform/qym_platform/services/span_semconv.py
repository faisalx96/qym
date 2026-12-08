"""OpenInference keys for spans written with other conventions.

The platform's readers (trace statistics, step latency, the analyzers and the
promoted span columns) read OpenInference attributes. Spans that qym's OTel
hook captures from a Langfuse, OpenLLMetry or OTel GenAI instrumentation carry
the same facts under other keys. ``add_openinference_keys`` copies those facts
to the OpenInference keys so every reader sees them.

It only adds keys that are missing; it never changes a key the span already
has. The large I/O values are not copied (the readers that need them look at
both keys). The keys it added are listed in ``qym.derived_attributes``, so the
Raw view shows where they came from.
"""
from __future__ import annotations

import json
import re
from typing import Any, Dict, Optional

DERIVED_KEY = "qym.derived_attributes"

# Langfuse v3 ``langfuse.observation.type``. ``event`` says nothing; the generic
# ``span`` falls back to CHAIN in ``_kind``, after every more specific rule.
_LANGFUSE_GENERIC_SPAN = "span"
_LANGFUSE_KINDS = {
    "generation": "LLM",
    "embedding": "EMBEDDING",
    "agent": "AGENT",
    "tool": "TOOL",
    "chain": "CHAIN",
    "retriever": "RETRIEVER",
    "evaluator": "EVALUATOR",
    "guardrail": "GUARDRAIL",
}
# OpenLLMetry ``traceloop.span.kind``.
_TRACELOOP_KINDS = {"workflow": "CHAIN", "task": "CHAIN", "agent": "AGENT", "tool": "TOOL"}
# OTel GenAI ``gen_ai.operation.name``.
_GEN_AI_OPERATIONS = {
    "chat": "LLM",
    "text_completion": "LLM",
    "generate_content": "LLM",
    "embeddings": "EMBEDDING",
    "execute_tool": "TOOL",
    "invoke_agent": "AGENT",
    "create_agent": "AGENT",
}
_MODEL_KINDS = {"LLM", "EMBEDDING"}
_TOOL_NAME = re.compile(r"^tool\s*[:.]", re.IGNORECASE)


def _mapping(value: Any) -> Dict[str, Any]:
    """A Langfuse ``*_details`` value: a JSON object, as a string or a dict."""
    if isinstance(value, dict):
        return value
    if isinstance(value, str) and value.startswith("{"):
        try:
            parsed = json.loads(value)
        except ValueError:
            return {}
        return parsed if isinstance(parsed, dict) else {}
    return {}


def _number(*values: Any) -> Optional[float]:
    for value in values:
        if value is None or isinstance(value, bool) or value == "":
            continue
        try:
            return float(value)
        except (TypeError, ValueError):
            continue
    return None


def _kind(attrs: Dict[str, Any], name: str, has_tokens: bool) -> Optional[str]:
    for key, table in (
        ("langfuse.observation.type", _LANGFUSE_KINDS),
        ("traceloop.span.kind", _TRACELOOP_KINDS),
        ("gen_ai.operation.name", _GEN_AI_OPERATIONS),
    ):
        kind = table.get(str(attrs.get(key) or "").strip().lower())
        if kind:
            return kind
    if attrs.get("gen_ai.tool.name"):
        return "TOOL"
    if has_tokens:
        return "LLM"
    if _TOOL_NAME.match(name or ""):
        return "TOOL"
    if str(attrs.get("langfuse.observation.type") or "").strip().lower() == _LANGFUSE_GENERIC_SPAN:
        return "CHAIN"
    return None


def _tokens(attrs: Dict[str, Any]) -> Dict[str, Optional[float]]:
    usage = _mapping(attrs.get("langfuse.observation.usage_details"))
    prompt = _number(
        usage.get("input"),
        usage.get("prompt_tokens"),
        usage.get("input_tokens"),
        attrs.get("gen_ai.usage.input_tokens"),
        attrs.get("gen_ai.usage.prompt_tokens"),
    )
    completion = _number(
        usage.get("output"),
        usage.get("completion_tokens"),
        usage.get("output_tokens"),
        attrs.get("gen_ai.usage.output_tokens"),
        attrs.get("gen_ai.usage.completion_tokens"),
    )
    total = _number(usage.get("total"), usage.get("total_tokens"), attrs.get("gen_ai.usage.total_tokens"))
    if total is None and (prompt is not None or completion is not None):
        total = (prompt or 0) + (completion or 0)
    return {"prompt": prompt, "completion": completion, "total": total}


def add_openinference_keys(attributes: Dict[str, Any], name: str = "") -> Dict[str, Any]:
    """``attributes`` with the missing OpenInference keys added (a new dict).

    A span that already declares an OpenInference kind is returned as is: its
    instrumentation chose the keys, and qym's own spans are in that group.
    """
    attrs = attributes or {}
    if attrs.get("openinference.span.kind") or attrs.get("ai.openinference.span.kind"):
        return attributes
    tokens = _tokens(attrs)
    kind = _kind(attrs, name, tokens["total"] is not None)
    if kind is None:
        return attributes

    added: Dict[str, Any] = {"openinference.span.kind": kind}
    if kind in _MODEL_KINDS:
        model = (
            attrs.get("llm.model_name")
            or attrs.get("langfuse.observation.model.name")
            or attrs.get("gen_ai.response.model")
            or attrs.get("gen_ai.request.model")
        )
        if model and not attrs.get("llm.model_name"):
            added["llm.model_name"] = str(model)
        for part in ("prompt", "completion", "total"):
            key = f"llm.token_count.{part}"
            if tokens[part] is not None and attrs.get(key) is None:
                added[key] = int(tokens[part])
        cost = _number(_mapping(attrs.get("langfuse.observation.cost_details")).get("total"))
        if cost is not None and attrs.get("llm.cost.total") is None:
            added["llm.cost.total"] = cost
    if kind == "TOOL" and attrs.get("gen_ai.tool.name") and not attrs.get("tool.name"):
        added["tool.name"] = str(attrs["gen_ai.tool.name"])

    return {**attrs, **added, DERIVED_KEY: sorted(added)}


def kind_was_derived(attributes: Dict[str, Any]) -> bool:
    """Whether ``openinference.span.kind`` was added here, not by the span's instrumentation."""
    derived = attributes.get(DERIVED_KEY) if isinstance(attributes, dict) else None
    return isinstance(derived, list) and "openinference.span.kind" in derived


def span_io_value(attributes: Dict[str, Any], part: str) -> Any:
    """The span's ``input`` or ``output`` under the OpenInference key, or Langfuse's."""
    attrs = attributes if isinstance(attributes, dict) else {}
    value = attrs.get(f"{part}.value")
    return value if value is not None else attrs.get(f"langfuse.observation.{part}")


def span_output_value(attributes: Dict[str, Any]) -> Any:
    """The span's output under the OpenInference key, or Langfuse's."""
    return span_io_value(attributes, "output")
