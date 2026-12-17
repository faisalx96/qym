"""Pure contract tests. These require neither model credentials nor Kubernetes."""

import pytest

pytest.importorskip("sqlglot")
from tools.rca_worker import broker, cluster
from tools.rca_worker.runtime import Failure, parse


@pytest.fixture
def link(monkeypatch):
    monkeypatch.setenv("LANGFUSE_HOST", "https://traces.internal")
    monkeypatch.setenv("LANGFUSE_PROJECT_ID", "project-1")
    monkeypatch.delenv("LANGFUSE_LINK_HOST", raising=False)

    def resolve(url):
        p = dict(n=1, output=str(dict(langfuse_url=url)), attempts=[])
        return broker.trace_id({"passes": [p]}, p)

    return resolve


def test_trace_resolution(link):
    prefix = "https://traces.internal/project/project-1/traces"
    assert link(prefix + "/abc-12") == "abc-12"
    assert link(prefix + "?peek=abc-12&other=yes") == "abc-12"
    assert link(prefix + "/abc?peek=def") is None
    assert link(prefix.replace("project-1", "project-2") + "/abc") is None
    assert link(prefix.replace("traces.internal", "foreign.internal") + "/abc") is None
    assert link(prefix + "?peek=%2Fbad") is None
    assert link("") is None


def test_paginated_trace_identity(monkeypatch):
    monkeypatch.setenv("LANGFUSE_HOST", "https://test.invalid")
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "test")
    monkeypatch.setenv("LANGFUSE_SECRET_KEY", "test")
    pages = []

    def get(url, **kw):
        if "/traces/" in url:
            return {"id": "trace"}
        pages.append(kw["params"]["page"])
        return {"data": [{"traceId": "trace"}], "meta": {"totalItems": 2}}

    monkeypatch.setattr(broker, "request", get)
    assert len(broker.remote("trace")["observations"]) == 2 and pages == [1, 2]
    monkeypatch.setattr(broker, "request", lambda *a, **k: {"id": "other"})
    with pytest.raises(ValueError):
        broker.remote("trace")


def test_independent_job_permissions(monkeypatch):
    monkeypatch.setenv("RCA_INSTANCE", "pilot")
    monkeypatch.setenv("RCA_AGENT_IMAGE", "internal/agent:1")
    monkeypatch.setenv("RCA_POD_IP", "127.0.0.1")
    spec = cluster.manifest("example", "token", 300)["spec"]
    pod = spec["template"]["spec"]
    assert not pod["automountServiceAccountToken"]
    assert pod["securityContext"]["runAsNonRoot"]
    assert spec["activeDeadlineSeconds"] == 390 and spec["backoffLimit"] == 0
    assert pod["containers"][0]["securityContext"]["readOnlyRootFilesystem"]
    assert {v["name"] for v in pod["containers"][0]["env"]} == {
        "QYM_BROKER",
        "QYM_TICKET",
        "QYM_CERT_SHA256",
    }
    assert all("emptyDir" in v for v in pod["volumes"])


@pytest.mark.parametrize(
    "sql",
    [
        "DELETE FROM orders",
        "SELECT 1",
        "SELECT * FROM payroll",
        "SELECT count(*) FROM orders; DROP TABLE orders",
        "SELECT * FROM orders JOIN other USING(id)",
        "SELECT unknown_function(city) FROM orders",
    ],
)
def test_probe_restrictions(sql):
    with pytest.raises(ValueError):
        broker.restrict(sql, "orders")


def test_probe_allowlisted_query():
    sql = broker.restrict(
        "select count(*) from orders where city='x' and status='paid'", "orders"
    )
    assert "LIMIT 51" in sql


def test_unconfigured_tools(monkeypatch):
    monkeypatch.delenv("RCA_SQLITE", raising=False)
    monkeypatch.delenv("DATAIKU_HOST", raising=False)
    e = broker.Evidence({"case.json": "data"})
    assert (
        e.call(dict(name="inspect", arguments={"path": "case.json"}))["data"] == "data"
    )
    assert "error" in e.call(dict(name="inspect", arguments={"path": "../secret"}))
    assert "error" in e.call(dict(name="probe", arguments={"sql": "select 1"}))


def test_agent_output():
    assert parse('~~~json\n{"issues":[]}\n~~~') == {"issues": []}
    with pytest.raises(Failure):
        parse("unverified")


@pytest.fixture(scope="module", autouse=True)
def load_tables():
    # Populate Base.metadata before the shared in-memory session creates tables.
    import qym_platform.db.models
    import qym_platform.investigations.store


@pytest.fixture
def analysis_run(db_session, repeat, monkeypatch):
    from qym_platform.db.models import RunItemPassScore
    from qym_platform.investigations import api
    from qym_platform.investigations.store import jobs

    jobs.create(db_session.get_bind(), checkfirst=True)
    run, item, principal, _ = repeat
    monkeypatch.setenv("QYM_RCA_PROJECT", run.project_id)
    monkeypatch.setenv("QYM_RCA_LEGACY_BINARY", "1")
    scores = (
        db_session.query(RunItemPassScore).order_by(RunItemPassScore.pass_number).all()
    )
    scores[0].meta = {"reason": "keep me"}
    db_session.commit()
    req = api.Start(run_id=run.id, metric="accuracy", minimum=2)
    return api, req, principal, scores, item


def test_scope_and_deduplication(db_session, analysis_run, monkeypatch):
    from fastapi import HTTPException

    api, req, p, scores, item = analysis_run
    first = api.start(req, db_session, p)
    assert api.start(req, db_session, p)["id"] == first["id"]
    assert first["progress"]["items"][item.item_id]["failed"] == [1, 2]
    assert (
        api.current(req.run_id, item.item_id, db_session, p)["job"]["id"] == first["id"]
    )
    api.cancel(first["id"], db_session, p)
    scores[1].score_numeric = 1
    db_session.commit()
    with pytest.raises(HTTPException) as error:
        api.start(req, db_session, p)
    assert error.value.status_code == 422
    db_session.rollback()
    req.item_id = item.item_id
    assert api.start(req, db_session, p)["progress"]["items"][item.item_id][
        "failed"
    ] == [1]
    monkeypatch.setenv("QYM_RCA_PROJECT", "other")
    with pytest.raises(HTTPException) as error:
        api.status(first["id"], db_session, p)
    assert error.value.status_code == 403


@pytest.mark.parametrize(
    "outcome", ["reviewed", "unresolved", "cancelled", "revoked", "rescored"]
)
def test_worker_commits_native_issues_and_protects_existing(
    db_session, analysis_run, outcome
):
    from fastapi import HTTPException
    from qym_platform.db.models import ReviewCorrection
    from qym_platform.investigations.store import jobs
    from qym_platform.services.root_cause_changes import PASS_ANALYSIS_META_KEY as key
    from sqlalchemy import update, select

    api, req, p, scores, item = analysis_run
    first = api.start(req, db_session, p)
    db_session.execute(
        update(jobs)
        .where(jobs.c.id == first["id"])
        .values(lease="test", status="Reviewing")
    )
    db_session.commit()
    job = dict(db_session.execute(select(jobs)).mappings().one())
    progress = first["progress"]
    entry = progress["items"][item.item_id]
    entry.update(
        status="Reviewed",
        decision={"decision": "accept"},
        result={
            "issues": [
                dict(
                    category="Unclassified" if outcome == "unresolved" else "Harness",
                    sub_category="Context assembly",
                    summary="Missing context",
                    why="Rule absent",
                    fix="Check assembly",
                    affected_passes=[1, 2],
                )
            ]
        },
    )
    before = scores[1].meta
    if outcome == "cancelled":
        api.cancel(job["id"], db_session, p)
    if outcome == "revoked":
        p.user.is_active = False
        db_session.commit()
    if outcome == "rescored":
        scores[0].score_numeric = 1
        db_session.commit()
    if outcome in ["cancelled", "revoked"]:
        with pytest.raises(HTTPException):
            api.finish(db_session, job, progress, b"report")
        db_session.rollback()
    else:
        api.finish(db_session, job, progress, b"report")
        db_session.commit()
        assert api.feed(req.run_id, db_session, p)["latest"] == first["id"]
    assert scores[1].meta == before
    assert scores[0].meta["reason"] == "keep me"
    candidates = db_session.query(ReviewCorrection).filter_by(is_active=True).all()
    if outcome == "reviewed":
        assert entry["saved"] == [1] and entry["protected"] == [2]
        assert scores[0].meta[key]["root_cause"] == "Harness"
        assert len(candidates) == 1 and candidates[0].pass_number == 1
    else:
        assert key not in scores[0].meta and not candidates


def test_retry_attribution_requires_retry_or_error_on_each_affected_pass(
    monkeypatch, tmp_path
):
    monkeypatch.setenv("RCA_PROFILE", str(tmp_path))
    from tools.rca_worker.workflow import check_recovery_evidence

    issue = dict(
        sub_category="Error propagation / retry policy",
        affected_passes=[1, 2],
        evidence=["P1", "P2"],
    )
    case = dict(passes=[dict(n=1, attempts=[{}, {}]), dict(n=2, attempts=[{}])])
    obs = dict(name="generation", level="DEFAULT")
    traces = {"P2": {"observations": [obs]}}
    with pytest.raises(Failure, match="pass 2"):
        check_recovery_evidence(issue, case, traces)
    obs["level"] = "ERROR"
    check_recovery_evidence(issue, case, traces)
    obs["level"] = "DEFAULT"
    issue["sub_category"] = "Reasoning / rule-following"
    check_recovery_evidence(issue, case, traces)


def test_worker_rechecks_viewer_demotion_on_owned_run(db_session, analysis_run):
    from fastapi import HTTPException
    from qym_platform.auth import Principal
    from qym_platform.db.models import ProjectMembership, ProjectRole
    from qym_platform.investigations.store import jobs
    from sqlalchemy import select

    api, req, original, _, _ = analysis_run
    actor = Principal(user=original.user, auth_type="proxy_headers")
    run = db_session.get(api.Run, req.run_id)
    membership = ProjectMembership(
        user_id=actor.user.id, project_id=run.project_id, role=ProjectRole.MEMBER
    )
    db_session.add(membership)
    db_session.commit()
    api.start(req, db_session, actor)
    job = db_session.execute(select(jobs)).mappings().one()
    membership.role = ProjectRole.VIEWER
    db_session.commit()
    with pytest.raises(HTTPException) as error:
        api.access(db_session, api.requester(db_session, job), run.id, True)
    assert error.value.status_code == 403
