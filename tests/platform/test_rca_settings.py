"""Project settings round trips, evidence gates and isolated OpenCode tool scopes."""

import io
import json
import os
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from threading import Barrier

import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException
from openpyxl import load_workbook
from pydantic import ValidationError
from sqlalchemy import select, update

pytest.importorskip("sqlglot")
from qym_platform.db.models import (
    PlatformSetting,
    ProjectLlmConnection,
    RunItem,
    RunItemPassScore,
)
from qym_platform.investigations import api
from qym_platform.investigations import settings_api as settings
from qym_platform.investigations.configuration import Config, vocabulary
from qym_platform.investigations.store import AgentSettings, jobs

from tools.rca_worker import broker, checks, connectors, workflow
from tools.rca_worker.scope import Scope, bound, resolve, setting, task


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
        {"qym": {"commit_results": {"max_records": 0}}},
        {"qym": {"run_details": {"scope": "everything"}}},
        {"qym": {"run_details": {"keys": ["api key"]}}},
        {"retries": 6},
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


class Local:
    """SessionLocal over the test session."""

    def __init__(self, db):
        self.db = db

    @contextmanager
    def __call__(self):
        yield self.db

    @contextmanager
    def begin(self):
        try:
            yield self.db
            self.db.commit()
        except Exception:
            self.db.rollback()
            raise


def test_granted_qym_tools_read_the_run_and_commit_verified_records(
    db_session, repeat, monkeypatch
):
    db = db_session
    run, item, p, _ = repeat
    pid = run.project_id
    monkeypatch.delenv("QYM_RCA_PROJECT", raising=False)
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
        qym={
            "run_details": {"enabled": True, "audience": "investigator"},
            "commit_results": {"enabled": True, "max_records": 2},
        },
    )
    # A manager can enable a tool only after a platform admin allowed it.
    with pytest.raises(HTTPException, match="not allowed on this platform"):
        settings.save_settings(pid, settings.Update(config=config), db, p)
    db.rollback()
    db.add(
        PlatformSetting(
            key="rca_tools", value='{"run_details": true, "commit_results": true}'
        )
    )
    run.run_config = {"temperature": 0, "gateway": "internal-7"}
    db.commit()
    settings.save_settings(pid, settings.Update(config=config), db, p)
    api.start(api.Start(run_id=run.id, item_id=item.item_id, metric="accuracy"), db, p)
    db.execute(update(jobs).values(lease="mine", status="Running"))
    db.commit()
    job = dict(db.execute(select(jobs)).mappings().one())
    case = job["inputs"][0]
    assert case["failed"] == [1, 2]
    ctx = resolve(db, db.get(AgentSettings, pid))
    monkeypatch.setattr(broker, "SessionLocal", Local(db))
    traces = {"N1": {"trace_id": "t", "observations": [{"name": "step"}]}}
    record = dict(
        category="Application",
        sub_category="Missing context",
        summary="The rule never reached generation",
        where="step",
        why="The assembled prompt omitted it",
        findings="Empty rules field",
        reasoning="The passing control carried the rule",
        fix="Pass the retrieved rules through",
        affected_passes=[1],
        evidence=["N1", "R1"],
    )

    def commit(*records):
        return evidence.call(
            {"name": "commit_results", "arguments": {"records": list(records)}}
        )

    with bound(ctx):
        # Outside a claimed investigation the tools do not exist.
        assert [t["name"] for t in broker.Evidence({}, case=case).tools] == ["inspect"]
        claimed = task.set(job)
        try:
            evidence = broker.Evidence({}, case=case, traces=traces)
            assert {"run_details", "commit_results"} <= {
                t["name"] for t in evidence.tools
            }
            summary = evidence.call(
                {"name": "run_details", "arguments": {"section": "summary"}}
            )
            assert summary["evidence_id"] == "R1"
            assert summary["result"]["metrics"]["accuracy"]["scores"] == 2
            # No run config key is listed in the settings, so none reaches a model.
            assert summary["result"]["config"] == "{}"
            one = evidence.call(
                {
                    "name": "run_details",
                    "arguments": {"section": "item", "item_id": item.item_id},
                }
            )
            assert one["result"]["item_id"] == item.item_id
            with pytest.raises(ValueError, match="Only the investigated run"):
                evidence.call(
                    {
                        "name": "run_details",
                        "arguments": {"section": "summary", "run_id": "another"},
                    }
                )
            # Pass 2 has no trace, the category is not in the taxonomy, the
            # handle was never produced: nothing is written for any of them.
            for bad, message in (
                (dict(record, affected_passes=[1, 2]), "trace handle"),
                (dict(record, category="Invented"), "taxonomy"),
                (dict(record, evidence=["N1", "Q9"]), "real handles"),
                (dict(record, affected_passes=[3]), "failing passes"),
            ):
                with pytest.raises(ValueError, match=message):
                    commit(record, bad)
            assert api.committed(run.id, "", "all", db, p)["results"] == []
            assert commit(record)["committed"] == 1
            assert commit(record) == dict(
                committed=0, duplicates=1, ids=[], status="committed"
            )
            # Unreviewed rows are returned only when asked for.
            assert api.committed(run.id, "", "reviewed", db, p)["results"] == []
            (row,) = api.committed(run.id, item.item_id, "all", db, p)["results"]
            assert row["status"] == "committed" and row["passes"] == [1]
            assert row["investigation"] == job["id"] and "digest" not in row
            with pytest.raises(ValueError, match="limit is 2"):
                commit(dict(record, fix="Second"), dict(record, fix="Third"))
            # A cancelled or reclaimed investigation can no longer write.
            db.execute(update(jobs).values(lease="other"))
            db.commit()
            with pytest.raises(ValueError, match="no longer active"):
                commit(dict(record, fix="Late"))
        finally:
            task.reset(claimed)
        with bound(ctx, "reviewer"):
            token = task.set(job)
            try:
                assert [t["name"] for t in broker.Evidence({}, case=case).tools] == [
                    "inspect"
                ]
            finally:
                task.reset(token)


def test_agent_pod_accepts_only_a_worker_with_the_shared_token(monkeypatch):
    from tools.rca_worker import cluster

    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        port = str(probe.getsockname()[1])
    secret = "s" * 40
    agent = subprocess.Popen(
        [
            sys.executable,
            "-u",
            cluster.__file__.replace("cluster.py", "sandbox.py"),
            "serve",
        ],
        env=dict(
            os.environ,
            RCA_AGENT_TOKEN=secret,
            RCA_AGENT_PORT=port,
            RCA_AGENT_NOT_INIT="test",
        ),
    )
    try:
        monkeypatch.setenv("RCA_AGENT_HOST", "127.0.0.1")
        monkeypatch.setenv("RCA_AGENT_PORT", port)
        monkeypatch.setenv("RCA_AGENT_TOKEN", "w" * 40)
        cluster.certificate()

        def dial():
            # A refused or closed connection means the pod is starting or still
            # clearing the previous attempt; only an answer counts.
            for _ in range(100):
                try:
                    conn, reader = cluster.dial("127.0.0.1", int(port))
                except PermissionError:
                    return False
                except OSError:
                    time.sleep(0.1)
                    continue
                reader.close()
                conn.close()
                return True
            raise AssertionError("The agent pod never answered")

        assert dial() is False
        monkeypatch.setenv("RCA_AGENT_TOKEN", secret)
        assert dial() is True
        text, reach = cluster.agents()
        assert text == "1 agent pod, 1 session each" and reach in (True, False)
    finally:
        agent.kill()
        agent.wait()


def test_a_session_directory_is_emptied_whatever_its_permissions(tmp_path):
    from tools.rca_worker import sandbox

    locked = tmp_path / "case" / "deep"
    locked.mkdir(parents=True)
    (locked / "trace.json").write_text("{}")
    (tmp_path / "note").write_text("x")
    locked.chmod(0o500)
    (tmp_path / "case").chmod(0o500)
    sandbox.clean(str(tmp_path))
    assert list(tmp_path.iterdir()) == []


def test_failed_items_are_retried_then_left_for_a_manager_rerun(
    db_session, repeat, monkeypatch
):
    from tools.rca_worker import worker

    db = db_session
    run, item, p, _ = repeat
    pid = run.project_id
    monkeypatch.delenv("QYM_RCA_PROJECT", raising=False)
    db.add(
        ProjectLlmConnection(
            id="local",
            project_id=pid,
            name="local",
            llm_model="model",
            llm_base_url="https://local.test/v1",
        )
    )
    db.add(RunItem(run_id=run.id, item_id="second", index=1, input="q", output="a"))
    for number in (1, 2):
        db.add(
            RunItemPassScore(
                run_id=run.id,
                item_id="second",
                metric_name="accuracy",
                pass_number=number,
                score_numeric=0.1,
            )
        )
    db.commit()
    config = Config(
        enabled=True, investigator={"connection": "local"}, legacy_binary=True
    )
    settings.save_settings(pid, settings.Update(config=config), db, p)
    started = api.start(api.Start(run_id=run.id, metric="accuracy"), db, p)
    db.execute(update(jobs).values(lease="mine", status="Running"))
    db.commit()
    job = dict(db.execute(select(jobs)).mappings().one())
    notes = []

    def investigate(c, notify, stop, feedback="", prepared=None, note=""):
        notes.append((c["item_id"], note))
        if c["item_id"] == "second":
            raise worker.Failure("Model gateway down")
        # The first attempt forgets to commit, the second one is told to.
        result = dict(item_id=c["item_id"], issues=[], _committed=len(notes) - 1)
        return result, "brief", [], prepared

    class Inline:
        def __init__(self, *args):
            pass

        def __enter__(self):
            return self

        def __exit__(self, *args):
            pass

        def submit(self, fn, *args):
            done = __import__("concurrent.futures").futures.Future()
            done.set_result(fn(*args))
            return done

    monkeypatch.setattr(worker, "SessionLocal", Local(db))
    monkeypatch.setattr(worker, "ThreadPoolExecutor", Inline)
    monkeypatch.setattr(worker, "read_traces", lambda c: {})
    monkeypatch.setattr(worker, "investigate", investigate)
    monkeypatch.setattr(
        worker,
        "review",
        lambda packets, notify, stop: {
            q["item_id"]: {"decision": "accept", "reason": ""} for q, *_ in packets
        },
    )
    monkeypatch.setattr(worker, "report", lambda questions, params: b"report")
    worker.work_job(job, resolve(db, db.get(AgentSettings, pid)))
    done = db.execute(select(jobs).where(jobs.c.id == started["id"])).mappings().one()
    assert done["status"] == "Ready" and done["progress"]["failed"] == 1
    items = done["progress"]["items"]
    assert items[item.item_id]["status"] == "Reviewed"
    assert items["second"]["status"] == "Failed"
    assert items["second"]["error"] == "Model gateway down"
    # One retry each: the default. The retry after a missing commit says so.
    assert [key for key, _ in notes].count("second") == 2
    assert "qym_commit_results" in [n for key, n in notes if key == item.item_id][1]
    again = api.retry(
        started["id"], api.Retry(instructions="Check the retriever"), db, p
    )
    assert again["params"]["retry_of"] == started["id"]
    inputs = db.scalar(select(jobs.c.inputs).where(jobs.c.id == again["id"]))
    assert [c["item_id"] for c in inputs] == ["second"]
    assert inputs[0]["instructions"] == "Check the retriever"


def test_the_opencode_pod_gets_no_qym_code_settings_or_tool_internals(monkeypatch):
    """What the agent image, its pod and a session may contain is pinned here."""
    import ast
    import re
    from pathlib import Path

    from tools.rca_worker import runtime

    root = Path(broker.__file__).parent
    # The image: OpenCode, ripgrep and one stdlib-only bridge file.
    copied = re.findall(
        r"^COPY \S+ (\S+) ", (root / "Dockerfile.agent").read_text(), re.M
    )
    assert copied == ["rg", "rg.copyright", "opencode", "sandbox.py"]
    assert "pip" not in (root / "Dockerfile.agent").read_text()
    imported = set()
    for node in ast.walk(ast.parse((root / "sandbox.py").read_text())):
        if isinstance(node, ast.Import):
            imported.update(alias.name.split(".")[0] for alias in node.names)
        elif isinstance(node, ast.ImportFrom):
            assert node.level == 0
            imported.add(node.module.split(".")[0])
    assert imported <= set(sys.stdlib_module_names)
    # The pod: one secret of its own, no Qym variables, no service account.
    # Agent pods are deployed on their own, never by the worker's chart.
    worker = (root.parents[1] / "docker/rca/chart/templates/worker.yaml").read_text()
    assert "RCA_AGENT_TOKEN\n" not in worker.replace("# RCA_AGENT_TOKEN", "")
    chart = (
        root.parents[1] / "docker/rca/agent-chart/templates/agent.yaml"
    ).read_text()
    agent = chart[chart.index("kind: Deployment") :]
    agent = agent[: agent.index("---")]
    assert "envFrom" not in agent and "QYM_" not in agent
    assert re.findall(r"name: (RCA_\w+)", agent) == [
        "RCA_AGENT_TOKEN",
        "RCA_AGENT_PORT",
        "RCA_AGENT_SESSIONS",
        "RCA_AGENT_UID",
        "RCA_AGENT_DEBUG",
    ]
    assert "automountServiceAccountToken: false" in agent
    assert "enableServiceLinks: false" in agent
    job = cluster_manifest(monkeypatch)
    assert {e["name"] for e in job["containers"][0]["env"]} == {
        "QYM_BROKER",
        "QYM_TICKET",
        "QYM_CERT_SHA256",
    }
    assert job["automountServiceAccountToken"] is False
    # A session: files, the prompt and, per tool, only what a caller needs.
    ctx = profile(
        dataiku=dict(url="https://dss.test", enabled=True, views="sales.orders"),
        mcp=[
            dict(
                name="orders",
                enabled=True,
                url="https://secret-host.test/mcp",
                tools=["status"],
            )
        ],
    )
    ctx.tokens.update(dss="dss-key", mcp_orders="mcp-key", investigator="model-key")
    monkeypatch.setattr(
        connectors,
        "discover",
        lambda server: {
            "status": {"description": "Order state", "inputSchema": {"type": "object"}}
        },
    )
    sent = {}

    class Sandbox:
        stdin = io.BytesIO()
        stdout = io.BytesIO(b'{"final": "{}", "session": "s"}\n')

        def __enter__(self):
            return self

        def __exit__(self, *args):
            sent["request"] = json.loads(self.stdin.getvalue().splitlines()[0])

        def wait(self, timeout=None):
            return 0

        def poll(self):
            return 0

    monkeypatch.setenv("RCA_TRANSPORT", "pod")
    monkeypatch.setattr("tools.rca_worker.cluster.session", lambda *a: Sandbox())
    with bound(ctx):
        evidence = broker.Evidence({"case.json": "{}"})
        runtime.run(
            evidence.files,
            "Investigate",
            evidence,
            lambda e: None,
            __import__("threading").Event(),
        )
    request = sent["request"]
    assert set(request) == {"files", "tools", "code", "prompt", "context", "output"}
    assert {t["name"] for t in request["tools"]} == {
        "orders__status",
        "inspect",
        "probe",
    }
    assert all(
        set(t) == {"name", "description", "inputSchema"} for t in request["tools"]
    )
    wire = json.dumps(request)
    for hidden in (
        "secret-host",
        "dss.test",
        "dss-key",
        "mcp-key",
        "https://a.test",
        "model-key",
    ):
        assert hidden not in wire


def cluster_manifest(monkeypatch):
    from tools.rca_worker import cluster

    monkeypatch.setenv("RCA_POD_IP", "10.0.0.1")
    monkeypatch.setenv("RCA_INSTANCE", "x")
    monkeypatch.setenv("RCA_AGENT_IMAGE", "agent:1")
    return cluster.manifest("job", "ticket", 60)["spec"]["template"]["spec"]
