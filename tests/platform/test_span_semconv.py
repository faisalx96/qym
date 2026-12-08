"""OpenInference keys derived for Langfuse, OpenLLMetry and OTel GenAI spans."""
import os

os.environ.setdefault("QYM_DATABASE_URL", "sqlite://")
os.environ.setdefault("QYM_ENVIRONMENT", "test")

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from qym_platform.db.base import Base
from qym_platform.db.maintenance_models import MaintenanceJob
from datetime import datetime

from qym_platform.db.models import (
    Project,
    Run,
    RunItem,
    RunStepLatencySummary,
    RunWorkflowStatus,
    Span,
    User,
    UserRole,
)
from qym_platform.services import maintenance
from qym_platform.services.span_semconv import (
    DERIVED_KEY,
    add_openinference_keys,
    kind_was_derived,
    span_output_value,
)

GENERATION = {
    "langfuse.observation.type": "generation",
    "langfuse.observation.model.name": "gpt-4.1",
    "langfuse.observation.usage_details": '{"input": 100, "output": 20}',
    "langfuse.observation.cost_details": '{"total": 0.0042}',
    "langfuse.observation.output": "ok",
}


def test_langfuse_generation_gets_kind_model_tokens_and_cost():
    out = add_openinference_keys(GENERATION, "llm.call")
    assert out["openinference.span.kind"] == "LLM"
    assert out["llm.model_name"] == "gpt-4.1"
    assert out["llm.token_count.prompt"] == 100
    assert out["llm.token_count.completion"] == 20
    assert out["llm.token_count.total"] == 120
    assert out["llm.cost.total"] == pytest.approx(0.0042)
    assert out[DERIVED_KEY] == sorted(set(out) - set(GENERATION) - {DERIVED_KEY})
    assert "openinference.span.kind" not in GENERATION  # the input is not changed


@pytest.mark.parametrize(
    ("attrs", "name", "kind"),
    [
        ({"langfuse.observation.type": "tool"}, "x", "TOOL"),
        ({"langfuse.observation.type": "agent"}, "x", "AGENT"),
        ({"langfuse.observation.type": "embedding"}, "x", "EMBEDDING"),
        ({"traceloop.span.kind": "workflow"}, "x", "CHAIN"),
        ({"gen_ai.operation.name": "chat", "gen_ai.usage.input_tokens": 5}, "x", "LLM"),
        ({"gen_ai.operation.name": "execute_tool", "gen_ai.tool.name": "search"}, "x", "TOOL"),
        ({"gen_ai.usage.total_tokens": 7}, "x", "LLM"),
        ({"langfuse.observation.type": "span"}, "Tool: search", "TOOL"),
        # a generic Langfuse span (``agent.request``) is a chain
        ({"langfuse.observation.type": "span"}, "agent.request", "CHAIN"),
        ({"langfuse.observation.type": "span", "gen_ai.usage.total_tokens": 3}, "x", "LLM"),
    ],
)
def test_kind_sources(attrs, name, kind):
    assert add_openinference_keys(attrs, name)["openinference.span.kind"] == kind


def test_gen_ai_tool_name_is_copied():
    out = add_openinference_keys({"gen_ai.tool.name": "search"})
    assert out["tool.name"] == "search"


@pytest.mark.parametrize(
    "attrs",
    [
        # a Langfuse event says nothing about the step
        {"langfuse.observation.type": "event"},
        # the SDK's forced model on a span that is not an LLM call
        {"llm.model_name": "gpt-4.1", "gen_ai.request.model": "gpt-4.1"},
        # an OpenInference span keeps what its instrumentation wrote
        {"openinference.span.kind": "CHAIN", "langfuse.observation.type": "generation"},
        {},
    ],
)
def test_spans_without_a_kind_source_are_returned_unchanged(attrs):
    assert add_openinference_keys(attrs, "agent.request") is attrs


def test_existing_keys_are_not_overwritten():
    out = add_openinference_keys({**GENERATION, "llm.model_name": "mine", "llm.token_count.total": 1})
    assert out["llm.model_name"] == "mine"
    assert out["llm.token_count.total"] == 1
    assert "llm.model_name" not in out[DERIVED_KEY]


def test_tool_span_gets_no_model_or_tokens():
    out = add_openinference_keys({"langfuse.observation.type": "tool", "gen_ai.request.model": "gpt-4.1"})
    assert "llm.model_name" not in out


def test_bad_usage_json_is_ignored():
    out = add_openinference_keys(
        {"langfuse.observation.type": "generation", "langfuse.observation.usage_details": "{not json"}
    )
    assert out["openinference.span.kind"] == "LLM"
    assert "llm.token_count.total" not in out


def test_analyzer_reads_langfuse_io_and_keeps_derived_chains():
    from qym_platform.services.llm_analyzer import _organize_trace_content

    def span(span_id, parent, name, attrs, start):
        return {"span_id": span_id, "parent_span_id": parent, "name": name, "kind": "INTERNAL",
                "start_time_ns": start, "attributes": attrs, "events": [], "links": []}

    organized = _organize_trace_content(
        [
            span("item", None, "item-0", {"openinference.span.kind": "CHAIN", "input.value": "ITEM-INPUT"}, 1),
            span("merge", "item", "rag.merge", add_openinference_keys(
                {"langfuse.observation.type": "span", "langfuse.observation.output": "MERGED-ROWS"}, "rag.merge"), 2),
            span("gen", "item", "llm.call", add_openinference_keys(
                {**GENERATION, "langfuse.observation.input": "ASK-THE-MODEL"}, "llm.call"), 3),
        ]
    )
    assert "ITEM-INPUT" not in organized  # qym's own chain repeats its children
    assert "MERGED-ROWS" in organized  # a generic Langfuse span is a chain with its own I/O
    assert "ASK-THE-MODEL" in organized  # Langfuse I/O is read


def test_kind_was_derived():
    assert kind_was_derived(add_openinference_keys({"langfuse.observation.type": "chain"}))
    assert not kind_was_derived({"openinference.span.kind": "CHAIN"})
    assert not kind_was_derived(None) and not kind_was_derived("x")


def test_span_output_value_falls_back_to_langfuse():
    assert span_output_value({"langfuse.observation.output": "x"}) == "x"
    assert span_output_value({"output.value": "a", "langfuse.observation.output": "x"}) == "a"


@pytest.fixture
def engine():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        db.add(User(id="admin", email="a@example.test", display_name="A", role=UserRole.ADMIN))
        db.flush()
        db.add(Project(id="p", name="P", slug="p", created_by_user_id="admin"))
        db.flush()
        db.add(
            Run(
                id="run-1",
                project_id="p",
                created_by_user_id="admin",
                owner_user_id="admin",
                task="t",
                dataset="d",
                status=RunWorkflowStatus.COMPLETED,
                metrics=[],
                run_metadata={},
                run_config={},
            )
        )
        db.add(RunItem(run_id="run-1", item_id="i1", index=0, input={}, output={}, item_metadata={}, trace_id="tr"))
        for span_id, parent, name, attrs, ms in [
            ("item", None, "item-0", {"openinference.span.kind": "CHAIN"}, 10.0),
            ("root", "item", "agent.request", {"langfuse.observation.type": "span"}, 9.0),
            ("router", "root", "router", {"langfuse.observation.type": "chain"}, 1.0),
            ("gen", "root", "llm.call", GENERATION, 1.0),
            ("tool", "root", "search", {"langfuse.observation.type": "tool"}, 1.0),
        ]:
            db.add(
                Span(
                    run_id="run-1",
                    trace_id="tr",
                    span_id=span_id,
                    parent_span_id=parent,
                    name=name,
                    kind="INTERNAL",
                    duration_ms=ms,
                    status="OK",
                    attributes=attrs,
                    events=[],
                )
            )
        db.add(
            RunStepLatencySummary(
                run_id="run-1", pass_number=0, rollup="site", fingerprint="x", payload={}, computed_at=datetime.utcnow()
            )
        )
        db.commit()
    yield engine
    engine.dispose()


def test_maintenance_job_derives_keys_for_stored_spans_and_rebuilds_stats(engine):
    factory = sessionmaker(bind=engine, autoflush=False)
    with factory() as db:
        job = maintenance.enqueue(db, "derive_span_openinference_keys", {"window": 2})
        db.commit()
        job_id = job.id
    worker = maintenance.MaintenanceWorker(factory, engine)
    while (status := worker.tick()) not in ("succeeded", "failed", None):
        pass
    assert status == "succeeded"
    with factory() as db:
        progress = db.get(MaintenanceJob, job_id).progress
        assert progress["spans_changed"] == 4 and progress["runs_rebuilt"] == 1
        spans = {s.span_id: s for s in db.query(Span)}
        assert spans["root"].oi_kind == "CHAIN"
        assert spans["gen"].oi_kind == "LLM"
        assert spans["gen"].model_name == "gpt-4.1"
        assert spans["gen"].token_total == 120
        assert spans["tool"].oi_kind == "TOOL"
        stats = db.get(Run, "run-1").run_metadata["trace_stats"]
        assert stats["avg_llm_calls"] == 1
        assert stats["avg_tool_calls"] == 1
        assert stats["avg_tokens"] == 120
        # the derived chain is a step inside the item span, not the trace
        assert stats["avg_top_level_chain_ms"] == 10.0
        # the stored step timings are built again from the changed spans
        assert db.query(RunStepLatencySummary).count() == 0
