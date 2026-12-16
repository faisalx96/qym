"""Root cause analysis by the project's RCA runner: settings, keys, queue, leases, publication."""

from __future__ import annotations

import json
from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, select
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from qym_platform.app import create_app
from qym_platform.auth import clear_api_key_cache
from qym_platform.db.base import Base
from qym_platform.db.models import (
    ApiKey,
    Project,
    ProjectMembership,
    ProjectRole,
    RcaInvestigation,
    RcaTask,
    ReviewCorrection,
    Run,
    RunItem,
    RunItemScore,
    RunWorkflowStatus,
    User,
    UserRole,
)
from qym_platform.deps import get_db
from qym_platform.security import api_key_prefix, hash_api_key
from qym_platform.services import rca

ORIGIN = "http://localhost:8000"
MGR = {"X-User-Email": "mgr@x.com", "Origin": ORIGIN}
MEMBER = {"X-User-Email": "member@x.com", "Origin": ORIGIN}
VIEWER = {"X-User-Email": "viewer@x.com", "Origin": ORIGIN}
USER_KEY = "tok-user-key-0001"
BASE = "/v1/projects/pa/rca/runner"
NOW = datetime(2026, 12, 1, 9, 0, 0)


@pytest.fixture()
def factory(monkeypatch):
    monkeypatch.setenv("QYM_DATABASE_URL", "sqlite:///:memory:")
    monkeypatch.setenv("QYM_AUTH_MODE", "proxy_headers")
    monkeypatch.setenv("QYM_AUTH_LOCAL_ENABLED", "false")
    monkeypatch.setenv("QYM_MAINTENANCE_MODE", "false")
    clear_api_key_cache()
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    make = sessionmaker(bind=engine, autoflush=False, autocommit=False)
    with make() as db:
        db.add_all(
            [
                User(id="mgr", email="mgr@x.com", role=UserRole.MEMBER),
                User(id="member", email="member@x.com", role=UserRole.MEMBER),
                User(id="viewer", email="viewer@x.com", role=UserRole.MEMBER),
                Project(id="pa", name="Project A", slug="pa", created_by_user_id="mgr", is_active=True),
            ]
        )
        db.flush()
        db.add_all(
            [
                ProjectMembership(project_id="pa", user_id="mgr", role=ProjectRole.MANAGER),
                ProjectMembership(project_id="pa", user_id="member", role=ProjectRole.MEMBER),
                ProjectMembership(project_id="pa", user_id="viewer", role=ProjectRole.VIEWER),
                ApiKey(
                    id="key-user",
                    user_id="mgr",
                    project_id="pa",
                    name="ci",
                    prefix=api_key_prefix(USER_KEY),
                    key_hash=hash_api_key(USER_KEY),
                    scopes=[],
                ),
            ]
        )
        for run_id in ("r1", "r2", "r3"):
            db.add(
                Run(
                    id=run_id,
                    project_id="pa",
                    created_by_user_id="mgr",
                    owner_user_id="mgr",
                    task="t",
                    dataset="d",
                    external_run_id=f"name-{run_id}",
                    metrics=["accuracy"],
                    run_metadata={},
                    run_config={},
                    status=RunWorkflowStatus.COMPLETED,
                )
            )
        db.flush()
        for run_id in ("r1", "r2", "r3"):
            for index, item_id in enumerate(("i1", "i2", "i3")):
                db.add(RunItem(run_id=run_id, item_id=item_id, index=index, input="q", output="a", item_metadata={}))
                db.add(RunItemScore(run_id=run_id, item_id=item_id, metric_name="accuracy", score_numeric=0.0))
        db.commit()
    yield make
    clear_api_key_cache()
    engine.dispose()


@pytest.fixture()
def client(factory, monkeypatch):
    clock = {"now": NOW}
    monkeypatch.setattr(rca, "utcnow", lambda: clock["now"])
    app = create_app()

    def override():
        db = factory()
        try:
            yield db
        finally:
            db.close()

    app.dependency_overrides[get_db] = override
    with TestClient(app) as test_client:
        test_client.clock = clock  # type: ignore[attr-defined]
        yield test_client
    app.dependency_overrides.clear()


def _enable(client, **extra) -> str:
    """Turn RCA on and return a fresh runner key."""
    response = client.put("/api/projects/pa/rca/settings", headers=MGR, json={"enabled": True, **extra})
    assert response.status_code == 200, response.text
    response = client.post("/api/projects/pa/rca/runner-key", headers=MGR)
    assert response.status_code == 200, response.text
    return response.json()["token"]


def _runner(token: str, instance: str = "inst-1") -> dict[str, str]:
    return {"Authorization": f"Bearer {token}", "X-Qym-Runner-Instance": instance}


def _register(client, token, instance="inst-1"):
    response = client.put(f"{BASE}/register", headers=_runner(token, instance), json={"key": "rca-1", "name": "RCA runner", "info": {"model": "glm"}})
    assert response.status_code in (200, 201), response.text
    return response.json()


def _claim(client, token, slots=5, instance="inst-1"):
    response = client.post(f"{BASE}/claim", headers=_runner(token, instance), json={"slots": slots})
    assert response.status_code == 200, response.text
    return response.json()["tasks"]


def _start(client, run_id="r1", items=None, headers=MEMBER):
    body = {"run_id": run_id}
    if items:
        body["item_ids"] = items
    return client.post("/api/projects/pa/rca/investigations", headers=headers, json=body)


def _item_json(item_id, category="Harness", sub="Tool error"):
    return {
        "item_id": item_id,
        "question": "q",
        "trace_ids": [],
        "issues": [
            {
                "category": category,
                "sub_category": sub,
                "summary": f"The agent failed on {item_id}.",
                "where": "span sql",
                "why": "wrong column",
                "findings": "- quoted evidence",
                "reasoning": "r",
                "fix": "Fix the column map.",
                "domain": None,
                "affected_passes": [1, 2],
            }
        ],
    }


def _complete(client, token, task_id, result, instance="inst-1"):
    return client.post(f"{BASE}/tasks/{task_id}/complete", headers=_runner(token, instance), json={"result": result})


def _finish_prepare(client, token, in_scope):
    (prepare,) = _claim(client, token)
    assert prepare["kind"] == "prepare"
    response = _complete(client, token, prepare["id"], {"run_name": "name-r1", "in_scope": in_scope})
    assert response.status_code == 200, response.text
    return prepare


def _report(items):
    return {"meta": {}, "questions": [_item_json(i) for i in items]}


# --------------------------------------------------------------------------- settings and keys


def test_only_a_manager_changes_the_settings_and_limits_hold(client):
    assert client.put("/api/projects/pa/rca/settings", headers=MEMBER, json={"enabled": True}).status_code == 403
    assert client.put("/api/projects/pa/rca/settings", headers=VIEWER, json={"enabled": True}).status_code == 403
    response = client.put("/api/projects/pa/rca/settings", headers=MGR, json={"max_sessions": 11})
    assert response.status_code == 422
    assert response.json()["detail"]["code"] == "invalid_setting"
    response = client.put("/api/projects/pa/rca/settings", headers=MGR, json={"max_sessions": 8, "enabled": True})
    assert response.status_code == 200
    body = response.json()
    assert body["settings"]["max_sessions"] == 8
    assert body["settings"]["session_minutes"] == 45
    stale = client.put("/api/projects/pa/rca/settings", headers=MGR, json={"max_sessions": 6, "expected_version": 0})
    assert stale.status_code == 409
    # Everyone in the project reads them.
    assert client.get("/api/projects/pa/rca/settings", headers=VIEWER).json()["settings"]["max_sessions"] == 8


def test_a_runner_key_works_only_on_runner_routes_and_a_new_key_replaces_it(client):
    token = _enable(client)
    # A project's ordinary key cannot act as the runner.
    response = client.put(f"{BASE}/register", headers=_runner(USER_KEY), json={"key": "k", "name": "n"})
    assert response.status_code == 403
    assert response.headers["X-Qym-Key-State"] == "scope_denied"
    # The runner key cannot upload runs or reach any other key route.
    response = client.post("/v1/runs", headers={"Authorization": f"Bearer {token}"}, json={"task": "t", "dataset": "d"})
    assert response.status_code == 403
    assert response.headers["X-Qym-Key-State"] == "scope_denied"
    _register(client, token)
    # A new key: the old one stops at once.
    newer = client.post("/api/projects/pa/rca/runner-key", headers=MGR).json()["token"]
    clear_api_key_cache()
    assert client.post(f"{BASE}/heartbeat", headers=_runner(token), json={}).status_code == 401
    _register(client, newer)


# --------------------------------------------------------------------------- the whole flow


def test_an_investigation_runs_prepare_items_review_and_publishes_issues(client, factory):
    token = _enable(client)
    runner = _register(client, token)
    assert runner["max_sessions"] == 5 and runner["session_minutes"] == 45

    response = _start(client)
    assert response.status_code == 201, response.text
    investigation = response.json()["investigation"]
    assert investigation["status"] == "queued"
    # A second click returns the same investigation.
    again = _start(client)
    assert again.status_code == 200
    assert again.json()["investigation"]["id"] == investigation["id"]

    (prepare,) = _claim(client, token)
    assert prepare["kind"] == "prepare"
    assert prepare["investigation"]["metric_name"] == "accuracy"
    source = client.get(f"{BASE}/investigations/{investigation['id']}/run", headers=_runner(token))
    assert source.status_code == 200
    assert set(source.json()) == {"run", "passes"}
    put = client.put(
        f"{BASE}/tasks/{prepare['id']}/artifacts/source_report.json",
        headers=_runner(token),
        content=b'{"run": {}}',
    )
    assert put.status_code == 204
    assert client.get(f"{BASE}/investigations/{investigation['id']}/artifacts/source_report.json", headers=_runner(token)).content == b'{"run": {}}'
    assert _complete(client, token, prepare["id"], {"run_name": "name-r1", "in_scope": ["i1", "i2", "zz"]}).status_code == 200

    tasks = _claim(client, token)
    assert sorted(t["item_id"] for t in tasks) == ["i1", "i2"]
    by_item = {t["item_id"]: t for t in tasks}
    assert _complete(client, token, by_item["i1"]["id"], {"item": _item_json("i1")}).status_code == 200
    # Completing again is accepted and changes nothing.
    assert _complete(client, token, by_item["i1"]["id"], {"item": _item_json("i1")}).status_code == 200
    # i2 fails once and goes back to the queue.
    response = client.post(f"{BASE}/tasks/{by_item['i2']['id']}/fail", headers=_runner(token), json={"error": "session crashed"})
    assert response.json()["status"] == "queued"
    (retry,) = _claim(client, token)
    assert retry["item_id"] == "i2" and retry["attempt"] == 2
    assert _complete(client, token, retry["id"], {"item": _item_json("i2", "Content", "Missing rule")}).status_code == 200

    (review,) = _claim(client, token)
    assert review["kind"] == "review"
    items = client.get(f"{BASE}/investigations/{investigation['id']}/items", headers=_runner(token)).json()["items"]
    assert [i["item_id"] for i in items] == ["i1", "i2"]
    # The review must upload its report first.
    response = _complete(client, token, review["id"], {})
    assert response.status_code == 422
    for name, data in (("report.json", json.dumps(_report(["i1", "i2"])).encode()), ("report.md", b"# Report")):
        assert client.put(f"{BASE}/tasks/{review['id']}/artifacts/{name}", headers=_runner(token), content=data).status_code == 204
    assert client.put(f"{BASE}/tasks/{review['id']}/artifacts/evil.sh", headers=_runner(token), content=b"x").status_code == 422
    assert _complete(client, token, review["id"], {}).status_code == 200

    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=VIEWER).json()["investigation"]
    assert detail["status"] == "done"
    assert detail["published_items"] == 2
    assert {f["name"] for f in detail["files"]} == {"report.json", "report.md"}
    assert client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}/files/report.md", headers=VIEWER).content == b"# Report"

    with factory() as db:
        item = db.scalars(select(RunItem).where(RunItem.run_id == "r1", RunItem.item_id == "i1")).one()
        analysis = item.item_metadata["metric_analyses"]["accuracy"]
        assert analysis["source"] == "ai"
        assert analysis["analyzer_model"] == "RCA runner (glm)"
        (issue,) = analysis["root_cause_issues"]
        assert issue["category"] == "Harness" and issue["subcategory"] == "Tool error"
        assert "Where: span sql" in issue["finding"]
        assert issue["solution"] == "Fix the column map."
        pending = db.scalars(select(ReviewCorrection).where(ReviewCorrection.run_id == "r1", ReviewCorrection.is_active.is_(True))).all()
        assert {c.item_id for c in pending} == {"i1", "i2"}


def test_a_human_diagnosis_is_kept(client, factory):
    token = _enable(client)
    _register(client, token)
    with factory() as db:
        item = db.scalars(select(RunItem).where(RunItem.run_id == "r1", RunItem.item_id == "i1")).one()
        item.item_metadata = {
            "metric_analyses": {
                "accuracy": {
                    "source": "human",
                    "root_cause": "Content",
                    "root_cause_issues": [{"category": "Content", "subcategory": "Human said", "finding": "keep"}],
                }
            }
        }
        db.commit()
    investigation = _start(client, items=["i1"]).json()["investigation"]
    _finish_prepare(client, token, [])
    (item_task,) = _claim(client, token)
    _complete(client, token, item_task["id"], {"item": _item_json("i1")})
    (review,) = _claim(client, token)
    client.put(f"{BASE}/tasks/{review['id']}/artifacts/report.json", headers=_runner(token), content=json.dumps(_report(["i1"])).encode())
    assert _complete(client, token, review["id"], {}).status_code == 200
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=MGR).json()["investigation"]
    assert detail["status"] == "done"
    assert detail["published_items"] == 0 and detail["protected_items"] == 1
    with factory() as db:
        item = db.scalars(select(RunItem).where(RunItem.run_id == "r1", RunItem.item_id == "i1")).one()
        assert item.item_metadata["metric_analyses"]["accuracy"]["root_cause_issues"][0]["finding"] == "keep"


def test_the_review_can_send_items_back_once(client):
    token = _enable(client)
    _register(client, token)
    investigation = _start(client).json()["investigation"]
    _finish_prepare(client, token, ["i1", "i2"])
    for task in _claim(client, token):
        _complete(client, token, task["id"], {"item": _item_json(task["item_id"])})
    (review,) = _claim(client, token)
    # A redo that names no analyzed item says so, instead of asking for a report it never made.
    unknown = _complete(client, token, review["id"], {"rework": {"item-9": "?"}})
    assert unknown.status_code == 422 and "item-9" in unknown.text
    assert _complete(client, token, review["id"], {"rework": {"i1": "Check the join"}}).status_code == 200
    (redo,) = _claim(client, token)
    assert redo["item_id"] == "i1" and redo["rework_note"] == "Check the join"
    _complete(client, token, redo["id"], {"item": _item_json("i1")})
    (review,) = _claim(client, token)
    assert review["investigation"]["review_round"] == 1
    client.put(f"{BASE}/tasks/{review['id']}/artifacts/report.json", headers=_runner(token), content=json.dumps(_report(["i1", "i2"])).encode())
    # A second request for rework is noted and the findings are published.
    assert _complete(client, token, review["id"], {"rework": {"i2": "again"}}).status_code == 200
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=MGR).json()["investigation"]
    assert detail["status"] == "done"


def test_nothing_in_scope_ends_the_investigation(client):
    token = _enable(client)
    _register(client, token)
    investigation = _start(client).json()["investigation"]
    _finish_prepare(client, token, [])
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=MGR).json()["investigation"]
    assert detail["status"] == "done"
    assert "nothing to analyze" in detail["status_message"]


def test_the_item_limit_leaves_the_rest_out(client):
    token = _enable(client, max_items=1)
    _register(client, token)
    investigation = _start(client).json()["investigation"]
    _finish_prepare(client, token, ["i1", "i2", "i3"])
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=MGR).json()["investigation"]
    assert detail["items_total"] == 1 and detail["items_skipped"] == 2


def test_every_item_failing_fails_the_investigation(client):
    token = _enable(client)
    _register(client, token)
    investigation = _start(client, items=["i1"]).json()["investigation"]
    _finish_prepare(client, token, [])
    (task,) = _claim(client, token)
    client.post(f"{BASE}/tasks/{task['id']}/fail", headers=_runner(token), json={"error": "bad", "retry": False})
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=MGR).json()["investigation"]
    assert detail["status"] == "failed"


# --------------------------------------------------------------------------- leases, restarts, drain, cancel


def test_a_silent_runner_loses_its_task_and_the_last_attempt_fails(client):
    token = _enable(client)
    _register(client, token)
    investigation = _start(client, items=["i1"]).json()["investigation"]
    _finish_prepare(client, token, [])
    (task,) = _claim(client, token)
    client.clock["now"] = NOW + timedelta(seconds=rca.STALE_SECONDS + 1)
    (again,) = _claim(client, token)
    assert again["id"] == task["id"] and again["attempt"] == 2
    client.clock["now"] = NOW + timedelta(seconds=2 * rca.STALE_SECONDS + 2)
    assert _claim(client, token) == []
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=MGR).json()["investigation"]
    assert detail["status"] == "failed"
    failed = [t for t in detail["tasks"] if t["kind"] == "item"][0]
    assert "stopped answering" in failed["error"]


def test_a_restarted_runner_gives_its_tasks_back_and_the_old_process_is_stopped(client):
    token = _enable(client)
    _register(client, token)
    _start(client, items=["i1"])
    _finish_prepare(client, token, [])
    (task,) = _claim(client, token)
    _register(client, token, instance="inst-2")
    response = client.post(f"{BASE}/heartbeat", headers=_runner(token), json={"tasks": {task["id"]: "x"}})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "instance_mismatch"
    (again,) = _claim(client, token, instance="inst-2")
    assert again["id"] == task["id"]
    # The old process cannot finish it.
    assert _complete(client, token, task["id"], {"item": _item_json("i1")}).status_code == 409


def test_heartbeat_keeps_the_lease_and_reports_progress(client, factory):
    token = _enable(client)
    _register(client, token)
    _start(client, items=["i1"])
    _finish_prepare(client, token, [])
    (task,) = _claim(client, token)
    client.clock["now"] = NOW + timedelta(seconds=100)
    beat = client.post(f"{BASE}/heartbeat", headers=_runner(token), json={"tasks": {task["id"]: "Reading trace 2 of 5"}})
    assert beat.json()["stop"] == []
    client.clock["now"] = NOW + timedelta(seconds=200)
    assert _claim(client, token) == []
    with factory() as db:
        row = db.get(RcaTask, task["id"])
        assert row.status == "running" and row.message == "Reading trace 2 of 5"


def test_a_canceled_investigation_stops_its_running_tasks(client):
    token = _enable(client)
    _register(client, token)
    investigation = _start(client, items=["i1"]).json()["investigation"]
    _finish_prepare(client, token, [])
    (task,) = _claim(client, token)
    # Another member cannot stop it; its creator can.
    assert client.post(f"/api/projects/pa/rca/investigations/{investigation['id']}/cancel", headers=VIEWER).status_code == 403
    response = client.post(f"/api/projects/pa/rca/investigations/{investigation['id']}/cancel", headers=MEMBER)
    assert response.json()["investigation"]["status"] == "canceled"
    beat = client.post(f"{BASE}/heartbeat", headers=_runner(token), json={"tasks": {task["id"]: ""}})
    assert beat.json()["stop"] == [task["id"]]


def test_drain_gives_out_no_new_work(client, factory):
    token = _enable(client)
    _register(client, token)
    _start(client)
    with factory() as db:
        rca.set_drain(db, True, user_id="mgr", now=NOW)
        db.commit()
    assert _claim(client, token) == []
    assert client.post(f"{BASE}/heartbeat", headers=_runner(token), json={}).json()["drain"] is True
    with factory() as db:
        rca.set_drain(db, False, user_id="mgr", now=NOW)
        db.commit()
    assert len(_claim(client, token)) == 1


def test_switched_off_gives_out_no_work_and_refuses_new_investigations(client):
    token = _enable(client)
    _register(client, token)
    _start(client)
    client.put("/api/projects/pa/rca/settings", headers=MGR, json={"enabled": False})
    assert _claim(client, token) == []
    response = _start(client, run_id="r2")
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "rca_disabled"


def test_chosen_items_must_be_in_the_run_and_the_metric_must_exist(client):
    _enable(client)
    assert _start(client, items=["nope"]).status_code == 404
    response = client.post(
        "/api/projects/pa/rca/investigations", headers=MEMBER, json={"run_id": "r1", "metric_name": "speed"}
    )
    assert response.status_code == 422
    assert _start(client, headers=VIEWER).status_code == 403


# --------------------------------------------------------------------------- fair order


def test_interactive_work_goes_first_and_investigations_take_turns(client, factory):
    token = _enable(client)
    _register(client, token)
    big = _start(client, run_id="r1").json()["investigation"]
    other = _start(client, run_id="r2").json()["investigation"]
    first = _claim(client, token, slots=2)
    assert {t["investigation"]["id"] for t in first} == {big["id"], other["id"]}
    for task in first:
        _complete(client, token, task["id"], {"run_name": "n", "in_scope": ["i1", "i2", "i3"]})
    # A single chosen item, started last, goes ahead of the batch work.
    quick = _start(client, run_id="r3", items=["i2"]).json()["investigation"]
    (prepare,) = _claim(client, token, slots=1)
    assert prepare["investigation"]["id"] == quick["id"]
    _complete(client, token, prepare["id"], {"run_name": "n", "in_scope": []})
    (item,) = _claim(client, token, slots=1)
    assert item["investigation"]["id"] == quick["id"]
    # The two batch investigations take turns.
    batch = _claim(client, token, slots=4)
    owners = [t["investigation"]["id"] for t in batch]
    assert owners.count(big["id"]) == 2 and owners.count(other["id"]) == 2


def test_a_runner_that_shuts_down_gives_tasks_back_without_using_attempts(client):
    token = _enable(client)
    _register(client, token)
    _start(client)
    _finish_prepare(client, token, ["i1"])
    for _ in range(3):
        (task,) = _claim(client, token)
        assert task["attempt"] == 1
        response = client.post(
            f"{BASE}/tasks/{task['id']}/fail",
            headers=_runner(token),
            json={"error": "The runner stopped", "released": True},
        )
        assert response.json()["status"] == "queued"
    # A real failure still counts.
    (task,) = _claim(client, token)
    client.post(f"{BASE}/tasks/{task['id']}/fail", headers=_runner(token), json={"error": "crashed"})
    (task,) = _claim(client, token)
    assert task["attempt"] == 2


def test_findings_are_published_when_the_report_files_could_not_be_made(client, factory):
    token = _enable(client)
    _register(client, token)
    investigation = _start(client, items=["i1"]).json()["investigation"]
    _finish_prepare(client, token, [])
    (item_task,) = _claim(client, token)
    entry = _item_json("i1")
    entry["issues"][0]["findings"] = ["The span returned no rows.", "The filter used the wrong year."]
    _complete(client, token, item_task["id"], {"item": entry})
    (review,) = _claim(client, token)
    report = {"meta": {}, "questions": [entry]}
    client.put(f"{BASE}/tasks/{review['id']}/artifacts/report.json", headers=_runner(token), content=json.dumps(report).encode())
    assert _complete(client, token, review["id"], {"render_error": "render_rca.py failed"}).status_code == 200
    detail = client.get(f"/api/projects/pa/rca/investigations/{investigation['id']}", headers=VIEWER).json()["investigation"]
    assert detail["status"] == "done" and detail["published_items"] == 1
    assert "could not be made" in detail["status_message"]
    with factory() as db:
        item = db.scalars(select(RunItem).where(RunItem.run_id == "r1", RunItem.item_id == "i1")).one()
        (issue,) = item.item_metadata["metric_analyses"]["accuracy"]["root_cause_issues"]
        assert "- The span returned no rows.\n- The filter used the wrong year." in issue["finding"]


def test_admin_work_lists_investigations_and_the_drain_switch_pauses_runners(client, factory):
    with factory() as db:
        db.add(User(id="adm", email="adm@x.com", role=UserRole.ADMIN))
        db.commit()
    admin = {"X-User-Email": "adm@x.com", "Origin": ORIGIN}
    token = _enable(client)
    _register(client, token)
    inv = _start(client).json()["investigation"]

    assert client.get("/api/admin/work", headers=MGR).status_code == 403
    page = client.get("/api/admin/work", headers=admin).json()
    (row,) = [w for w in page["work"] if w["kind"] == "rca"]
    assert row["id"] == inv["id"] and row["project"]["slug"] == "pa"
    assert row["path"] == "runs/r1#root-cause" and row["can_cancel"] is True
    assert row["started_by"] == "member@x.com"
    assert [r["project"]["slug"] for r in page["runners"]] == ["pa"]
    assert page["drain"]["on"] is False

    assert client.put("/api/admin/drain", headers=MGR, json={"on": True}).status_code == 403
    page = client.put("/api/admin/drain", headers=admin, json={"on": True}).json()
    assert page["drain"]["on"] is True and page["drain"]["by"] == "adm"
    assert _claim(client, token) == []
    client.put("/api/admin/drain", headers=admin, json={"on": False})
    assert len(_claim(client, token)) == 1

    stopped = client.post(f"/api/admin/work/rca/{inv['id']}/cancel", headers=admin).json()["investigation"]
    assert stopped["status"] == "canceled"
    assert [w for w in client.get("/api/admin/work", headers=admin).json()["work"] if w["kind"] == "rca"] == []
