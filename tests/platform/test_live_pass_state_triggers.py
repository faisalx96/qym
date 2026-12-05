"""When a repeat run's pass state replays the event log, and the live refresh interval.

The replay (``_repeat_pass_event_state_from_events``) reads every event of the run and
costs about a second per request for 100 items x 30 metrics x 20 passes. It runs only
for a real gap (a pass below the highest pass that has rows) or for a live run whose SDK
never recorded attempt starts.
"""

from __future__ import annotations

import pytest
from qym_platform.api import runs
from qym_platform.api.runs import legacy_run_data, run_live_status
from qym_platform.auth import Principal
from qym_platform.db.models import Run, User
from sqlalchemy.orm import Session
from test_pass_ingest_regressions import (_complete,  # noqa: F401  (fixture)
                                          _finish, _start, pass_api)


def _spy_replay(monkeypatch):
    """Record every replay's keyword arguments (event_types, min_pass) and run the real one."""
    calls = []
    original = runs._repeat_pass_event_state_from_events

    def spy(*args, **kwargs):
        calls.append(kwargs)
        return original(*args, **kwargs)

    monkeypatch.setattr(runs, "_repeat_pass_event_state_from_events", spy)
    return calls


def _reduced(call):
    types = call.get("event_types")
    return (
        types is not None
        and "metric_scored" not in types
        and "pass_completed" not in types
    )


def test_live_run_between_attempts_reads_lifecycle_events_of_its_pass_only(
    pass_api, monkeypatch
):
    """Pass 1 done, pass 2 not started, nothing executing (the common state while metrics score)."""
    _, _, post, read = pass_api
    _start(post, 1)
    _finish(post, 1)
    _complete(post, 1, "first")
    calls = _spy_replay(monkeypatch)
    row, passes = read()
    assert calls and all(_reduced(c) for c in calls), calls
    assert all(c.get("min_pass") == 1 for c in calls), calls
    assert row["pass_attempts"][0]["status"] == "completed"
    assert passes[0]["completed_count"] == 1
    # the pass that has not started is pending, not a gap
    assert passes[1]["status"] == "pending"
    assert passes[1]["completed_count"] == 0


def _start_at(post, pass_number, started_ms):
    post(
        "item_attempt_started",
        {
            "item_id": "a",
            "pass_number": pass_number,
            "attempt_number": 1,
            "task_started_at_ms": started_ms,
            "trace_id": f"trace-{pass_number}-at-{started_ms}",
        },
    )


def _pass_completed(post, pass_number):
    post(
        "pass_completed",
        {"pass_number": pass_number, "samples": 2, "metrics": {}},
    )


def _run_metadata(engine, run_id):
    with Session(engine) as db:
        return dict(db.get(Run, run_id).run_metadata or {})


def test_next_pass_runs_its_tasks_while_the_earlier_pass_waits_for_scores(pass_api):
    """The SDK starts pass 2's tasks once pass 1's tasks ran, before pass 1 is scored.

    Pass 1's output waits for its metrics (its attempt row stays RUNNING until the
    final ``item_attempt_finished``, sent after scoring) while pass 2's task starts.
    Pass 2 started a task after pass 1's last task start, so pass 1 has no task
    left: it is ``scoring``; pass 2 is ``running``, with an item started and none
    done (the runs list shows "run 1/1 · scored 0/1", not a stuck "items 0/1").
    """
    _, _, post, read = pass_api
    _start_at(post, 1, 1_700_000_000_000)
    _start_at(post, 2, 1_700_000_005_000)
    _, passes = read()
    assert [p["status"] for p in passes] == ["scoring", "running"]
    assert [p["items_started"] for p in passes] == [1, 1]
    assert [p["completed_count"] for p in passes] == [0, 0]
    assert [p["running_count"] for p in passes] == [0, 1]


def test_older_data_of_a_later_pass_does_not_make_a_pass_scoring(pass_api):
    """After a resume, a later pass's rows are older than the pass now running its tasks."""
    _, _, post, read = pass_api
    _start_at(post, 2, 1_700_000_000_000)
    _start_at(post, 1, 1_700_000_005_000)
    _, passes = read()
    assert passes[0]["status"] == "running"


def test_a_pass_that_completes_first_does_not_complete_the_pass_before_it(pass_api):
    """Pass 2's tasks all fail, so it has nothing to score and completes while pass 1
    is still being scored (measured end to end: pass 1 showed "completed" at 3 of 30
    scored, then went back when its own pass_completed moved last_completed_pass
    from 2 to 1)."""
    engine, run_id, post, read = pass_api
    _start_at(post, 1, 1_700_000_000_000)
    _start_at(post, 2, 1_700_000_005_000)
    _finish(post, 2, status="failed", error="task failed")
    _pass_completed(post, 2)
    _, passes = read()
    assert [p["status"] for p in passes] == ["scoring", "completed"]
    md = _run_metadata(engine, run_id)
    assert md["completed_passes"] == [2]
    assert md["last_completed_pass"] == 0

    _finish(post, 1)
    _pass_completed(post, 1)
    _, passes = read()
    assert [p["status"] for p in passes] == ["completed", "completed"]
    md = _run_metadata(engine, run_id)
    assert md["completed_passes"] == [1, 2]
    # counted from pass 1 with no gap: it never moves back
    assert md["last_completed_pass"] == 2


def test_live_run_in_a_later_pass_skips_earlier_passes_events(pass_api, monkeypatch):
    """Rows for passes 1 and 2, nothing executing: only pass 2's lifecycle events are read."""
    _, _, post, read = pass_api
    for pass_number, output in ((1, "first"), (2, "second")):
        _start(post, pass_number)
        _finish(post, pass_number)
        _complete(post, pass_number, output)
    calls = _spy_replay(monkeypatch)
    row, passes = read()
    assert calls and all(_reduced(c) and c.get("min_pass") == 2 for c in calls), calls
    assert [a["status"] for a in row["pass_attempts"]] == ["completed", "completed"]
    assert [p["completed_count"] for p in passes] == [1, 1]


def test_live_run_without_attempt_starts_still_sees_its_outcomes(pass_api, monkeypatch):
    """An older SDK records no attempt starts: the reduced replay still carries the item outcomes."""
    _, _, post, read = pass_api
    _finish(post, 1)
    _complete(post, 1, "first")
    calls = _spy_replay(monkeypatch)
    row, passes = read()
    assert calls and all(_reduced(c) for c in calls), calls
    assert row["pass_attempts"][0]["status"] == "completed"
    assert passes[0]["completed_count"] == 1


def test_gap_below_the_highest_pass_replays_everything(pass_api, monkeypatch):
    """Rows for pass 2 only: pass 1 is a real gap (legacy run or deleted pass), the whole log is read."""
    _, _, post, read = pass_api
    _start(post, 2)
    _finish(post, 2)
    _complete(post, 2, "second")
    calls = _spy_replay(monkeypatch)
    row, passes = read()
    assert calls and all(
        c.get("event_types") is None and c.get("min_pass") is None for c in calls
    ), calls
    assert row["pass_attempts"][1]["status"] == "completed"


def test_in_flight_attempt_needs_no_replay(pass_api, monkeypatch):
    """An item executing in pass 2 is a RUNNING row; pass 1 done: no replay."""
    _, _, post, read = pass_api
    _start(post, 1)
    _finish(post, 1)
    _complete(post, 1, "first")
    _start(post, 2)
    monkeypatch.setattr(
        runs,
        "_repeat_pass_event_state_from_events",
        lambda *a, **kw: pytest.fail(
            "Replayed the event log with a RUNNING attempt row"
        ),
    )
    row, passes = read()
    assert row["pass_attempts"][1]["status"] == "running"
    assert passes[1]["running_count"] == 1


def test_live_refresh_seconds_is_served_from_the_setting(pass_api, monkeypatch):
    engine, run_id, post, _ = pass_api
    _start(post, 1)
    monkeypatch.setenv("QYM_RUN_LIVE_REFRESH_SECONDS", "7")
    with Session(engine) as db:
        principal = Principal(user=db.get(User, "owner"), auth_type="proxy_headers")
        status = run_live_status(run_id=run_id, db=db, principal=principal)
        assert status["live"] is True
        assert status["live_refresh_seconds"] == 7.0
        summary = legacy_run_data(
            run_id=run_id, db=db, principal=principal, view="summary"
        )
        assert summary["run"]["live_refresh_seconds"] == 7.0
        assert summary["run"]["live_revision"]
        rows = legacy_run_data(
            run_id=run_id, db=db, principal=principal, view="compact", fields="scores"
        )
        assert rows["run"]["live_refresh_seconds"] == 7.0
    monkeypatch.delenv("QYM_RUN_LIVE_REFRESH_SECONDS")
    with Session(engine) as db:
        principal = Principal(user=db.get(User, "owner"), auth_type="proxy_headers")
        assert (
            run_live_status(run_id=run_id, db=db, principal=principal)[
                "live_refresh_seconds"
            ]
            == 15.0
        )
