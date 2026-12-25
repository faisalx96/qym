"""Project pages and the Viz agent worker protocol, using shared target sign-in."""

from __future__ import annotations

import base64
import hashlib
from concurrent.futures import ThreadPoolExecutor
from datetime import timedelta
from secrets import token_hex
from threading import Barrier

import pytest
from sqlalchemy import create_engine, event, select, update
from sqlalchemy.orm import sessionmaker

from _performance_support import (
    OTHER_TOKEN, RUNNER_TOKEN, TOKENS, seed_performance, seed_run, seed_target, seed_user, use_encryption_key,
)
from qym_platform.datetime_utils import utc_now_naive
from qym_platform.db.base import Base
from qym_platform.db.models import (
    Dataset, DatasetGrant, DatasetItem, DatasetVersion, PerformanceRunner, PerformanceTarget,
    PerformanceTargetToken, Project, ProjectLlmConnection, ProjectRole,
    VizAgentChart, VizAgentPicture,
    VizAgentRun, VizAgentSettings, VizAgentWorker,
)
from qym_platform.secrets import encrypt_llm_api_key
from qym_platform.services import viz_agent_runs as runs
from qym_platform.services.event_storage import ingest_settings
from qym_platform.services.performance_runs import PerformanceError
from qym_platform.services.performance_views import Access

PROJECT = "performance-project-1"
PAGE = f"/api/projects/{PROJECT}/viz-agent"
WORKER = f"/v1/projects/{PROJECT}/viz-agent/workers/charts"
OWNER = {"X-User-Email": "performance-user-owner-1@example.test"}
MEMBER = {"X-User-Email": "performance-user-member-1@example.test"}
REGISTER = {"name": "Charts", "info": {"recorded_questions": 5}, "defaults": {}}
CHART = {"state": "good", "delivered": True, "score": 1, "passed": True, "says": "Good."}

PNG = base64.b64decode(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
)


def headers(instance="process-1", token=RUNNER_TOKEN):
    return {"Authorization": f"Bearer {token}", "X-Qym-Worker-Instance": instance}


@pytest.fixture
def session_factory(database, monkeypatch):
    monkeypatch.setenv("QYM_AUTH_MODE", "proxy_headers")
    use_encryption_key(monkeypatch)
    factory = sessionmaker(bind=database, autoflush=False)
    with factory() as db:
        seed_performance(db)
        db.commit()
    ingest_settings.cache_clear()
    yield factory
    ingest_settings.cache_clear()


@pytest.fixture
def ready(client):
    assert client.put(PAGE + "/worker/key", headers=OWNER,
                      json={"api_key_id": "performance-key-1"}).status_code == 200
    response = client.put(WORKER, headers=headers(), json=REGISTER)
    assert response.status_code == 201
    assert response.json()["secrets_disclosed"] is True
    setup = client.get(PAGE + "/setup", headers=MEMBER).json()
    return {
        "environment_kind": "chat", "target_id": setup["environments"][0]["id"],
        "dataset_version_id": setup["datasets"][0]["versions"][0]["id"],
        "asks": 3, "judge": False, "readings": 3,
    }


def start(client, body):
    response = client.post(PAGE + "/runs", headers=MEMBER, json=body)
    assert response.status_code == 201, response.text
    return response.json()["id"]


def test_dashboard_cookies_and_protocol_names_do_not_block_worker_reports(client, ready, session_factory):
    with session_factory() as db:
        seed_target(
            db, db.get(Project, PROJECT), name="Dashboard", base_url="https://dashboard.example.test",
            kind="estishraf_platform", tokens={"session_cookie": f"lang=en; theme=dark; session={token_hex(20)}"},
        )
        # A real chat credential must be rejected in a value, never in a field name.
        db.scalar(select(PerformanceTargetToken).filter_by(name="access_token")).token_encrypted = (
            encrypt_llm_api_key("engine_version")
        )
        db.commit()
    info = {**REGISTER["info"], "engine_version": "1"}
    client.put(WORKER, headers=headers(), json={**REGISTER, "info": info}).raise_for_status()
    client.post(WORKER + "/heartbeat", headers=headers(), json={"state": "idle"}).raise_for_status()
    run_id = start(client, {**ready, "environment_kind": "recorded", "target_id": None})
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers()).raise_for_status()
    progress = {"seq": 1, "status": "running", "step": "Reading in en with a dark theme"}
    client.post(path + "/progress", headers=headers(), json=progress).raise_for_status()
    key = client.get(path + "/questions", headers=headers()).json()["items"][0]["question_key"]
    url = path + f"/charts/{key}/1/bars"
    client.put(url, headers=headers(), json=CHART).raise_for_status()
    refused = client.put(url, headers=headers(), json={**CHART, "says": "echo: engine_version"})
    assert refused.status_code == 422 and refused.json()["error"]["code"] == "contains_token"


def test_resume_keeps_chart_and_duplicate_keys_across_pages(client, ready, session_factory, monkeypatch):
    with session_factory() as db:
        items = db.scalars(select(DatasetItem).order_by(DatasetItem.index)).all()
        items[0].input = "Ａ   question"
        items[1].disabled_at = utc_now_naive()
        items[2].input = {"question": " A\nquestion "}
        items[3].input = "A question"
        db.commit()
    run_id = start(client, {**ready, "asks": 1})
    path = WORKER + "/runs/" + run_id
    claim = client.post(path + "/claim", headers=headers()).json()
    assert claim["saved"] == []
    assert client.post(path + "/claim", headers=headers()).json() == claim
    engine = session_factory.kw["bind"]
    reads = []

    def observe(conn, cursor, statement, *args):
        if "dataset_items.expected_output" in statement:
            reads.append(statement)

    monkeypatch.setattr(runs, "question_key", lambda _: pytest.fail("Rebuilt the question index"))
    event.listen(engine, "before_cursor_execute", observe)
    try:
        first = client.get(path + "/questions?limit=1", headers=headers()).json()
        rest = client.get(path + f"/questions?after={first['next_after']}", headers=headers()).json()
    finally:
        event.remove(engine, "before_cursor_execute", observe)
    assert len(reads) == 2 and all("dataset_items.id IN" in sql for sql in reads)
    key = hashlib.sha256(b"A question").hexdigest()[:16]
    assert [r["question_key"] for r in first["items"] + rest["items"]][:3] == [
        key, key + "-2", key + "-3",
    ]
    assert len(rest["items"]) == 4 and rest["next_after"] is None
    chart = path + f"/charts/{key}/1/bars"
    saved = client.put(chart, headers=headers(), json=CHART).json()
    assert "chart_id" in saved
    assert client.put(chart, headers=headers(), json=CHART).json() == saved
    picture = {"Content-Type": "image/png", "X-Qym-Width": "1", "X-Qym-Height": "1"}
    client.put(chart + "/picture", headers={**headers(), **picture}, content=PNG).raise_for_status()
    pending = path + f"/charts/{key}-2/1/bars"
    client.put(pending, headers=headers(), json=CHART).raise_for_status()
    progress = {"status": "running", "seq": 20, "questions_done": 1, "charts_done": 1, "charts_total": 5}
    assert client.post(path + "/progress", headers=headers(), json=progress).status_code == 200
    new = headers("process-2")
    response = client.put(WORKER, headers=new, json=REGISTER)
    assert response.json()["resumable_run_id"] == run_id
    assert client.put(chart, headers=headers(), json=CHART).status_code == 409
    assert client.get(path + "/tokens", headers=new).status_code == 409
    assert client.post(path + "/claim", headers=new).json()["saved"] == [
        {"question_key": key, "ask": 1, "tool_key": "bars"}
    ]
    assert client.get(path + "/tokens", headers=headers()).status_code == 409
    lower = {**progress, "seq": 1, "charts_done": 0}
    declined = client.post(path + "/progress", headers=new, json=lower)
    assert declined.status_code == 422 and declined.json()["error"]["code"] == "counters_must_not_decrease"
    assert client.post(path + "/progress", headers=new, json={"seq": 1, "status": "running"}).is_success
    saved = client.get(PAGE + "/home", headers=MEMBER).json()["active"]["progress"]
    assert saved["questions_done"] == saved["charts_done"] == 1 and saved["charts_total"] == 5
    client.put(pending, headers=new, json=CHART).raise_for_status()
    client.put(pending + "/picture", headers={**new, **picture}, content=PNG).raise_for_status()
    saved = client.post(path + "/claim", headers=new).json()["saved"]
    assert [c["question_key"] for c in saved] == [key, key + "-2"]
    progress["questions_done"] = progress["charts_done"] = 2
    assert client.post(path + "/progress", headers=new, json={**progress, "seq": 2}).status_code == 200
    stale = {"seq": 1, "status": "failed"}
    assert client.post(path + "/progress", headers=new, json=stale).json()["status"] == "running"
    final = {**progress, "seq": 3, "status": "finished", "seconds_per_ask": 4.5}
    assert client.post(path + "/progress", headers=new, json=final).json()["status"] == "finished"
    assert client.get(PAGE + "/setup", headers=MEMBER).json()["speed"]["seconds_per_ask"] == 4.5
    history = client.get(PAGE + "/runs", headers=MEMBER).json()
    assert history["items"][0]["result"]["counts"]["good"] == 2
    assert client.get(PAGE + "/runs/1", headers=MEMBER).json()["id"] == run_id


@pytest.mark.parametrize("discovery", ["progress", "chart", "chart_after_upgrade"])
def test_new_tool_allows_one_question_recount(client, ready, session_factory, discovery):
    run_id = start(client, {**ready, "asks": 1})
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers()).raise_for_status()
    items = client.get(path + "/questions", headers=headers()).json()["items"]
    old = {"key": "old", "name": "Old"}
    new = {"key": "new", "name": "New"}

    def report(seq, **changes):
        body = {"status": "running", "seq": seq, **changes}
        return client.post(path + "/progress", headers=headers(), json=body)

    for item in items[:3]:
        client.put(path + f"/charts/{item['question_key']}/1/old", headers=headers(), json=CHART).raise_for_status()
    report(1, tools=[old], questions_done=3, charts_done=3, charts_total=6).raise_for_status()
    question = PAGE + f"/runs/{run_id}/questions/{items[0]['question_key']}"
    review = {"agree": True, "revision": client.get(question, headers=MEMBER).json()["revision"]}
    client.put(question + "/review", headers=MEMBER, json=review).raise_for_status()
    assert report(2, tools=[dict(old, version="2")], questions_done=1).status_code == 422
    if discovery == "chart_after_upgrade":
        with session_factory() as db:
            db.get(VizAgentRun, run_id).progress = {"questions_done": 3, "charts_done": 3, "charts_total": 6}
            db.commit()
    if discovery != "progress":
        url = path + f"/charts/{items[0]['question_key']}/1/new"
        client.put(url, headers=headers(), json=CHART).raise_for_status()
        # A report without a count must not consume the opportunity to recount.
        report(2, step="Reading").raise_for_status()
    tools = [new] if discovery == "progress" else []
    for lower in ({"charts_done": 2}, {"charts_total": 5}):
        denied = report(3, tools=tools, questions_done=1, **lower)
        assert denied.status_code == 422 and denied.json()["error"]["code"] == "counters_must_not_decrease"
    report(3, tools=tools, questions_done=1, charts_done=4, charts_total=12).raise_for_status()
    saved = client.get(PAGE + "/home", headers=MEMBER).json()["active"]
    assert saved["progress"]["questions_done"] == 1 and len(saved["tools"]) == 2
    assert client.get(question, headers=MEMBER).json()["people"]["mine"] is None
    stale = client.put(question + "/review", headers=MEMBER, json=review)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "question_changed"
    assert report(4, questions_done=0, tools=[new, old]).status_code == 422


def test_worker_gateway_eligibility_and_pin(client, ready, session_factory, monkeypatch):
    monkeypatch.setenv("QYM_ALLOW_PRIVATE_LLM_BASE_URLS", "false")
    monkeypatch.setattr("qym_platform.api.projects._validate_llm_base_url", lambda url, settings: url)
    url = "https://example.test"
    with session_factory() as db:
        for key, base, allowed in (("private", url, False), ("plain", "http://example.test", True),
                                   ("judge", url, True)):
            db.add(ProjectLlmConnection(
                project_id=PROJECT, id=key, name=key, llm_base_url=base,
                llm_api_key_encrypted=encrypt_llm_api_key(token_hex(20)),
                available_for_experiments=allowed,
            ))
        db.commit()
    page = PAGE + "/settings"
    assert [row["id"] for row in client.get(page, headers=OWNER).json()["connections"]] == ["judge"]
    for key in ("private", "plain", "judge"):
        values = {"judge": {"connection_id": key, "models": ["reader"]}}
        saved = client.post(page, headers=OWNER, json={"based_on": 0, "values": values})
        assert saved.status_code == (201 if key == "judge" else 422)
    with session_factory() as db:
        db.get(ProjectLlmConnection, "judge").available_for_experiments = False
        db.commit()
    assert client.get(WORKER + "/control", headers=headers()).json()["gateway"] is None
    assert not client.get(PAGE + "/setup", headers=MEMBER).json()["settings"]["judge_ready"]
    with session_factory() as db:
        db.get(ProjectLlmConnection, "judge").available_for_experiments = True
        db.commit()
    run_id = start(client, {**ready, "judge": True})
    endpoint = f"/v1/projects/{PROJECT}/llm-connections/judge"
    form = {"name": "Renamed", "llm_base_url": url, "llm_api_key": "__KEEP__", "llm_model": "reader"}
    client.put(endpoint, headers=OWNER, json=form).raise_for_status()
    for change in ({"llm_api_key": token_hex(20)}, {"llm_base_url": url + "/v2"},
                   {"available_for_experiments": False}):
        assert client.put(endpoint, headers=OWNER, json={**form, **change}).status_code == 409
    assert client.delete(endpoint, headers=OWNER).status_code == 409
    client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).raise_for_status()
    client.delete(endpoint, headers=OWNER).raise_for_status()


def test_key_choice_sign_in_rotation_and_secret_boundary(client, ready, session_factory, caplog):
    gateway = token_hex(20)
    with session_factory() as db:
        viewer = seed_user(db, db.get(Project, PROJECT), suffix="viewer", role=ProjectRole.VIEWER)
        viewer_headers = {"X-User-Email": viewer.email}
        db.add(ProjectLlmConnection(
            project_id=PROJECT, id="connection", name="Judge", llm_base_url="https://example.test",
            llm_api_key_encrypted=encrypt_llm_api_key(gateway),
        ))
        db.commit()
    value = {"judge": {"connection_id": "connection"}}
    save = {"based_on": 0, "values": value}
    assert client.post(PAGE + "/settings", headers=MEMBER, json=save).status_code == 403
    echoed = client.post(PAGE + "/settings", headers=OWNER, json={**save, "note": gateway})
    assert echoed.status_code == 422 and gateway not in echoed.text
    page = client.post(PAGE + "/settings", headers=OWNER, json=save)
    assert page.status_code == 201
    assert page.json()["current"]["changed_sections"] == ["judge"]
    assert client.post(PAGE + "/settings", headers=OWNER, json=save).status_code == 409
    bad = {"based_on": 1, "values": {"scoring": {"weights": {"title": 9}}}}
    assert client.post(PAGE + "/settings", headers=OWNER, json=bad).status_code == 422
    bad = {"based_on": 1, "values": {"drawing": {"theme": "unknown"}}}
    assert client.post(PAGE + "/settings", headers=OWNER, json=bad).status_code == 422
    assert not client.get(PAGE + "/setup", headers=MEMBER).json()["settings"]["judge_ready"]
    refused = client.post(PAGE + "/runs", headers=MEMBER, json={**ready, "judge": True})
    assert refused.json()["error"]["code"] == "no_judge_connection"
    value["judge"]["models"] = ["judge"]
    assert client.post(PAGE + "/settings", headers=OWNER, json={**save, "based_on": 1}).is_success
    assert client.get(PAGE + "/setup", headers=MEMBER).json()["settings"]["judge_ready"]
    run_id = start(client, {**ready, "judge": True})
    path = WORKER + "/runs/" + run_id
    other = headers(token=OTHER_TOKEN)
    assert client.get(WORKER + "/control", headers=other).json()["gateway"] is None
    assert client.post(path + "/claim", headers=other).status_code == 403
    assert client.post(path + "/claim", headers=headers()).json()["tokens"]["refresh_token"]["value"] == TOKENS["refresh_token"]
    assert client.get(path + "/tokens", headers=other).status_code == 403
    impostor = headers("other", OTHER_TOKEN)
    assert client.put(WORKER, headers=impostor, json=REGISTER).status_code == 403
    assert client.post(WORKER + "/heartbeat", headers=other, json={"state": "idle"}).status_code == 403
    assert not client.get(PAGE + "/worker", headers=OWNER).json()["key_mismatch"]
    wait = {"seq": 1, "status": "waiting_for_token", "token_needed": "refresh_token"}
    assert client.post(path + "/progress", headers=headers(), json=wait).status_code == 200
    assert client.get(PAGE + "/home", headers=MEMBER).json()["active"]["token_needed"] == "refresh_token"
    control = client.get(WORKER + "/control", headers=headers())
    assert control.json()["gateway"]["api_key"] == gateway
    old = control.json()["run"]["token_version"]
    cached = {**headers(), "If-None-Match": control.headers["etag"]}
    assert client.get(WORKER + "/control", headers=cached).status_code == 304
    updated = token_hex(20)
    endpoint = f"/api/projects/{PROJECT}/performance/targets/{ready['target_id']}/tokens/refresh_token"
    removal = client.delete(endpoint, headers=OWNER)
    assert removal.status_code == 409 and removal.json()["error"]["code"] == "target_busy"
    assert client.put(endpoint, headers=MEMBER, json={"token": updated}).is_success
    assert client.get(WORKER + "/control", headers=cached).json()["run"]["token_version"] == old + 1
    assert client.get(path + "/tokens", headers=headers()).json()["refresh_token"]["value"] == updated
    assert client.post(path + "/progress", headers=headers(), json={"seq": 2, "status": "running"}).is_success
    assert client.get(PAGE + "/runs", headers=MEMBER).json()["items"][0]["token_needed"] is None
    rotated = token_hex(20)
    change = {"value": rotated, "previous_version": old + 1}
    route = path + "/tokens/refresh_token"
    assert client.put(route, headers=other, json=change).status_code == 403
    for _ in range(2):
        assert client.put(route, headers=headers(), json=change).json()["version"] == old + 2
    stale = client.put(route, headers=headers(), json={**change, "value": updated})
    assert stale.status_code == 409
    public = [page.text, stale.text]
    for reader in (MEMBER, viewer_headers):
        version = client.get(PAGE + "/settings/versions/2", headers=reader)
        assert version.json()["values"]["judge"]["connection_id"] == "connection"
        assert "api_key" not in version.text
        public.append(version.text)
    for value in (gateway, rotated, RUNNER_TOKEN):
        response = client.post(path + "/progress", headers=headers(), json={**wait, "error": value})
        assert response.status_code == 422
        public.append(response.text)
    for suffix in ("/home", "/runs", "/worker", "/setup", "/settings", "/settings/versions/1"):
        response = client.get(PAGE + suffix, headers=OWNER)
        assert response.is_success
        public.append(response.text)
    for secret in (gateway, updated, rotated, RUNNER_TOKEN, *TOKENS.values()):
        assert secret not in "".join(public) and secret not in caplog.text
    key = client.get(path + "/questions", headers=headers()).json()["items"][0]["question_key"]
    client.put(path + f"/charts/{key}/1/bars", headers=headers(), json=CHART).raise_for_status()
    final = {"seq": 3, "status": "finished", "seconds_per_ask": 5, "seconds_per_chart": 24}
    client.post(path + "/progress", headers=headers(), json=final).raise_for_status()
    speed = client.get(PAGE + "/setup", headers=MEMBER).json()["speed"]
    assert speed == {"seconds_per_ask": 5, "seconds_per_reading": 8, "measured": True}


def test_stop_and_finish_states(client, ready, session_factory):
    def stop(run_id):
        return client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).json()["status"]

    assert stop(start(client, ready)) == "stopped"
    for state in ("running", "waiting_for_token"):
        run_id = start(client, ready)
        path = WORKER + "/runs/" + run_id
        client.post(path + "/claim", headers=headers())
        needed = "access_token" if state == "waiting_for_token" else None
        report = {"seq": 1, "status": state, "token_needed": needed}
        client.post(path + "/progress", headers=headers(), json=report).raise_for_status()
        assert client.get(PAGE + f"/runs/{run_id}", headers=MEMBER).json()["token_needed"] == needed
        assert stop(run_id) == stop(run_id) == "stopping"
        assert client.get(PAGE + f"/runs/{run_id}", headers=MEMBER).json()["token_needed"] is None
        response = client.post(path + "/progress", headers=headers(), json={"seq": 2, "status": "running"})
        assert response.json() == {"status": "stopping", "stop_requested": True}
        if state == "running":
            client.post(path + "/progress", headers=headers(), json={"seq": 3, "status": "stopped"})
        else:
            with session_factory() as db:
                old = utc_now_naive() - timedelta(seconds=121)
                run = db.get(VizAgentRun, run_id)
                run.last_report_at = run.requested_at = run.claimed_at = old
                db.get(VizAgentWorker, run.worker_id).last_heartbeat_at = old
                db.commit()
            assert client.get(PAGE + "/home", headers=MEMBER).json()["active"]["worker_silent"]
        assert stop(run_id) == "stopped"
    assert client.post(WORKER + "/heartbeat", headers=headers(), json={"state": "idle"}).status_code == 204
    run_id = start(client, ready)
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers())
    response = client.post(path + "/progress", headers=headers(), json={"seq": 1, "status": "finished"})
    assert response.json()["status"] == stop(run_id) == "failed"


def _chart_paths(client, ready):
    run_id = start(client, {**ready, "asks": 1})
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers()).raise_for_status()
    key = client.get(path + "/questions", headers=headers()).json()["items"][0]["question_key"]
    return path + f"/charts/{key}/1/bars", PAGE + f"/runs/{run_id}/questions/{key}"


def test_chart_links_and_site_details(client, ready):
    path, question = _chart_paths(client, ready)
    fields = {
        "chat_url": "https://insightor.test/chat/123", "trace_url": "http://trace.test/trace/1",
        "site_shows": "table", "site_note": "The site shows rows.",
        "drawn_with": {"renderer": "0.5.3", "theme": "1.2.0", "colours": "account"},
    }
    for key in ("chat_url", "trace_url"):
        bad = client.put(path, headers=headers(), json={**CHART, **fields, key: "javascript:alert(1)"})
        assert bad.status_code == 422
    client.put(path, headers=headers(), json={**CHART, **fields}).raise_for_status()
    chart = client.get(question, headers=MEMBER).json()["sides"][0]["charts"][0]
    assert {k: chart[k] for k in fields} == fields
    row = client.get(question.rsplit("/", 1)[0], headers=MEMBER).json()["items"][0]
    assert (row["chat_url"], row["trace_url"]) == (fields["chat_url"], fields["trace_url"])
    client.put(path, headers=headers(), json=CHART).raise_for_status()
    old = client.get(question, headers=MEMBER).json()["sides"][0]["charts"][0]
    assert all(old[k] is None for k in fields)


def _upload_template(client, data, digest=None):
    path = WORKER + "/page-templates/" + (digest or hashlib.sha256(data).hexdigest())
    return client.put(path, headers={**headers(), "Content-Type": "text/html"}, content=data)


def test_page_template_hash_and_tokens(client, ready):
    data = b"<html>{{qym-part:chart-data}}</html>"
    assert _upload_template(client, data, "0" * 64).status_code == 422
    for bad in (data * 2, b"{{qym-part:BAD}}", b"{{qym-part:data}", b"{{qym-part:}}"):
        assert _upload_template(client, bad).status_code == 422
    assert _upload_template(client, data).status_code == 204
    assert _upload_template(client, data).status_code == 204


def test_live_page_rebuilt_and_cleared_on_replacement(client, ready, session_factory):
    path, question = _chart_paths(client, ready)
    saved = client.put(path, headers=headers(), json=CHART).json()
    read = PAGE + f"/charts/{saved['chart_id']}/page"
    hostile = "<!--><script>x</script>-->"
    template = (
        "\ufeff" + hostile + "<html><head><title>T</title></head><body>"
        "{{qym-part:data}}\r\n{{qym-part:map}}</body></html>"
    ).encode()
    parts = {"data": ' ["{{qym-part:map}}","أ"] ', "map": r'{"name":"a\nb"}'}
    page = {"template": hashlib.sha256(template).hexdigest(), "parts": parts, "width": 736, "height": 496}
    missing = client.put(path + "/page", headers=headers(), json=page)
    assert missing.status_code == 409 and missing.json()["error"]["code"] == "template_missing"
    assert _upload_template(client, template).status_code == 204
    for bad in ({"data": "[]"}, {**parts, "extra": ""}):
        assert client.put(path + "/page", headers=headers(), json={**page, "parts": bad}).status_code == 422
    assert client.put(path + "/page", headers=headers(), json=page).status_code == 204
    client.put(path, headers=headers(), json=CHART).raise_for_status()
    chart = client.get(question, headers=MEMBER).json()["sides"][0]["charts"][0]
    assert chart["has_page"] and chart["page"] == {"width": 736, "height": 496}
    response = client.get(read, headers=MEMBER)
    policy = (
        "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; "
        "img-src data: blob:; font-src data:; worker-src blob:; child-src blob:; "
        "connect-src data: blob:; base-uri 'none'; form-action 'none'"
    )
    meta = f'<meta http-equiv="Content-Security-Policy" content="{policy}">'
    expected = (
        f'<!doctype html><html><head><meta charset="utf-8">{meta}{hostile}'
        f'<html><head><title>T</title></head><body>{parts["data"]}\r\n{parts["map"]}</body></html>'
    )
    assert response.status_code == 200
    assert response.content == expected.encode()
    etag = f'"{hashlib.sha256(response.content).hexdigest()}"'
    conditional = {**MEMBER, "If-None-Match": etag}
    cached = client.get(read, headers=conditional)
    assert cached.status_code == 304 and not cached.content
    for result in (response, cached):
        assert result.headers["ETag"] == etag
        assert result.headers["Cache-Control"] == "private, no-cache"
        assert result.headers["Content-Security-Policy"] == policy + "; sandbox allow-scripts"
        assert result.headers["X-Content-Type-Options"] == "nosniff"

    with session_factory() as db:
        dataset = db.scalar(select(Dataset))
        dataset.access_mode = "restricted"
        db.commit()
        denied = client.get(read, headers=conditional)
        assert denied.status_code == 404 and denied.json()["error"]["code"] == "page_not_found"
        dataset.access_mode = "project"
        db.commit()

    client.put(path, headers=headers(), json={**CHART, "title": "Changed"}).raise_for_status()
    assert client.get(read, headers=MEMBER).status_code == 404
    chart = client.get(question, headers=MEMBER).json()["sides"][0]["charts"][0]
    assert not chart["has_page"] and chart["page"] is None


def test_langfuse_address(client, ready):
    def save(url, version=0):
        values = {"links": {"langfuse_url": url}}
        return client.post(PAGE + "/settings", headers=OWNER, json={"based_on": version, "values": values})

    assert save("javascript:alert(1)").status_code == 422
    current = save(" https://traces.test/// ").json()["current"]
    assert current["values"]["links"]["langfuse_url"] == "https://traces.test"
    assert save("", 1).json()["current"]["values"]["links"]["langfuse_url"] is None


def test_picture_content_upsert_and_retention(client, ready, session_factory, monkeypatch):
    run_id = start(client, {**ready, "asks": 1})
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers())
    key = client.get(path + "/questions", headers=headers()).json()["items"][0]["question_key"]
    url = path + f"/charts/{key}/1/bars"
    chart_id = client.put(url, headers=headers(), json=CHART).json()["chart_id"]
    png = PNG
    upload = url + "/picture"
    h = {**headers(), "Content-Type": "image/png", "X-Qym-Width": "1", "X-Qym-Height": "1"}
    assert client.put(upload, headers=h, content=png[:33]).status_code == 422
    assert client.put(upload, headers={**h, "X-Qym-Height": "2"}, content=png).status_code == 422
    assert client.put(upload, headers={**h, "Content-Type": "image/webp"}, content=png).status_code == 422
    monkeypatch.setenv("QYM_VIZ_AGENT_PICTURE_MAX_BYTES", str(len(png)))
    ingest_settings.cache_clear()
    assert client.put(upload, headers=h, content=png + b"x").status_code == 413
    assert client.put(upload, headers=h, content=png).status_code == 204
    picture = PAGE + f"/charts/{chart_id}/picture"
    response = client.get(picture, headers=MEMBER)
    assert response.content == png
    detail_path = PAGE + f"/runs/{run_id}/questions/{key}"
    detail = client.get(detail_path, headers=MEMBER).json()
    original = detail["sides"][0]["charts"][0]["picture"]["url"]
    assert original.endswith(hashlib.sha256(png).hexdigest())
    assert client.get(picture, headers={**MEMBER, "If-None-Match": response.headers["etag"]}).status_code == 304
    webp = base64.b64decode("UklGRhoAAABXRUJQVlA4TA0AAAAvAAAAEAcQERGIiP4HAA==")
    assert client.put(upload, headers={**h, "Content-Type": "image/webp"}, content=webp).status_code == 204
    assert client.get(picture, headers=MEMBER).content == webp
    detail = client.get(detail_path, headers=MEMBER).json()
    replacement = detail["sides"][0]["charts"][0]["picture"]["url"]
    assert replacement != original and client.get(replacement, headers=MEMBER).content == webp
    review = {"agree": True, "revision": detail["revision"]}
    client.put(detail_path + "/review", headers=MEMBER, json=review).raise_for_status()
    client.put(url, headers=headers(), json=CHART).raise_for_status()
    retry = client.get(detail_path, headers=MEMBER).json()
    assert retry["people"]["mine"]["agree"] and retry["revision"] == detail["revision"]
    assert client.get(picture, headers=MEMBER).content == webp
    missing = {**CHART, "delivered": False, "state": "wrong", "passed": False}
    client.put(url, headers=headers(), json=missing).raise_for_status()
    assert client.post(path + "/claim", headers=headers()).json()["saved"] == [
        {"question_key": key, "ask": 1, "tool_key": "bars"}
    ]
    stale = client.put(detail_path + "/review", headers=MEMBER, json=review)
    assert stale.status_code == 409 and stale.json()["error"]["code"] == "question_changed"
    assert "The result changed. Look at it again before you review it." in stale.text
    changed = client.get(detail_path, headers=MEMBER).json()
    assert changed["people"]["mine"] is None and changed["revision"] != detail["revision"]
    assert client.get(picture, headers=MEMBER).status_code == 404
    assert client.put(upload, headers=h, content=png).status_code == 404
    client.put(url, headers=headers(), json=CHART).raise_for_status()
    client.put(upload, headers=h, content=png).raise_for_status()
    client.post(path + "/progress", headers=headers(), json={"seq": 1, "status": "finished"})
    assert client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).json()["status"] == "finished"
    monkeypatch.setenv("QYM_VIZ_AGENT_PICTURE_RETENTION_DAYS", "1")
    runs.purge_viz_agent(session_factory, now=utc_now_naive() + timedelta(days=2))
    with session_factory() as db:
        assert db.get(VizAgentPicture, chart_id) is None
        assert db.get(VizAgentChart, chart_id)
    runs.purge_viz_agent(session_factory, now=utc_now_naive() + timedelta(days=731))
    with session_factory() as db:
        assert not db.get(VizAgentRun, run_id)
        assert not db.get(VizAgentChart, chart_id)
    client.put(WORKER, headers=headers("replacement"), json=REGISTER).raise_for_status()
    next_id = start(client, ready)
    with session_factory() as db:
        assert db.get(VizAgentRun, next_id).number == 2
    assert client.get(PAGE + "/runs/1", headers=MEMBER).status_code == 404


def test_start_checks_target_worker_dataset_and_area_switches(client, ready, session_factory, monkeypatch):
    def refused(code, **changes):
        response = client.post(PAGE + "/runs", headers=MEMBER, json={**ready, **changes})
        assert response.status_code == 409 and response.json()["error"]["code"] == code

    setup = client.get(PAGE + "/setup", headers=MEMBER).json()
    assert setup["settings"]["models"] == [] and not setup["settings"]["judge_ready"]
    assert setup["speed"] == {"seconds_per_ask": 30, "seconds_per_reading": 15, "measured": False}
    refused("no_judge_connection", judge=True)
    models = {"values": {"judge": {"models": ["judge"]}}, "based_on": 0}
    assert client.post(PAGE + "/settings", headers=OWNER, json=models).is_success
    refused("no_judge_connection", judge=True)
    refused("dataset_not_published", dataset_version_id="missing")
    refused("environment_no_sign_in", target_id=None)
    with session_factory() as db:
        worker = db.scalar(select(VizAgentWorker))
        worker.info = {**worker.info, "recorded_questions": 0}
        target = db.get(PerformanceTarget, ready["target_id"])
        target.is_production = True
        db.commit()
    refused("recorded_not_available", environment_kind="recorded", target_id=None)
    assert client.post(PAGE + "/runs", headers=MEMBER,
                       json={**ready, "confirm_production": True}).status_code == 403
    assert client.post(PAGE + "/runs", headers=OWNER, json=ready).status_code == 409
    with session_factory() as db:
        target = db.get(PerformanceTarget, ready["target_id"])
        target.is_production = False
        seed_run(db, db.get(Project, PROJECT), db.scalar(select(PerformanceRunner)),
                 target, now=utc_now_naive())
        db.commit()
    refused("load_test_running")
    monkeypatch.setenv("QYM_PERFORMANCE_ENABLED", "false")
    assert [env["kind"] for env in client.get(PAGE + "/setup", headers=MEMBER).json()["environments"]] == ["recorded"]
    refused("environment_no_sign_in")
    with session_factory() as db:
        db.scalar(select(VizAgentWorker)).last_heartbeat_at = utc_now_naive() - timedelta(minutes=5)
        db.commit()
    refused("worker_not_connected")
    client.put(PAGE + "/worker/key", headers=OWNER, json={"api_key_id": None})
    refused("no_worker_key")
    assert client.get("/v1/me", headers=MEMBER).json()["projects"][0]["viz_agent_enabled"]
    monkeypatch.setenv("QYM_VIZ_AGENT_ENABLED", "false")
    assert not client.get("/v1/me", headers=MEMBER).json()["projects"][0]["viz_agent_enabled"]
    assert not client.get("/v1/projects/by-slug/" + PROJECT, headers=MEMBER).json()["viz_agent_enabled"]
    ingest_settings.cache_clear()
    for path, auth in [(PAGE + "/home", MEMBER), (WORKER + "/control", headers())]:
        response = client.get(path, headers=auth)
        assert response.status_code == 404 and response.json()["detail"] == "Viz agent is switched off"


@pytest.mark.parametrize("backend", ["sqlite", "postgres"])
def test_two_starts_create_one_run_and_one_first_version(tmp_path, monkeypatch, backend, request):
    use_encryption_key(monkeypatch)
    if backend == "postgres":
        engine = request.getfixturevalue("postgres_engine")
    else:
        engine = create_engine(f"sqlite:///{tmp_path / 'starts.db'}")
        Base.metadata.create_all(engine)
    factory = sessionmaker(bind=engine, autoflush=False)
    now = utc_now_naive()
    with factory() as db:
        rows = seed_performance(db)
        db.add(VizAgentWorker(
            project_id=PROJECT, name="Charts", key="worker", worker_key_id=rows.api_key.id,
            info={"registered_key_id": rows.api_key.id, "recorded_questions": 1},
            instance_id="first", registered_at=now, last_heartbeat_at=now,
        ))
        body = runs.StartRun(environment_kind="recorded", dataset_version_id=rows.version.id,
                             asks=1, judge=False, readings=1)
        user_id = rows.member.id
        db.commit()
    barrier = Barrier(2)

    def queue(_):
        with factory() as db:
            project = db.get(Project, PROJECT)
            barrier.wait()
            try:
                runs.start(db, project, user_id, Access(True, False, False), body, now)
                db.commit()
            except PerformanceError as exc:
                return exc.code
            return "queued"

    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            assert sorted(pool.map(queue, range(2))) == ["queued", "run_active"]
        with factory() as db:
            assert len(db.scalars(select(VizAgentRun)).all()) == 1
            assert len(db.scalars(select(VizAgentSettings)).all()) == 1
            assert db.scalar(select(VizAgentWorker)).info["last_run_number"] == 1
    finally:
        engine.dispose()


def test_replacement_acknowledges_stop_and_pinned_settings(client, ready, session_factory):
    run_id = start(client, ready)
    # Simulate a version and a frozen run saved before the chat column width changed.
    with session_factory.begin() as db:
        saved = db.scalar(select(VizAgentSettings).filter_by(project_id=PROJECT, version=1))
        assert saved.values["drawing"]["width"] == 736
        legacy = {**saved.values, "drawing": {**saved.values["drawing"], "width": 702}}
        del legacy["drawing"]["theme"]
        del legacy["links"]
        saved.values = legacy
        db.get(VizAgentRun, run_id).settings = legacy
    current = client.get(PAGE + "/settings", headers=OWNER).json()["current"]
    assert current["values"]["drawing"]["theme"] == "account"
    assert current["values"]["drawing"]["width"] == 736
    assert current["changed_sections"] == []
    pinned = client.get(PAGE + "/settings/versions/1?run=1", headers=MEMBER).json()
    assert pinned["values"]["drawing"]["width"] == 702
    assert client.get(PAGE + f"/runs/{run_id}", headers=MEMBER).json()["chart_theme"] == "account"
    path = WORKER + "/runs/" + run_id
    assert client.post(path + "/claim", headers=headers()).is_success
    body = {"values": {"asking": {"asks": 5}, "drawing": {"theme": "gold", "width": 800}}, "based_on": 1}
    page = client.post(PAGE + "/settings", headers=OWNER, json=body).json()
    assert page["running_version"] == 1 and page["current"]["version"] == 2
    assert page["current"]["changed_sections"] == ["drawing", "asking"]
    hidden = {"values": {"answers": {"contract": {"api_key": token_hex(24)}}}, "based_on": 2}
    assert client.post(PAGE + "/settings", headers=OWNER, json=hidden).status_code == 422
    assert client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).json()["status"] == "stopping"
    new = headers("replacement")
    assert client.put(WORKER, headers=new, json=REGISTER).json()["resumable_run_id"] == run_id
    control = client.get(WORKER + "/control", headers=new).json()
    assert control["settings"]["version"] == 1 and control["run"]["stop_requested"]
    assert control["settings"]["values"]["drawing"]["theme"] == "account"
    assert control["settings"]["values"]["drawing"]["width"] == 702
    claim = client.post(path + "/claim", headers=new).json()
    assert claim["tokens"] == {"refresh_token": None, "access_token": None}
    assert claim["run"]["settings"]["asking"]["asks"] == 3
    assert claim["run"]["settings"]["drawing"]["theme"] == "account"
    assert claim["run"]["settings"]["drawing"]["width"] == 702
    assert client.get(path + "/tokens", headers=new).status_code == 409
    rotation = {"previous_version": 1, "value": token_hex(20)}
    denied = client.put(path + "/tokens/refresh_token", headers=new, json=rotation)
    assert denied.status_code == 409 and denied.json()["error"]["code"] == "stop_requested"
    done = client.post(path + "/progress", headers=new, json={"seq": 1, "status": "stopped"})
    assert done.json()["status"] == "stopped"
    latest = client.get(WORKER + "/control", headers=new).json()["settings"]
    assert latest["version"] == 2 and latest["values"]["drawing"]["theme"] == "gold"
    assert latest["values"]["drawing"]["width"] == 800


def test_new_worker_name_requires_stale_registration_and_no_active_run(client, ready, session_factory):
    renamed = WORKER.removesuffix("charts") + "renamed"
    new = headers("next")
    assert client.put(renamed, headers=new, json=REGISTER).status_code == 409
    run_id = start(client, ready)
    with session_factory() as db:
        db.scalar(select(VizAgentWorker)).last_heartbeat_at = utc_now_naive() - timedelta(seconds=121)
        db.commit()
    assert client.put(renamed, headers=new, json=REGISTER).status_code == 409
    assert client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).is_success
    assert client.put(renamed, headers=new, json=REGISTER).json()["key"] == "renamed"
    assert client.get(WORKER + "/control", headers=headers()).status_code == 404


def test_only_the_claiming_instance_can_keep_a_run_alive(client, ready, session_factory):
    run_id = start(client, ready)
    path = WORKER + "/runs/" + run_id
    assert client.post(path + "/claim", headers=headers()).is_success
    with session_factory() as db:
        run = db.get(VizAgentRun, run_id)
        run.last_report_at = run.claimed_at = run.requested_at = utc_now_naive() - timedelta(seconds=121)
        db.commit()
    beat = {"state": "working", "run_id": run_id}
    for state, current, silent in (("idle", run_id, True), ("waiting", "other", True),
                                   ("working", run_id, False)):
        body = {"state": state, "run_id": current}
        assert client.post(WORKER + "/heartbeat", headers=headers(), json=body).is_success
        assert client.get(PAGE + "/home", headers=MEMBER).json()["active"]["worker_silent"] is silent
    new = headers("replacement")
    assert client.put(WORKER, headers=new, json=REGISTER).is_success
    assert not client.get(PAGE + "/home", headers=MEMBER).json()["active"]["worker_silent"]
    with session_factory() as db:
        db.get(VizAgentRun, run_id).last_report_at = utc_now_naive() - timedelta(seconds=121)
        db.commit()
    assert client.post(WORKER + "/heartbeat", headers=new, json=beat).is_success
    assert client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).json()["status"] == "stopped"


def test_setup_and_worker_count_only_usable_questions(client, ready, session_factory, monkeypatch):
    monkeypatch.setattr(runs, "MAX_QUESTIONS", 2)
    with session_factory() as db:
        rows = db.scalars(select(DatasetItem).order_by(DatasetItem.index)).all()
        for row, value in zip(rows, [" ", {}, " A ", {"question": 4}, {"question": " B "}, "C"]):
            row.input = value
        db.commit()
    refused = client.post(PAGE + "/runs", headers=MEMBER, json=ready)
    assert refused.json()["error"]["code"] == "too_many_questions"
    with session_factory() as db:
        db.scalar(select(DatasetItem).order_by(DatasetItem.index.desc())).disabled_at = utc_now_naive()
        # Simulate a newly published revision after changing the seeded inputs.
        db.get(DatasetVersion, ready["dataset_version_id"]).updated_at = utc_now_naive()
        db.commit()
    version = client.get(PAGE + "/setup", headers=MEMBER).json()["datasets"][0]["versions"][0]
    assert version["questions"] == 2
    run_id = start(client, ready)
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers()).raise_for_status()
    questions = client.get(path + "/questions", headers=headers()).json()
    assert [q["question"] for q in questions["items"]] == ["A", "B"]
    assert client.get(PAGE + "/home", headers=MEMBER).json()["active"]["questions_total"] == 2


@pytest.mark.parametrize("field", ["auth_server", "refresh_cookie_name"])
def test_sign_in_route_is_frozen_and_checked_before_token_access(client, ready, session_factory, field):
    route = {"auth_server": "https://login.example.test", "refresh_cookie_name": "custom"}
    with session_factory() as db:
        target = db.get(PerformanceTarget, ready["target_id"])
        target.settings = route
        db.commit()
    path = WORKER + "/runs/" + start(client, ready)
    claim = client.post(path + "/claim", headers=headers()).json()
    assert route.items() <= claim["run"]["environment"].items()
    with session_factory() as db:
        db.get(PerformanceTarget, ready["target_id"]).settings = {**route, field: None}
        db.commit()
    assert client.get(path + "/tokens", headers=headers()).status_code == 403
    rotation = {"value": token_hex(20), "previous_version": 1}
    assert client.put(path + "/tokens/refresh_token", headers=headers(), json=rotation).status_code == 403


def test_viz_run_blocks_load_test_and_sign_in_removal(client, ready, session_factory):
    with session_factory() as db:
        db.scalar(select(PerformanceRunner)).last_heartbeat_at = utc_now_naive()
        db.commit()
    run_id = start(client, ready)
    root = f"/api/projects/{PROJECT}/performance"
    plan = {"baseline_users": 5, "max_users": 20, "step_users": 10, "hold_seconds": 450,
            "limit_ms": 180000, "max_error_rate_pct": 10, "timeout_seconds": 540}
    body = {"target_id": ready["target_id"], "dataset_version_id": ready["dataset_version_id"],
            "test_type": "breakpoint", "mix": {"simple": 50, "medium": 35, "complex": 15}, "plan": plan}
    blocked = client.post(root + "/runs", headers=MEMBER, json=body)
    assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "target_busy"
    target = root + "/targets/" + ready["target_id"]
    with session_factory() as db:
        original = db.get(PerformanceTarget, ready["target_id"])
        current = {"name": original.name, "base_url": original.base_url, "is_production": False}
    for change in ({"chat_path": "/another"}, {"is_production": True}):
        blocked = client.put(target, headers=OWNER, json={**current, **change})
        assert blocked.status_code == 409 and blocked.json()["error"]["code"] == "target_busy"
    change = {"name": "Other", "base_url": "https://other.test", "is_production": False}
    assert client.put(target, headers=OWNER, json=change).status_code == 409
    assert client.delete(target, headers=OWNER).status_code == 409
    assert client.post(PAGE + f"/runs/{run_id}/stop", headers=MEMBER).is_success
    client.post(root + "/runs", headers=MEMBER, json=body).raise_for_status()


def test_maintenance_stops_disabled_runs_and_releases_the_target(client, ready, session_factory, monkeypatch):
    run_id = start(client, ready)
    client.post(WORKER + f"/runs/{run_id}/claim", headers=headers()).raise_for_status()
    monkeypatch.setenv("QYM_VIZ_AGENT_ENABLED", "false")
    now = utc_now_naive()
    runs.purge_viz_agent(session_factory, now=now)
    with session_factory() as db:
        run = db.get(VizAgentRun, run_id)
        assert run.status == "stopped" and run.finished_at == now
        assert run.status_reason == "viz_agent_disabled" and run.error
    url = f"/api/projects/{PROJECT}/performance/targets/{ready['target_id']}/tokens/refresh_token"
    client.delete(url, headers=OWNER).raise_for_status()


def test_setup_reuses_published_counts_and_returns_asking_settings(client, ready, session_factory):
    values = {"asking": {"parallel": 4, "pause_s": 1.5}}
    client.post(PAGE + "/settings", headers=OWNER, json={"values": values, "based_on": 0}).raise_for_status()
    engine = session_factory.kw["bind"]
    reads = []

    def observe(conn, cursor, statement, *args):
        if "dataset_items.input" in statement:
            reads.append(statement)

    event.listen(engine, "before_cursor_execute", observe)
    try:
        setup = client.get(PAGE + "/setup", headers=MEMBER).json()
        assert setup["settings"]["ask_parallel"] == 4 and setup["settings"]["ask_pause_s"] == 1.5
        assert setup["datasets"][0]["versions"][0]["questions"] and not reads
    finally:
        event.remove(engine, "before_cursor_execute", observe)


def test_token_rotation_reads_the_locked_version(client, ready, session_factory):
    run_id = start(client, ready)
    with session_factory() as db:
        run = db.get(VizAgentRun, run_id)
        target = db.get(PerformanceTarget, ready["target_id"])
        token = next(t for t in target.tokens if t.name == "refresh_token")
        prior = token.version
        db.execute(update(PerformanceTargetToken).where(
            PerformanceTargetToken.target_id == target.id,
            PerformanceTargetToken.name == token.name,
        ).values(version=prior + 1).execution_options(synchronize_session=False))
        assert token.version == prior
        with pytest.raises(PerformanceError) as conflict:
            runs.rotate_token(db, run, token.name, token_hex(20), prior, utc_now_naive())
        assert conflict.value.code == "token_version_conflict" and token.version == prior + 1


def test_dataset_permissions_follow_the_pinned_dataset(client, ready, session_factory):
    run_id = start(client, ready)
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers()).raise_for_status()
    key = client.get(path + "/questions", headers=headers()).json()["items"][0]["question_key"]
    url = path + f"/charts/{key}/1/bars"
    chart_id = client.put(url, headers=headers(), json=CHART).json()["chart_id"]
    with session_factory() as db:
        dataset = db.scalar(select(Dataset))
        dataset.access_mode = "restricted"
        db.add(VizAgentPicture(chart_id=chart_id, content_type="image/png", byte_size=3,
                               image=b"png", width=1, height=1, sha256="a" * 64))
        db.commit()
    assert client.get(path + "/questions", headers=headers()).status_code == 403
    assert client.post(path + "/claim", headers=headers()).status_code == 403
    assert client.get(PAGE + "/home", headers=MEMBER).json()["active"] is None
    setup = client.get(PAGE + "/setup", headers=MEMBER).json()
    assert setup["busy"] and setup["active_run"] is None
    assert client.get(PAGE + "/setup", headers=OWNER).json()["active_run"]["id"] == run_id
    assert client.get(PAGE + "/runs", headers=MEMBER).json()["total"] == 0
    run = PAGE + "/runs/" + run_id
    question = run + "/questions/" + key
    picture = PAGE + f"/charts/{chart_id}/picture"
    for route in (run, run + "/questions", question, run + "/export.csv", picture):
        assert client.get(route, headers=MEMBER).status_code == 404
        assert client.get(route, headers=OWNER).is_success
    review = {"agree": True, "revision": "hidden"}
    assert client.put(question + "/review", headers=MEMBER, json=review).status_code == 404
    client.post(path + "/progress", headers=headers(), json={"status": "finished", "seq": 1}).raise_for_status()
    assert client.get(PAGE + "/compare/options", headers=MEMBER).json() == []
    pair = {"a": run_id + ":bars", "b": run_id + ":bars"}
    for route in ("/compare", "/compare/questions/" + key):
        assert client.get(PAGE + route, headers=MEMBER, params=pair).status_code == 404
    with session_factory() as db:
        dataset = db.scalar(select(Dataset))
        db.add(DatasetGrant(dataset_id=dataset.id, user_id="performance-user-member-1", level="view"))
        db.commit()
    assert client.get(question, headers=MEMBER).is_success
    with session_factory() as db:
        db.scalar(select(Dataset)).private_test_set = True
        db.commit()
    for user in (MEMBER, OWNER):
        assert client.get(question, headers=user).status_code == 404
        assert client.get(picture, headers=user).status_code == 404
    admin = {"X-User-Email": "owner@example.test"}
    assert client.get(question, headers=admin).is_success
    with session_factory() as db:
        db.get(VizAgentRun, run_id).dataset_id = None
        db.commit()
    assert client.get(question, headers=MEMBER).status_code == 404
    with session_factory() as db:
        db.get(VizAgentRun, run_id).dataset_version_id = None
        db.commit()
    assert client.get(question, headers=MEMBER).status_code == 404


def test_project_deletion_preview_includes_all_viz_agent_records(client, ready, session_factory):
    run_id = start(client, ready)
    path = WORKER + "/runs/" + run_id
    client.post(path + "/claim", headers=headers()).raise_for_status()
    key = client.get(path + "/questions", headers=headers()).json()["items"][0]["question_key"]
    chart = client.put(path + f"/charts/{key}/1/bars", headers=headers(), json=CHART).json()["chart_id"]
    client.post(path + "/progress", headers=headers(), json={"seq": 1, "status": "finished"}).raise_for_status()
    question = PAGE + f"/runs/{run_id}/questions/{key}"
    review = {"agree": True, "revision": client.get(question, headers=MEMBER).json()["revision"]}
    client.put(question + "/review", headers=MEMBER, json=review).raise_for_status()
    with session_factory() as db:
        db.add(VizAgentPicture(chart_id=chart, content_type="image/png", byte_size=3,
                               image=b"png", width=1, height=1, sha256="a" * 64))
        db.commit()
    admin = {"X-User-Email": "owner@example.test"}
    preview = client.get(f"/v1/admin/projects/{PROJECT}/deletion", headers=admin).json()["counts"]
    for kind in ("workers", "settings", "runs", "charts", "pictures", "reviews"):
        assert preview["viz_agent_" + kind] == 1
    other = client.get("/v1/admin/projects/p/deletion", headers=admin).json()["counts"]
    assert all(count == 0 for name, count in other.items() if name.startswith("viz_agent_"))
