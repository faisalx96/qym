"""Results, reviews and comparisons through the project page routes."""

from __future__ import annotations

import base64
import csv
import hashlib
import html
import io
import re
from datetime import datetime

import pytest
from sqlalchemy import event, select, update
from sqlalchemy.orm import sessionmaker

from _performance_support import seed_project, seed_target, seed_user, use_encryption_key
from qym_platform.db.models import (
    Dataset,
    Project,
    ProjectRole,
    VizAgentChart as Chart,
    VizAgentPicture as Picture,
    VizAgentRun as Run,
    VizAgentWorker as Worker,
)
from qym_platform.services import viz_agent_report, viz_agent_results as results

BASE = "/api/projects/performance-project-1/viz-agent"
RUN = BASE + "/runs/2"
REPORT = RUN + "/report"
QUESTIONS = RUN + "/questions"
COMPARE = BASE + "/compare"
MEMBER = {"X-User-Email": "performance-user-1@example.test"}
VIEWER = {"X-User-Email": "performance-user-view@example.test"}
MANAGER = {"X-User-Email": "performance-user-owner-1@example.test"}
OUTSIDER = {"X-User-Email": "performance-user-out@example.test"}
OLD = {"key": "old", "name": "Old charts", "version": "1"}
NEW = {"key": "new", "name": "New charts", "version": "2"}
NOW = datetime(2026, 12, 10, 12)
Q1 = "كم مَبِــيعَات اليوم؟"
Q2 = "Sales by day"


def _run(db, project, number, tools, **changes):
    values = dict(
        id=f"run-{number}", number=number, name=f"Run {number}", project_id=project.id,
        status="finished", environment_kind="recorded", environment={"name": "Saved"},
        dataset_name="Questions", dataset_version="1", questions_total=3, asks=1,
        judge_enabled=True, readings=1, settings_version=1, tools=tools,
        requested_at=NOW, finished_at=NOW, settings={"scoring": {"better_by": 9}},
    )
    run = Run(**{**values, **changes})
    db.add(run)
    db.flush()
    return run


def _chart(db, run, seq, tool, text, score, **changes):
    values = dict(
        run_id=run.id, seq=seq, item_id=str(seq), question_key=f"q{seq}", ask=1,
        tool_key=tool["key"], tool_version=tool["version"], question=text,
        delivered=True, state="good", score=score, passed=True, chart_type="line",
        says="No problem found.", rows_hash="a" * 64,
    )
    chart = Chart(**{**values, **changes})
    db.add(chart)
    return chart


@pytest.fixture
def session_factory(database):
    return sessionmaker(bind=database, autoflush=False)


@pytest.fixture(autouse=True)
def seeded(session_factory, monkeypatch):
    monkeypatch.setenv("QYM_AUTH_MODE", "proxy_headers")
    monkeypatch.setenv("QYM_VIZ_AGENT_ENABLED", "true")
    with session_factory() as db:
        _, project = seed_project(db)
        seed_user(db, project)
        seed_user(db, project, suffix="view", role=ProjectRole.VIEWER)
        seed_user(db, suffix="out")
        db.add(Worker(
            project_id=project.id, key="worker", name="Worker",
            defaults={"chart_types": [{"key": "line", "label": "Trend line"}]},
        ))
        before = _run(db, project, 1, [NEW])
        _chart(db, before, 1, NEW, Q1, 0.95)
        _chart(db, before, 2, NEW, Q2, 0.7)
        _chart(db, before, 4, NEW, "Earlier only", 0.8)
        after = _run(
            db, project, 2, [OLD, NEW], asks=3, readings=3, dataset_name="New set",
            environment_kind="chat", environment={"name": "Test"}, settings_version=2,
            settings={"scoring": {"better_by": 12}},
        )
        for n in (1, 2, 3):
            _chart(db, after, 1, OLD, Q1, 0.95, ask=n)
            _chart(
                db, after, 1, NEW, Q1, 0.4, ask=n, state="wrong", passed=False,
                chart_type="line" if n < 3 else None, chart_type_raw="custom" if n == 3 else None,
                group="sales_by_day", asked_type="horizontal_bar", says="Wrong axis.",
                marks=[{"kind": "cut", "n": 1, "text": "Cut", "box": None, "severity": "error"}],
                rows_hash="b" * 64,
            )
            _chart(db, after, 2, OLD, Q2, 0.6, ask=n, chart_type="horizontal_bar")
            _chart(db, after, 2, NEW, Q2, 0.8, ask=n, chart_type="bar")
        _chart(
            db, after, 3, OLD, "=1+1", None,
            state="not_judged", passed=None, says="@note", title="-sum",
        )
        _, other = seed_project(db, "2")
        _run(db, other, 10, [OLD])
        db.commit()


def test_summary_groups_a_page_without_judge_data(session_factory):
    with session_factory() as db:
        _, project = seed_project(db, "many")
        runs = [_run(db, project, n, [NEW]) for n in range(100, 150)]
        for r in runs:
            _chart(db, r, 1, NEW, Q1, 0.9)
        db.flush()
        sql = []
        event.listen(db.connection(), "before_cursor_execute", lambda c, cur, stmt, *args: sql.append(stmt))
        page = results.run_results(db, runs)
        assert len(sql) == 1
        assert "judge" not in sql[0] and "marks" not in sql[0] and "picture" not in sql[0]
        assert len(page) == 50
        assert all(result["counts"]["good"] == 1 for result, _ in page.values())


def test_history_reuses_terminal_scores_but_refreshes_reviews(client, session_factory):
    history = BASE + "/runs"
    first = client.get(history, headers=MEMBER).json()["items"]
    assert first[0]["people"]["reviewed"] == 0
    question = QUESTIONS + "/q1"
    revision = client.get(question, headers=MEMBER).json()["revision"]
    client.put(question + "/review", headers=MEMBER, json={"agree": True, "revision": revision}).raise_for_status()
    engine = session_factory.kw["bind"]
    reads = []

    def observe(conn, cursor, statement, *args):
        if "viz_agent_charts" in statement:
            reads.append(statement)

    event.listen(engine, "before_cursor_execute", observe)
    try:
        page = client.get(history, headers=MEMBER).json()["items"]
        assert not reads
        assert [r["result"] for r in page] == [r["result"] for r in first]
        assert page[0]["people"] == {"reviewed": 1, "agree": 1}
        with session_factory() as db:
            run = db.get(Run, "run-2")
            run.status, run.finished_at, run.progress = "running", None, {"questions_done": 2}
            db.commit()
        active = client.get(history, headers=MEMBER).json()["items"][0]
        assert len(reads) == 1 and active["progress"]["questions_done"] == 2
        assert active["result"]["total"] == 2
    finally:
        event.remove(engine, "before_cursor_execute", observe)


def test_run_detail_and_filtered_totals(client):
    run = client.get(RUN, headers=VIEWER).json()
    assert run["id"] == "run-2"
    assert not run["can"]["review"]
    assert run["compare_with"] == {"run_id": "run-1", "number": 1, "a": "new", "b": "new"}
    assert run["result"]["counts"] == {
        "a_better": 1, "b_better": 1, "both_bad": 0, "both_good": 0, "not_comparable": 1
    }
    assert run["steady"] == [
        {"tool": "old", "same": 2, "total": 2}, {"tool": "new", "same": 1, "total": 2}
    ]
    assert run["not_steady"] == 1
    assert run["faults"] == [{"key": "cut", "label": "Labels cut off", "counts": {"old": 0, "new": 1}}]
    page = client.get(QUESTIONS, params={"type": "bar"}, headers=VIEWER).json()
    assert page["total_all"] == 3
    assert page["total"] == page["result"]["total"] == 1
    assert page["faults"] == []
    assert page["types"] == run["types"]
    assert {"key": "line", "label": "Trend line", "count": 2} in page["types"]
    assert {"key": "horizontal_bar", "label": "Horizontal bars", "count": 1} in page["types"]
    assert page["items"][0]["result"]["verdict"] == "b_better"


def test_combined_filters_search_sort_and_neighbours(client):
    filters = {"type": "custom,bar", "steady": "not", "fault": "cut", "result": "a_better"}
    page = client.get(QUESTIONS, headers=MEMBER, params={**filters, "q": "مبيعات"}).json()
    assert [q["key"] for q in page["items"]] == ["q1"]
    assert page["items"][0]["sides"][1]["steady"] == "changed"
    assert page["items"][0]["result"]["reason"] == "Old is better. New: Wrong axis."
    assert client.get(QUESTIONS, headers=MEMBER, params={**filters, "q": "SALES"}).json()["total"] == 0
    query = {"q": "ＳＡＬＥＳ"}
    assert client.get(QUESTIONS, headers=MEMBER, params=query).json()["items"][0]["key"] == "q2"
    page = client.get(QUESTIONS, headers=MEMBER, params={"sort": "worst", "page_size": 1}).json()
    assert page["total"] == 3 and len(page["items"]) == 1
    assert page["items"][0]["key"] == "q1"
    q = client.get(QUESTIONS + "/q2", headers=MEMBER, params={"sort": "seq", "page_size": 1}).json()
    assert q["neighbours"] == {"previous": "q1", "next": "q3", "position": 2, "total": 3}
    q = client.get(QUESTIONS + "/q2", headers=MEMBER, params=query).json()
    assert q["neighbours"] == {"previous": None, "next": None, "position": 1, "total": 1}
    assert client.get(QUESTIONS + "/missing", headers=MEMBER).status_code == 404


def test_type_filter_keeps_exact_keys_with_commas(client, session_factory):
    key = "Line, smoothed"
    with session_factory() as db:
        db.execute(update(Chart).filter_by(chart_type_raw="custom").values(chart_type_raw=key))
        db.commit()
    for path, params in ((QUESTIONS, {}), (COMPARE, {"a": "run-1:new", "b": "run-2:new"})):
        page = client.get(path, headers=MEMBER, params={**params, "type": key}).json()
        assert [q["key"] for q in page["items"]] == ["q1"]
        assert key in [entry["key"] for entry in page["types"]]


def test_wrong_side_quotes_the_failed_check_in_run_and_comparison(client, session_factory):
    numbers = "0 of 16 points match the source rows."
    with session_factory() as db:
        chart = db.scalar(select(Chart).filter_by(run_id="run-2", question_key="q1", tool_key="new", ask=1))
        chart.score = 0.6
        chart.says = "A label was shortened."
        chart.groups = {"numbers": {"status": "fail", "score": 0, "reasons": [numbers]}}
        chart.judge = {"items": {"clear": {"score": 0.5, "reason": chart.says}}}
        db.commit()
    expected = "Old is better. New: " + numbers
    page = client.get(QUESTIONS, headers=MEMBER, params={"sort": "seq"}).json()
    assert page["items"][0]["result"]["reason"] == expected
    detail = client.get(QUESTIONS + "/q1", headers=MEMBER).json()
    assert detail["result"]["reason"] == expected
    assert detail["sides"][1]["says"] == numbers
    pair = {"a": "run-1:new", "b": "run-2:new"}
    compared = client.get(COMPARE + "/questions/q1", headers=MEMBER, params=pair).json()
    assert compared["result"]["reason"] == "Before is better. After: " + numbers


def test_picture_and_reading_details(client, session_factory):
    with session_factory() as db:
        c = db.scalar(select(Chart).filter_by(run_id="run-2", question_key="q1", tool_key="new", ask=1))
        items = {k: {"score": 0.5, "reason": "Check."} for k in ("type", "clear", "title", "answers")}
        c.judge = {
            "overall": "weak", "model": "judge", "items": items, "faults": ["Hard to read."],
            "readings": [
                {"n": n, "overall": word, **dict.fromkeys(items, 0.5)}
                for n, word in enumerate(("weak", "weak", "bad"), 1)
            ],
        }
        c.groups = {
            "numbers": {"status": "pass", "score": 1, "reasons": ["Numbers match."]},
            "type": {"status": "partial", "score": 0.5, "reasons": ["Check."]},
        }
        second = db.scalar(select(Chart).filter_by(run_id="run-2", question_key="q1", tool_key="new", ask=2))
        second.groups = {"type": {"status": "pass", "score": 1, "reasons": ["Type matches."]}}
        db.add(Picture(
            chart_id=c.id, content_type="image/png", byte_size=3, image=b"png",
            width=200, height=150, sha256="a" * 64,
        ))
        db.commit()
    q = client.get(QUESTIONS + "/q1", headers=VIEWER).json()
    side = q["sides"][1]
    assert side["scores"] == [40, 40, 40]
    c = side["charts"][0]
    assert (c["judge"]["state"], c["state"]) == ("problems", "wrong")
    assert c["judge"]["agree"] == {"same": 2, "total": 3}
    assert c["judge"]["readings"][0]["overall"] == "problems"
    assert c["judge"]["items"][0]["score"] == c["judge"]["readings"][1]["type"] == 50
    assert c["checks"] == [{"key": "numbers", "ok": True, "text": "Numbers match."}]
    url = BASE + "/charts/" + c["id"] + "/picture?v=" + "a" * 64
    assert c["picture"] == {"url": url, "width": 200, "height": 150}
    assert side["charts"][1]["checks"] == [{"key": "type", "ok": True, "text": "Type matches."}]
    assert side["charts"][1]["picture"] is None
    assert side["charts"][2]["type"] == {"key": "custom", "label": "Custom"}


def test_reviews_are_per_person_and_require_write_access(client):
    path = QUESTIONS + "/q1/review"
    body = {"agree": False, "reason": "Axis"}
    assert client.put(path, headers=MEMBER, json=body).status_code == 422
    body["revision"] = client.get(QUESTIONS + "/q1", headers=MEMBER).json()["revision"]
    assert client.put(path, headers=VIEWER, json=body).status_code == 403
    assert client.delete(path, headers=VIEWER).status_code == 403
    assert client.put(path, headers=MEMBER, json={**body, "reason": "x" * 2001}).status_code == 422
    assert client.put(QUESTIONS + "/none/review", headers=MEMBER, json=body).status_code == 404
    client.put(path, headers=MANAGER, json=body).raise_for_status()
    client.put(path, headers=MEMBER, json=body).raise_for_status()
    saved = client.put(path, headers=MEMBER, json={**body, "agree": True, "reason": ""}).json()
    assert saved["mine"]["agree"] and len(saved["all"]) == 2
    assert saved["agree"] == saved["disagree"] == 1
    tied = {"reviewed": 1, "agree": 0}
    assert client.get(RUN, headers=MEMBER).json()["people"] == tied
    assert client.get(BASE + "/runs", headers=MEMBER).json()["items"][0]["people"] == tied
    page = client.get(QUESTIONS, params={"reviewed": "yes"}, headers=MEMBER).json()
    assert page["total"] == 1
    assert page["items"][0]["people"] == {"agree": 1, "disagree": 1, "mine": True}
    for _ in range(2):
        deleted = client.delete(path, headers=MEMBER).json()
        assert deleted["mine"] is None and deleted["agree"] == 0 and deleted["disagree"] == 1
    assert client.get(QUESTIONS + "/q1", headers=MANAGER).json()["people"]["mine"]["reason"] == "Axis"


def test_open_question_survives_review_and_partial_results_arriving_out_of_order(client, session_factory):
    with session_factory() as db:
        db.get(Run, "run-2").tools = [NEW, OLD]
        db.commit()
    path = QUESTIONS + "/q1"
    body = {"agree": True, "revision": client.get(path, headers=MEMBER).json()["revision"]}
    client.put(path + "/review", headers=MEMBER, json=body).raise_for_status()
    q = client.get(path, headers=MEMBER, params={"reviewed": "no"}).json()
    assert q["people"]["mine"]["agree"]
    assert q["run"]["people"] == {"reviewed": 1, "agree": 1}
    assert client.get(RUN, headers=MEMBER).json()["people"] == q["run"]["people"]
    assert q["neighbours"]["next"] == "q2"
    assert q["result"]["verdict"] == "a_better"
    assert [s["tool"]["key"] for s in q["sides"]] == ["old", "new"]


def test_comparison_uses_shared_keys_and_newer_margin_in_either_order(client):
    options = client.get(COMPARE + "/options", headers=MEMBER).json()
    assert [o["value"] for o in options] == ["run-2:old", "run-2:new", "run-1:new"]
    pair = {"a": "run-1:new", "b": "run-2:new"}
    page = client.get(COMPARE, headers=MEMBER, params=pair).json()
    # q3 in run 2 has arrived for the old tool only.
    assert (page["in_both"], page["only_a"], page["only_b"]) == (2, 1, 0)
    old = client.get(COMPARE, params={**pair, "b": "run-2:old"}, headers=MEMBER).json()
    assert (old["in_both"], old["only_a"], old["only_b"]) == (2, 1, 1)
    assert page["a"]["run"]["result"]["kind"] == "single"
    assert page["b"]["run"]["dataset"]["name"] == "New set"
    assert page["counts"]["both_good"] == page["counts"]["a_better"] == 1
    assert page["items"][0]["data_changed"]
    assert page["faults"][0]["counts"] == {"a": 0, "b": 1}
    assert "The judge read each chart 1 time before and 3 times after." in page["settings_differ"]
    assert "The scoring rules changed." in page["settings_differ"]
    reverse = {"a": pair["b"], "b": pair["a"]}
    assert client.get(COMPARE, headers=MEMBER, params=reverse).json()["counts"]["both_good"] == 1
    filters = {**pair, "result": "a_better"}
    q = client.get(COMPARE + "/questions/q1", params=filters, headers=MEMBER).json()
    assert q["neighbours"]["total"] == 1
    assert q["sides"][0]["scores"] == [95] and q["sides"][1]["scores"] == [40, 40, 40]
    assert q["data_changed"] and q["result"] == page["items"][0]["result"]
    same = client.get(COMPARE, params={**pair, "a": "run-2:old"}, headers=MEMBER).json()
    assert same["counts"]["b_better"] == 1 and same["settings_differ"] == []


def test_cross_run_scores_and_suggestion_use_the_selected_tools(client, session_factory):
    with session_factory() as db:
        db.execute(update(Chart).filter_by(run_id="run-1", question_key="q2").values(score=0.6))
        db.execute(update(Chart).filter_by(
            run_id="run-2", question_key="q2", tool_key="old", ask=1
        ).values(score=0.9))
        db.execute(update(Chart).filter_by(run_id="run-2", tool_key="new").values(question_key="unshared" + Chart.question_key))
        db.commit()
    assert client.get(RUN, headers=MEMBER).json()["compare_with"] == {
        "run_id": "run-1", "number": 1, "a": "new", "b": "old",
    }
    pair = {"a": "run-1:new", "b": "run-2:old"}
    page = client.get(COMPARE, headers=MEMBER, params=pair).json()
    item = next(i for i in page["items"] if i["key"] == "q2")
    assert item["result"]["difference"] == 10
    detail = client.get(COMPARE + "/questions/q2", headers=MEMBER, params=pair).json()
    assert detail["result"] == item["result"]


def test_stopped_single_tool_and_no_common_questions(client, session_factory):
    with session_factory() as db:
        run = db.get(Run, "run-1")
        run.status = "stopped"
        for c in db.scalars(select(Chart).filter_by(run_id=run.id)):
            c.question_key = f"other-{c.seq}"
            if c.seq == 4:
                c.state, c.passed = "wrong", False
                c.group, c.asked_type = "daily_sales", "horizontal_bar"
        db.commit()
    page = client.get(BASE + "/runs/1/questions", headers=VIEWER).json()
    first = page["items"][0]
    assert first["result"]["state"] == "wrong"
    assert first["group_label"] == "Daily sales"
    assert first["asked_type"]["label"] == "Horizontal bars"
    assert first["sides"][0]["steady"] is None
    assert page["result"]["counts"]["wrong"] == 1
    options = client.get(COMPARE + "/options", headers=VIEWER).json()
    assert options[-1]["value"] == "run-1:new"
    pair = {"a": "run-1:new", "b": "run-2:old"}
    empty = client.get(COMPARE, headers=VIEWER, params=pair).json()
    assert empty["in_both"] == empty["total"] == 0
    assert empty["items"] == empty["faults"] == []
    assert empty["only_a"] == empty["only_b"] == 3


def test_settings_differ_uses_frozen_values_not_version_numbers():
    before = Run(judge_enabled=True, judge_model="first", readings=1, asks=3, settings={})
    after = Run(
        judge_enabled=True, judge_model="second", readings=1, asks=3,
        settings={"instructions": {"text": "Read the title."}, "drawing": {"width": 800}},
    )
    assert results.settings_differ(before, after) == [
        "The judge model changed.",
        "The judge received different instructions.",
        "The rules for drawing and checking charts changed.",
    ]
    before.judge_enabled = False
    after.readings = 3
    differences = results.settings_differ(before, after)
    assert "Only the second run used a judge." in differences
    assert not any("1 time before" in d for d in differences)

    after.judge_enabled = False
    before.settings = {"drawing": {"width": 800}}
    after.settings["drawing"]["theme"] = "account"
    assert results.settings_differ(before, after) == []
    after.settings["drawing"]["theme"] = "executive"
    assert results.settings_differ(before, after) == [
        "Chart colours changed from Same as the Insightor account to Executive."
    ]


def test_unanswered_asks_explain_the_result_without_counting_as_charts(client, session_factory):
    cause = "The answer ended early."
    with session_factory() as db:
        # All of q1 failed. The middle ask of q2 failed for both tools.
        db.execute(update(Chart).where(
            (Chart.question_key == "q1") | ((Chart.question_key == "q2") & (Chart.ask == 2))
        ).values(state="not_judged", delivered=False, failure=cause, says=cause, score=None, passed=None))
        # A completed answer that omitted its chart is still a real fault.
        db.execute(update(Chart).filter_by(run_id="run-1", question_key="q4").values(
            state="wrong", delivered=False, failure="No chart was delivered.", passed=False,
            chart_type=None, score=0,
        ))
        db.commit()

    page = client.get(QUESTIONS, headers=MEMBER, params={"sort": "seq"}).json()
    header = client.get(RUN, headers=MEMBER).json()
    assert page["result"] == header["result"]
    assert page["result"]["counts"]["both_bad"] == 0
    assert page["faults"] == header["faults"] == []
    assert page["not_steady"] == header["not_steady"] == 0
    assert {t["key"]: t["count"] for t in page["types"]} == {
        "bar": 1, "horizontal_bar": 1, "line": 1,
    }
    assert all(s["same"] == s["total"] == 1 for s in header["steady"])
    first, second, _ = page["items"]
    assert first["result"] == {
        "kind": "pair", "verdict": "not_comparable", "difference": None,
        "reason": "Not compared. " + cause,
    }
    assert all(s["types"] == [] and s["steady"] is None for s in first["sides"])
    assert second["result"]["difference"] == 20
    assert all(s["steady"] == "same" and s["types"][0]["count"] == 2 for s in second["sides"])
    detail = client.get(QUESTIONS + "/q1", headers=MEMBER).json()
    assert detail["result"] == first["result"] and detail["complete"]
    report = detail["sides"][1]["charts"][0]
    assert report["failure"] == cause and report["type"] is None and report["marks"] == []
    for params in ({"steady": "not"}, {"fault": "no_chart"}, {"result": "both_bad"}):
        assert client.get(QUESTIONS, headers=MEMBER, params=params).json()["total"] == 0

    single = BASE + "/runs/1/questions"
    result = client.get(single + "/q1", headers=MEMBER).json()["result"]
    assert result == {"kind": "single", "state": "not_judged", "reason": "Not judged. " + cause}
    for params in ({"type": "no_chart"}, {"fault": "no_chart"}, {"result": "wrong"}):
        filtered = client.get(single, headers=MEMBER, params=params).json()
        assert [row["key"] for row in filtered["items"]] == ["q4"]

    pair = {"a": "run-1:new", "b": "run-2:new", "sort": "seq"}
    comparison = client.get(COMPARE, headers=MEMBER, params=pair).json()
    assert comparison["items"][0]["result"] == first["result"]
    assert comparison["counts"]["not_comparable"] == 1
    assert comparison["faults"] == [] and comparison["not_steady"] == 0
    assert {t["key"] for t in comparison["types"]} == {"line", "bar"}
    assert not comparison["items"][0]["data_changed"]
    csv_data = client.get(RUN + "/export.csv", headers=MEMBER).content.decode("utf-8-sig")
    rows = [row for row in csv.DictReader(io.StringIO(csv_data)) if row["question_key"] == "q1"]
    assert len(rows) == 6
    for row in rows:
        assert row["state"] == "not_judged" and row["failure"] == cause
        assert row["chart_type"] == row["chart_type_raw"] == row["score"] == row["passed"] == ""


def test_export_scope_and_invalid_filters(client, monkeypatch):
    response = client.get(RUN + "/export.csv", headers=VIEWER)
    rows = list(csv.DictReader(io.StringIO(response.content.decode("utf-8-sig"))))
    assert len(rows) == 13
    assert rows[-1]["question"] == "'=1+1"
    assert rows[-1]["says"] == "'@note" and rows[-1]["title"] == "'-sum"
    for param in ("result", "fault", "steady", "type", "sort", "reviewed", "page_size"):
        assert client.get(QUESTIONS, params={param: "bogus"}, headers=MEMBER).status_code == 422
    for value in ("bad", "run-2:bad", "run-2:new"):
        params = {"a": value, "b": "run-2:new"}
        assert client.get(COMPARE, params=params, headers=MEMBER).status_code == 422
    assert client.get(RUN, headers=OUTSIDER).status_code == 403
    assert client.get(BASE + "/runs/run-10", headers=MEMBER).status_code == 404
    monkeypatch.setenv("QYM_VIZ_AGENT_ENABLED", "false")
    assert client.get(RUN, headers=MEMBER).status_code == 404


def _report_picture(db):
    chart = db.scalar(select(Chart).filter_by(run_id="run-2", question_key="q1", tool_key="new", ask=2))
    png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="
    )
    db.add(Picture(
        chart_id=chart.id, content_type="image/png", byte_size=len(png), image=png,
        width=1, height=1, sha256=hashlib.sha256(png).hexdigest(),
    ))


def test_report_download_includes_pictures_errors_and_reviews(client, session_factory):
    with session_factory() as db:
        db.get(Run, "run-2").name = "December chart review"
        _report_picture(db)
        db.execute(update(Chart).filter_by(run_id="run-2", question_key="q1", tool_key="new", ask=2)
                   .values(judge={"error": "The certificate is not trusted."}))
        db.execute(update(Chart).filter_by(run_id="run-2", question_key="q2", tool_key="old", ask=1)
                   .values(delivered=False, failure="The answer ended early.", state="not_judged",
                           score=None, passed=None))
        db.commit()
    path = QUESTIONS + "/q1"
    revision = client.get(path, headers=MEMBER).json()["revision"]
    client.put(path + "/review", headers=MEMBER, json={
        "revision": revision, "agree": False, "reason": "The scale is misleading.",
    }).raise_for_status()
    response = client.get(REPORT, headers=VIEWER)
    response.raise_for_status()
    assert response.headers["content-type"] == "text/html; charset=utf-8"
    assert response.headers["content-disposition"] == 'attachment; filename="viz-agent-run-2-report.html"'
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["cache-control"] == "private, no-store"
    assert response.headers["content-security-policy"] == "sandbox allow-scripts allow-modals"
    body = response.text
    assert "December chart review" in body and Q1 in body and "data:image/png;base64," in body
    assert "QA - Person 1" in body and "The scale is misleading." in body
    errors, questions = body.split("<h2>Errors</h2>")[1].split("<h2>Questions</h2>")
    for message in ("The answer ended early.", "The certificate is not trusted."):
        assert message in errors and message in questions


def test_report_escapes_question_and_only_allows_the_print_script(client, session_factory):
    question = '<script>alert(1)</script> "Sales"'
    with session_factory() as db:
        db.execute(update(Chart).filter_by(run_id="run-2", question_key="q1").values(question=question))
        db.commit()
    body = client.get(REPORT, headers=MEMBER).text
    assert html.escape(question, quote=True) in body
    assert body.count("<script") == 1
    script, = re.findall(r"<script>(.*?)</script>", body, re.DOTALL)
    assert "window.print()" in script
    digest = base64.b64encode(hashlib.sha256(script.encode()).digest()).decode()
    policy = re.search(r'<meta http-equiv="Content-Security-Policy" content="([^"]+)">', body)
    assert policy.group(1) == (
        "default-src 'none'; img-src data:; style-src 'unsafe-inline'; " + f"script-src 'sha256-{digest}'"
    )


def test_report_hides_the_same_restricted_run_as_csv(client, session_factory):
    with session_factory() as db:
        run = db.get(Run, "run-2")
        dataset = Dataset(
            project_id=run.project_id, name=run.dataset_name, slug="hidden", access_mode="restricted",
            created_by_user_id="performance-user-owner-1",
        )
        db.add(dataset)
        db.flush()
        run.dataset_id = dataset.id
        db.commit()
    csv_response = client.get(RUN + "/export.csv", headers=MEMBER)
    report = client.get(REPORT, headers=MEMBER)
    assert report.status_code == csv_response.status_code == 404
    assert report.json()["error"]["code"] == csv_response.json()["error"]["code"] == "run_not_found"
    assert report.json()["error"]["message"] == csv_response.json()["error"]["message"]


def test_report_picture_limit_warns_in_title_and_question(client, session_factory, monkeypatch):
    with session_factory() as db:
        _report_picture(db)
        db.commit()
    monkeypatch.setattr(viz_agent_report, "MAX_PICTURE_BYTES", 1)
    body = client.get(REPORT, headers=VIEWER).text
    assert "data:image/" not in body
    assert "Some pictures were left out" in body.split("<h2>Setup</h2>")[0]
    assert "Picture left out to keep the file small" in body.split("<h2>Questions</h2>")[1]


def test_report_omits_environment_credentials(client, session_factory, monkeypatch):
    use_encryption_key(monkeypatch)
    token = "private-value-keep-out-of-report"
    with session_factory() as db:
        run = db.get(Run, "run-2")
        target = seed_target(db, db.get(Project, run.project_id), tokens={"access_token": token})
        run.target_id = target.id
        run.environment = {
            "name": target.name, "base_url": target.base_url, "refresh_cookie_name": "private-cookie",
        }
        run.error = f"Request failed with {token}"
        db.commit()
    body = client.get(REPORT, headers=VIEWER).text
    assert "https://target.example.test" in body and "Request failed" in body
    assert token not in body and "private-cookie" not in body


def test_settings_differ_ignores_scheduling_and_connection_changes():
    before = Run(judge_enabled=True, judge_model="used", readings=3, asks=1, settings={})
    after = Run(judge_enabled=True, judge_model="used", readings=3, asks=5, settings={
        "asking": {"parallel": 2, "timeout_s": 120, "pause_s": 1, "asks": 3},
        "judge": {"connection_id": "other", "parallel": 8, "retries": 2, "readings": 1,
                  "timeout_s": 30, "models": ["used", "unused"]},
    })
    assert results.settings_differ(before, after) == []
    after.settings["judge"]["sample_rows"] = 10
    assert results.settings_differ(before, after) == ["The judge settings changed."]
    before.judge_enabled = after.judge_enabled = False
    assert results.settings_differ(before, after) == []


def test_active_questions_wait_for_every_tool_and_ask(client, session_factory):
    with session_factory() as db:
        run = db.get(Run, "run-2")
        run.status = "running"
        for ask in (2, 3):
            _chart(db, run, 3, OLD, "=1+1", 0.9, ask=ask)
        db.commit()
    review = QUESTIONS + "/q3/review"
    for ask in (1, 2, 3):
        detail = client.get(QUESTIONS + "/q3", headers=MEMBER).json()
        refused = client.put(review, headers=MEMBER, json={"agree": True, "revision": detail["revision"]})
        assert refused.status_code == 409 and "Wait for all charts" in refused.text
        run = client.get(RUN, headers=MEMBER).json()
        page = client.get(QUESTIONS, headers=MEMBER).json()
        assert run["result"] == page["result"]
        assert page["total"] == 3 and page["result"]["total"] == 2
        assert run["result"]["counts"]["not_comparable"] == 0
        pending = next(q for q in page["items"] if q["key"] == "q3")
        assert pending["result"]["reason"] == "Not all charts are in yet."
        assert detail["result"] == pending["result"] and detail["run"]["result"] == run["result"]
        assert not detail["complete"]
        with session_factory() as db:
            run = db.get(Run, "run-2")
            if ask == 3:
                _chart(db, run, 3, NEW, "=1+1", None, ask=ask, state="not_judged",
                       delivered=False, passed=None, failure="Timed out.", says="Timed out.")
            else:
                _chart(db, run, 3, NEW, "=1+1", 0.9, ask=ask)
            db.commit()
    detail = client.get(QUESTIONS + "/q3", headers=MEMBER).json()
    assert detail["complete"]
    client.put(review, headers=MEMBER, json={"agree": True, "revision": detail["revision"]}).raise_for_status()
    assert client.get(RUN, headers=MEMBER).json()["result"]["total"] == 3
    with session_factory() as db:
        db.get(Run, "run-2").status = "stopped"
        db.flush()
        run = db.get(Run, "run-1")
        run.status, run.asks = "running", 3
        db.commit()
    page = client.get(BASE + "/runs/1/questions", headers=MEMBER).json()
    assert page["result"]["total"] == 0
    single = BASE + "/runs/1/questions/q1"
    pending = client.get(single, headers=MEMBER).json()
    assert not pending["complete"]
    with session_factory() as db:
        db.get(Run, "run-1").status = "stopped"
        db.commit()
    detail = client.get(single, headers=MEMBER).json()
    assert detail["complete"] and detail["revision"] != pending["revision"]
    body = {"agree": True, "revision": detail["revision"]}
    client.put(single + "/review", headers=MEMBER, json=body).raise_for_status()
    assert page["items"][0]["result"] == {
        "kind": "single", "state": "not_judged", "reason": "Not all charts are in yet.",
    }


def test_chart_explanations_are_limited_to_the_requested_page(client, session_factory):
    engine = session_factory.kw["bind"]
    reads = []

    def observe(conn, cursor, statement, params, *args):
        if "viz_agent_charts.says" in statement:
            reads.append((statement, len(params)))

    event.listen(engine, "before_cursor_execute", observe)
    try:
        response = client.get(QUESTIONS, headers=MEMBER, params={"page_size": 1, "sort": "seq"})
        assert len(response.json()["items"]) == 1
        assert len(reads) == 1 and "viz_agent_charts.id IN" in reads[0][0]
        assert reads[0][1] < 13  # six charts on this page, thirteen in the run
    finally:
        event.remove(engine, "before_cursor_execute", observe)


def test_run_polls_share_faults_until_a_chart_changes(client, session_factory, monkeypatch):
    monkeypatch.setattr(results, "_compare_with", lambda *_: pytest.fail("Looked for a comparison during a run"))
    with session_factory() as db:
        db.get(Run, "run-2").status = "running"
        db.commit()
        engine = db.get_bind()
    reads = []

    def observe(conn, cursor, statement, *args):
        if "viz_agent_charts.marks" in statement:
            reads.append(statement)

    event.listen(engine, "before_cursor_execute", observe)
    try:
        header = client.get(RUN, headers=MEMBER).json()
        assert header["compare_with"] is None
        assert header["faults"] == client.get(QUESTIONS, headers=MEMBER).json()["faults"]
        assert len(reads) == 1
        with session_factory() as db:
            db.execute(update(Chart).filter_by(
                run_id="run-2", question_key="q2", tool_key="old", ask=1,
            ).values(marks=[{"kind": "cut"}]))
            db.commit()
        header = client.get(RUN, headers=MEMBER).json()
        assert header["faults"][0]["counts"] == {"old": 1, "new": 1}
        assert "viz_agent_charts.id IN" in reads[-1]
        assert client.get(QUESTIONS, headers=MEMBER).json()["faults"] == header["faults"]
        assert len(reads) == 2
    finally:
        event.remove(engine, "before_cursor_execute", observe)
