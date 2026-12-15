"""Project settings round trips, evidence gates and isolated OpenCode tool scopes."""

import io
import json
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier

import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException
from openpyxl import load_workbook
from pydantic import ValidationError
from sqlalchemy import select

pytest.importorskip("sqlglot")
from qym_platform.db.models import ProjectLlmConnection
from qym_platform.investigations import api
from qym_platform.investigations import settings_api as settings
from qym_platform.investigations.configuration import Config, vocabulary
from qym_platform.investigations.store import AgentSettings, jobs

from tools.rca_worker import broker, checks, connectors, workflow
from tools.rca_worker.scope import Scope, bound, resolve, setting


def profile(**kwargs):
    return Scope(
        Config(**kwargs),
        {"investigator": ("a", "https://a.test"), "reviewer": ("b", "https://b.test")},
        {"investigator": "one", "reviewer": "two"},
    )


def test_private_project_settings_and_queue(db_session, repeat, monkeypatch):
    db = db_session
    run, item, p, _ = repeat
    pid = run.project_id
    monkeypatch.delenv("QYM_RCA_PROJECT", raising=False)
    monkeypatch.setenv("QYM_LLM_CONFIG_ENCRYPTION_KEY", Fernet.generate_key().decode())
    assert api.feed(run.id, db, p) == {"enabled": False}
    db.add(
        ProjectLlmConnection(
            id="local",
            project_id=pid,
            name="local",
            llm_model="model",
            llm_base_url="https://local.test/v1",
        )
    )
    db.commit()
    config = Config(
        enabled=True,
        investigator={"connection": "local"},
        legacy_binary=True,
        datadog={"url": "https://apm.test", "field": "trace", "enabled": True},
        parallel=6,
    )
    update = settings.Update(
        config=config, credentials={"dd_api": "redact-me", "dd_app": "app-key"}
    )
    first = settings.save_settings(pid, update, db, p)
    assert first["version"] == 1 and set(first["stored"]) == {"dd_api", "dd_app"}
    assert "redact-me" not in json.dumps(first)
    row = db.get(AgentSettings, pid)
    assert "redact-me" not in json.dumps(row.credentials)
    ctx = resolve(db, row)
    assert (
        ctx.tokens["dd_api"] == "redact-me"
        and ctx.models["reviewer"] == ctx.models["investigator"]
    )
    with pytest.raises(HTTPException) as err:
        settings.save_settings(pid, update, db, p)
    assert err.value.status_code == 409
    db.rollback()
    settings.test_agent(pid, settings.TestAgent(version=1, datadog_id="123"), db, p)
    assert "datadog_id" not in settings.get_settings(pid, db, p)["check"]
    assert api.current(run.id, item.item_id, db, p)["parallel"] == 6
    api.start(api.Start(run_id=run.id, metric="accuracy", parallel=6), db, p)
    job = db.execute(select(jobs)).mappings().one()
    assert job["params"]["settings_version"] == 1 and "redact-me" not in str(job)
    config.datadog.url = "https://new.test"
    with pytest.raises(HTTPException) as err:
        settings.save_settings(pid, settings.Update(version=1, config=config), db, p)
    assert err.value.status_code == 422
    db.rollback()
    config.datadog.url = "https://apm.test"
    config.enabled = False
    settings.save_settings(pid, settings.Update(version=1, config=config), db, p)
    assert api.feed(run.id, db, p) == {"enabled": False}


@pytest.mark.parametrize(
    "fields",
    [
        {"enabled": True},
        {"parallel": 11},
        {"require_probe": True},
        {"require_product": True},
        {"langfuse": {"url": "https://name:key@internal"}},
        {"mcp": [{"name": "files", "url": "file:///tmp"}]},
        {"mcp": [{"name": "bad", "url": "http://host"}]},
        {"mcp": [{"name": "ok", "tools": ["a", "a"]}]},
        {"taxonomy": "Missing subcategory"},
        {"taxonomy": "A > B\nA > B"},
        {"dataiku": {"views": "orders; drop table orders"}},
    ],
)
def test_invalid_config(fields):
    with pytest.raises(ValidationError):
        Config(**fields)


def test_simultaneous_models_do_not_share_keys_or_settings(monkeypatch):
    barrier = Barrier(2)
    monkeypatch.setenv("RCA_MODEL_KEY", "do not inherit")

    def request(url, method, **kw):
        return (
            url,
            kw["json"]["model"],
            kw["headers"]["Authorization"],
            kw["json"]["reasoning_effort"],
        )

    monkeypatch.setattr(broker, "request", request)

    def call(role):
        with bound(
            profile(investigator={"reasoning": "low"}, reviewer={"reasoning": "high"}),
            role,
        ):
            barrier.wait(timeout=2)
            return broker.model({})

    with ThreadPoolExecutor(2) as pool:
        a, b = pool.map(call, ["investigator", "reviewer"])
    assert a == ("https://a.test/chat/completions", "a", "Bearer one", "low")
    assert b == ("https://b.test/chat/completions", "b", "Bearer two", "high")
    assert setting("RCA_MODEL_KEY") == "do not inherit"


def test_datadog_mapped_ids_pagination_and_guard(monkeypatch):
    ctx = profile(
        native=False,
        datadog={
            "enabled": True,
            "field": "meta.trace",
            "url": "https://dd.test",
            "service": "app",
        },
    )
    ctx.tokens.update(dd_api="api", dd_app="app")

    def request(url, method, headers, json):
        assert url.endswith("/api/v2/spans/events/search") and method == "POST"
        assert headers["DD-API-KEY"] == "api"
        attrs = json["data"]["attributes"]
        assert attrs["filter"]["query"] == "trace_id:123 service:app"
        page = {} if "cursor" in attrs["page"] else {"after": "next"}
        return {
            "meta": {"page": page},
            "data": [
                {
                    "id": "1",
                    "attributes": {
                        "service": "app",
                        "trace_id": "123",
                        "resource_name": "ask",
                        "custom": {"input": "question"},
                    },
                }
            ],
        }

    monkeypatch.setattr(broker, "request", request)
    passed = dict(n=1, output={"meta": {"trace": "123"}}, native_id=None)
    with bound(ctx):
        trace = broker.read_traces({"passes": [passed]})["D1"]
        assert (
            len(trace["observations"]) == 2
            and trace["observations"][0]["input"] == "question"
        )
        with pytest.raises(ValueError):
            connectors.spans(
                "123",
                lambda *a, **kw: {"data": [{"attributes": {"trace_id": "other"}}]},
            )
        with pytest.raises(ValueError):
            connectors.spans("1 OR trace_id:*", request)


def test_external_tools_are_allowlisted_per_role(monkeypatch):
    ctx = profile(
        mcp=[
            dict(
                name="orders",
                enabled=True,
                url="https://test/mcp",
                tools=["status"],
                audience="investigator",
            )
        ]
    )
    calls = []

    @contextmanager
    def channel(server):
        def rpc(method, params):
            calls.append(method)
            if method == "tools/list":
                return {
                    "tools": [
                        {"name": k, "inputSchema": {"type": "object"}}
                        for k in ["status", "denied"]
                    ]
                }
            assert params["name"] == "status"
            return {"content": [{"type": "text", "text": "paid"}]}

        yield rpc

    monkeypatch.setattr(connectors, "channel", channel)
    with bound(ctx):
        evidence = broker.Evidence({})
        assert set(evidence.external) == {"orders__status"}
        assert evidence.call({"name": "orders__status"}) == dict(
            evidence_id="M1", tool="orders / status", result=["paid"]
        )
        assert "error" in evidence.call({"name": "orders__denied"})
        assert not broker.Evidence({}, local_only=True).external
    with bound(ctx, "reviewer"):
        assert not broker.Evidence({}).external
    assert calls == ["tools/list", "tools/call"]


def test_custom_method_vocabulary_and_workbook():
    ctx = profile(
        method="Check feature flags",
        examples="Prior case",
        taxonomy="Release > Flag",
        require_product=True,
        datadog=dict(url="https://dd.test", enabled=True, field="dd"),
    )
    issue = dict(
        category="Release",
        sub_category="Flag",
        affected_passes=[1],
        summary="=formula",
        where="stage",
        why="flag",
        fix="enable",
        findings="disabled",
        reasoning="trace",
        evidence=["D1"],
    )
    case = dict(
        item_id="item", input="query", failed=[1], passes=[{"n": 1, "status": "failed"}]
    )
    with bound(ctx):
        assert "Check feature flags" in workflow.guidance(True)
        assert workflow.references()["references/examples.md"] == "Prior case"
        traces = {"D1": dict(trace_id="123", observations=[{"name": "stage"}])}
        q = workflow.validate(case, {"issues": [issue]}, traces, broker.Evidence({}))
        data = workflow.report([q], dict(run_id="run", minimum=1, metric="score"))
        wb = load_workbook(io.BytesIO(data))
        assert wb["Issues"]["B2"].value == "Release"
        assert wb["Issues"]["E2"].data_type == "s"
        for change in (
            dict(sub_category="Unknown"),
            dict(evidence=["M1"]),
            dict(evidence=["D1", "Q1"]),
        ):
            with pytest.raises(workflow.Failure):
                workflow.validate(
                    case,
                    {"issues": [dict(issue, **change)]},
                    traces,
                    broker.Evidence({}),
                )
    assert vocabulary("A > B")["Unclassified"] == {"Indeterminate"}


def test_smoke_uses_only_temporary_workspace(monkeypatch):
    def run(files, prompt, evidence, *args):
        assert [t["name"] for t in evidence.tools] == ["inspect"]
        return {"marker": files["health.txt"]}

    monkeypatch.setattr(checks.runtime, "run", run)
    assert checks.agent_check(profile()).startswith("Read")


def test_rule_transfer_needs_consistent_traces():
    def trace(rules):
        return {
            "observations": [
                {"name": "retrieve-definition", "output": "rule"},
                {"name": "generate-response", "input": {"definitions": rules}},
            ]
        }

    one = trace(["rule"])
    lost = trace([])
    with bound(profile(sql_method=True)):
        assert workflow.handoffs({"D1": one})[1]["received"]
        assert not workflow.handoffs({"D1": one, "P1": lost})
        assert not workflow.handoffs({"D1": trace(["another"])})
        assert not workflow.handoffs({"D1": lost})[1]["received"]
    with bound(profile()):
        assert not workflow.handoffs({"D1": one})


def test_sql_import_preserves_reviewed_source_across_python_versions(
    tmp_path, monkeypatch
):
    import hashlib
    from zipfile import ZipFile

    from tools.rca_worker import import_standard

    source = b"""def included(flag):
    return f"hello {'world' if flag else ''}"

def unrelated():
    return 0
"""
    monkeypatch.setattr(
        import_standard,
        "SOURCES",
        {
            "example": (hashlib.sha256(source).hexdigest(), "included"),
        },
    )
    archive = tmp_path / "test.zip"
    with ZipFile(archive, "w") as z:
        z.writestr("kit/scripts/example.py", source)
        for file in (
            "AGENTS.md",
            "prompts/method_standard.md",
            "prompts/worker.md",
            "prompts/review.md",
            "references/case_verification_ds_657.md",
            "references/issues_classified_prepared.csv",
        ):
            z.writestr("kit/" + file, "")
    import_standard.build(archive, tmp_path / "kit")
    generated = (tmp_path / "kit" / "standard.py").read_text(encoding="utf8")
    assert source.decode().split("\n\n")[0] in generated
    assert "unrelated" not in generated
    compile(generated, "standard.py", "exec")


def test_sql_definition_claim_checked_against_passing_control():
    def trace(tid, rule, rules):
        return {
            "trace_id": tid,
            "observations": [
                {"name": "retrieve-definition", "output": rule},
                {"name": "generate-response", "input": {"definitions": rules}},
            ],
        }

    traces = {"P1": trace("a", "paid", []), "P2": trace("b", "paid", ["paid"])}
    case = dict(
        item_id="case",
        input="query",
        failed=[1],
        passes=[dict(n=1, status="failed"), dict(n=2, status="passed")],
    )
    issue = dict(
        category="Content",
        sub_category="Definition",
        affected_passes=[1],
        summary="Wrong definition",
        where="retrieve-definition",
        why="incorrect",
        fix="revise",
        findings="disabled",
        reasoning="trace",
        evidence=["P1"],
    )
    ctx = profile(
        sql_method=True, taxonomy="Content > Definition\nHarness > Context assembly"
    )
    with bound(ctx):
        assert workflow.lost_rule_controls(case, workflow.handoffs(traces)) == {1: 2}
        with pytest.raises(workflow.Failure, match="passing control 2"):
            workflow.validate(case, {"issues": [issue]}, traces, broker.Evidence({}))
        traces["P2"] = trace("b", "different", ["different"])
        assert not workflow.lost_rule_controls(case, workflow.handoffs(traces))
        traces["P2"] = trace("b", "paid", ["paid"])
        case["passes"][1]["status"] = "unjudged"
        assert not workflow.lost_rule_controls(case, workflow.handoffs(traces))
    assert "Harness" not in workflow.handoff_hint({"Custom": ["Lost"]})


def test_sql_knowledge_import_leaves_job_control_to_qym(tmp_path):
    import json

    from tools.rca_worker.import_standard import export_settings

    files = {
        "standard.py": "VOCAB = {'A': {'B'}}",
        "AGENTS.md": "## Writing style\nStyle\n## Worked examples\n## Verification discipline\nChecks\n## Output mechanics\nPublish",
        "method_standard.md": "## Method: compare\n- scripts/fetch.py\n- scripts/query.py\n## Output format\nPublish",
        "worker.md": "Launch\n## Mandatory re-check\nVerify\nThen run the validator\nPublish",
        "review.md": "Launch\n**Per-issue quality**\nReview\n6. **Recurring themes**\nPublish",
        "case_verification_ds_657.md": "Reference",
        "issues_classified_prepared.csv": "Example",
    }
    for name, text in files.items():
        (tmp_path / name).write_text(text, encoding="utf-8")
    dest = tmp_path / "import.json"
    export_settings(tmp_path, dest)
    contents = dest.read_text(encoding="utf-8")
    assert not any(x in contents for x in ("Publish", "Launch", "scripts/"))
    data = json.loads(contents)
    assert data["taxonomy"] == "A > B"
    assert all(k in data["method"] for k in ["qym_probe", "traces/", "Checks", "Style"])
    assert "Verify" in data["investigator"] and "Review" in data["reviewer"]
    assert data["examples"] == "Reference\nExample"
