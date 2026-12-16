"""Launch presets and the "Run an evaluation" page (migration 0110, services/launch_presets).

- The eval team (managers) saves a launch preset; members cannot.
- A member's launch is an ordinary experiment built from the config preset, with the
  locked call limit and only the exposed fields changed; any other value is 422.
- A second launch while the first is queued or running returns the first.
- Waiting launches say how many runs are ahead (local queue plus remote snapshot);
  finished ones carry a plain summary per metric.
"""

from __future__ import annotations


import pytest

from qym_platform.datetime_utils import utc_now_naive
from qym_platform.db.models import (
    EvalExperiment,
    EvalExperimentJob,
    EvalExperimentStatus,
    EvalJobStatus,
    EvalLaunchPresetRun,
    EvalRemoteQueueSnapshot,
    ProjectMembership,
    ProjectRole,
    Run,
    RunItem,
    RunItemScore,
    User,
    UserRole,
)
from qym_platform.services import launch_presets as svc

from test_experiments_api import (  # noqa: F401  (pytest fixtures)
    MANAGER,
    MEMBER,
    MEMBER2,
    OUTSIDER,
    P1,
    _add_env,
    _add_preset_version,
    _headers,
    _jobs,
    _spec,
    client,
    conn,
    encryption,
    env,
    session_factory,
)

VIEWER = "viewer@example.com"
THRESHOLD = "/env_overrides/MILVUS_SEARCH_THRESHOLD"


def _url(suffix: str = "") -> str:
    return f"/v1/projects/{P1}/launch-presets{suffix}"


def _body(env, version, **extra) -> dict:
    return {
        "name": "Chat answers",
        "description": "Checks the chat answers on the main questions.",
        "environment_id": env.id,
        "config_preset_id": version.preset_id,
        "max_concurrency": 3,
        "fields": [
            {"pointer": THRESHOLD, "label": "Search threshold", "type": "number"},
            {"pointer": "/evaluator/config/samples", "label": "Passes", "type": "integer"},
        ],
        "summary_metrics": [{"name": "accuracy", "label": "Correct answers"}],
        **extra,
    }


@pytest.fixture()
def preset(client, session_factory, env, conn):
    version = _add_preset_version(session_factory, env, _spec(conn.id))
    res = client.post(_url(), headers=_headers(MANAGER), json=_body(env, version))
    assert res.status_code == 200, res.text
    return res.json()


def _run(client, preset_id, values=None, email=MEMBER):
    return client.post(
        _url(f"/{preset_id}/run"), headers=_headers(email), json={"values": values or {}}
    )


# --------------------------------------------------------------------------- manage


def test_only_managers_manage_and_members_see_enabled_presets(
    client, session_factory, env, conn
):
    version = _add_preset_version(session_factory, env, _spec(conn.id))
    assert client.post(_url(), headers=_headers(MEMBER), json=_body(env, version)).status_code == 403
    created = client.post(_url(), headers=_headers(MANAGER), json=_body(env, version))
    assert created.status_code == 200, created.text
    payload = created.json()
    assert payload["defaults"] == {THRESHOLD: 0.7, "/evaluator/config/samples": 2}
    assert payload["max_concurrency"] == 3

    listed = client.get(_url(), headers=_headers(MEMBER)).json()
    assert listed["can_manage"] is False
    (row,) = listed["presets"]
    # Members never see the locked settings.
    assert "max_concurrency" not in row and "config_preset_id" not in row

    body = _body(env, version, enabled=False)
    res = client.put(_url(f"/{payload['id']}"), headers=_headers(MANAGER), json=body)
    assert res.status_code == 200, res.text
    assert client.get(_url(), headers=_headers(MEMBER)).json()["presets"] == []
    assert client.get(_url(f"/{payload['id']}"), headers=_headers(MEMBER)).status_code == 404
    assert _run(client, payload["id"]).status_code == 404
    assert client.get(_url(), headers=_headers(OUTSIDER)).status_code == 403

    dup = client.post(_url(), headers=_headers(MANAGER), json=_body(env, version, name="chat ANSWERS"))
    assert dup.status_code == 409
    gone = client.delete(_url(f"/{payload['id']}"), headers=_headers(MANAGER))
    assert gone.status_code == 200
    assert client.get(_url(), headers=_headers(MANAGER)).json()["presets"] == []


@pytest.mark.parametrize(
    "fields, message",
    [
        ([{"pointer": "/evaluator/config/max_concurrency", "label": "x"}], "cannot be exposed"),
        ([{"pointer": "/slot_bindings/endpoint:primary", "label": "x"}], "cannot be exposed"),
        ([{"pointer": "/evaluator/config/run_metadata", "label": "x"}], "cannot be exposed"),
        ([{"pointer": "/evaluator/config/run_name", "label": "x"}], "cannot be exposed"),
        ([{"pointer": THRESHOLD, "label": ""}], "label must not be empty"),
        ([{"pointer": THRESHOLD, "label": "x", "type": "colour"}], "type must be one of"),
        ([{"pointer": THRESHOLD, "label": "x", "type": "choice"}], "needs 1 to"),
        ([{"pointer": THRESHOLD, "label": "a"}, {"pointer": THRESHOLD, "label": "b"}], "listed twice"),
        ([{"pointer": THRESHOLD, "label": "x", "type": "dataset"}], "only for /evaluator/dataset"),
    ],
)
def test_fields_that_cannot_be_exposed_are_refused(
    client, session_factory, env, conn, fields, message
):
    version = _add_preset_version(session_factory, env, _spec(conn.id))
    res = client.post(_url(), headers=_headers(MANAGER), json=_body(env, version, fields=fields))
    assert res.status_code == 422, res.text
    assert message in res.json()["detail"]


def test_preset_must_name_a_preset_of_its_environment(client, session_factory, env, conn):
    other = _add_env(session_factory, "other")
    version = _add_preset_version(session_factory, other, _spec(conn.id))
    res = client.post(_url(), headers=_headers(MANAGER), json=_body(env, version))
    assert res.status_code == 404
    res = client.post(
        _url(), headers=_headers(MANAGER), json=_body(env, version, environment_id="nope")
    )
    assert res.status_code == 404


# --------------------------------------------------------------------------- launch


def test_member_launch_applies_values_and_the_locked_call_limit(
    client, session_factory, preset
):
    res = _run(client, preset["id"], {THRESHOLD: 0.5})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["existing"] is False
    launch = body["launch"]
    assert launch["phase"] == "queued" and launch["runs_ahead"] == 0
    assert launch["message"] == "Next in line."
    (job,) = _jobs(session_factory, launch["experiment_id"])
    assert job.request_body["env_overrides"]["MILVUS_SEARCH_THRESHOLD"] == 0.5
    assert job.request_body["evaluator"]["config"]["max_concurrency"] == 3
    # An unchanged field keeps the preset's value.
    assert job.request_body["evaluator"]["config"]["samples"] == 2
    with session_factory() as s:
        experiment = s.get(EvalExperiment, launch["experiment_id"])
        assert experiment.created_by_user_id == "member-1"
        assert experiment.base_source["kind"] == "official"
        link = s.query(EvalLaunchPresetRun).one()
        assert link.values == {THRESHOLD: 0.5} and link.user_id == "member-1"


def test_values_for_locked_settings_are_refused(client, session_factory, preset):
    res = _run(client, preset["id"], {"/evaluator/config/max_concurrency": 50})
    assert res.status_code == 422
    detail = res.json()["detail"]
    assert detail["errors"][0]["message"] == "This setting is locked."
    res = _run(client, preset["id"], {"/evaluator/config/samples": "two"})
    assert res.status_code == 422
    assert res.json()["detail"] == "Passes must be a number"
    with session_factory() as s:
        assert s.query(EvalExperiment).count() == 0


def test_invalid_value_names_the_field_in_plain_words(client, session_factory, preset):
    res = _run(client, preset["id"], {"/evaluator/config/samples": 0})
    assert res.status_code == 422, res.text
    detail = res.json()["detail"]
    assert detail["message"] == "Some values are not valid. Fix them and run again."
    assert any(e["label"] == "Passes" for e in detail["errors"])
    assert all("of type" not in e["message"] and "minimum of" not in e["message"] for e in detail["errors"])


def test_second_click_returns_the_first_launch(client, session_factory, preset):
    first = _run(client, preset["id"]).json()["launch"]
    again = _run(client, preset["id"], {THRESHOLD: 0.9})
    assert again.status_code == 200
    assert again.json()["existing"] is True
    assert again.json()["launch"]["experiment_id"] == first["experiment_id"]
    # Another member gets their own launch.
    other = _run(client, preset["id"], email=MEMBER2).json()
    assert other["existing"] is False
    assert other["launch"]["experiment_id"] != first["experiment_id"]
    # Once the first one finished, the member may start a new one.
    with session_factory() as s:
        s.get(EvalExperiment, first["experiment_id"]).status = EvalExperimentStatus.COMPLETED
        s.commit()
    third = _run(client, preset["id"]).json()
    assert third["existing"] is False


def test_viewers_cannot_launch(client, session_factory, preset):
    with session_factory() as s:
        s.add(User(id="viewer-1", email=VIEWER, role=UserRole.MEMBER))
        s.flush()
        s.add(ProjectMembership(project_id=P1, user_id="viewer-1", role=ProjectRole.VIEWER))
        s.commit()
    assert _run(client, preset["id"], email=VIEWER).status_code == 403
    assert _run(client, preset["id"], email=OUTSIDER).status_code == 403


# --------------------------------------------------------------------------- status


def test_runs_ahead_counts_our_queue_and_the_remote_queue(client, session_factory, preset):
    mine2 = _run(client, preset["id"], email=MEMBER2).json()["launch"]
    mine = _run(client, preset["id"]).json()["launch"]
    assert mine["runs_ahead"] == 1  # member2's job is first in qym's queue
    assert mine["message"] == "1 run ahead of yours."
    env_id = _jobs(session_factory, mine["experiment_id"])[0].environment_id
    now = utc_now_naive()
    with session_factory() as s:
        s.add(
            EvalRemoteQueueSnapshot(
                environment_id=env_id,
                fetched_at=now,
                items=[
                    {"remote_job_id": "r1", "status": "PENDING", "priority": "NORMAL", "created_at": "2026-12-01T00:00:00"},
                    {"remote_job_id": "r2", "status": "PENDING", "priority": "LOW", "created_at": "2026-12-01T00:00:00"},
                    {"remote_job_id": "r3", "status": "RUNNING", "priority": "HIGH", "created_at": "2026-12-01T00:00:00"},
                ],
            )
        )
        s.commit()
    rows = client.get(f"/v1/projects/{P1}/launch-runs", headers=_headers(MEMBER)).json()["launches"]
    assert [r["runs_ahead"] for r in rows] == [2]  # 1 local + 1 remote NORMAL pending
    # Submitted: only remote jobs before it count.
    with session_factory() as s:
        job = s.query(EvalExperimentJob).filter_by(experiment_id=mine["experiment_id"]).one()
        job.status = EvalJobStatus.SUBMITTED
        job.remote_job_id = "r9"
        snap = s.get(EvalRemoteQueueSnapshot, env_id)
        snap.items = list(snap.items) + [
            {"remote_job_id": "r9", "status": "PENDING", "priority": "NORMAL", "created_at": "2026-12-02T00:00:00"}
        ]
        s.commit()
    rows = client.get(f"/v1/projects/{P1}/launch-runs", headers=_headers(MEMBER)).json()["launches"]
    assert rows[0]["runs_ahead"] == 1 and rows[0]["phase"] == "queued"
    # Managers may list everyone's launches; members only their own.
    everyone = client.get(f"/v1/projects/{P1}/launch-runs?everyone=true", headers=_headers(MANAGER)).json()
    assert {r["experiment_id"] for r in everyone["launches"]} == {
        mine["experiment_id"], mine2["experiment_id"]
    }
    member_everyone = client.get(f"/v1/projects/{P1}/launch-runs?everyone=true", headers=_headers(MEMBER)).json()
    assert len(member_everyone["launches"]) == 1


def test_failed_launch_says_so_plainly_and_hides_the_error_from_members(
    client, session_factory, preset
):
    launch = _run(client, preset["id"]).json()["launch"]
    with session_factory() as s:
        job = s.query(EvalExperimentJob).filter_by(experiment_id=launch["experiment_id"]).one()
        job.status = EvalJobStatus.FAILED
        job.error = "Traceback (most recent call last): boom"
        s.commit()
    (row,) = client.get(f"/v1/projects/{P1}/launch-runs", headers=_headers(MEMBER)).json()["launches"]
    assert row["phase"] == "failed"
    assert row["message"] == "The evaluation failed. Contact the eval team if this repeats."
    assert row["detail"] is None
    (row,) = client.get(
        f"/v1/projects/{P1}/launch-runs?everyone=true", headers=_headers(MANAGER)
    ).json()["launches"]
    assert "boom" in row["detail"]


def test_finished_launch_has_a_readable_summary(client, session_factory, preset):
    launch = _run(client, preset["id"]).json()["launch"]
    with session_factory() as s:
        job = s.query(EvalExperimentJob).filter_by(experiment_id=launch["experiment_id"]).one()
        run = Run(
            id="run-1",
            project_id=P1,
            created_by_user_id="member-1",
            owner_user_id="member-1",
            task="chat",
            dataset="playground_set_v2",
            metrics=["accuracy"],
            experiment_job_id=job.id,
        )
        s.add(run)
        s.flush()
        for index, score in enumerate([1.0, 0.0, 1.0, None]):
            s.add(RunItem(run_id="run-1", item_id=f"i{index}", index=index, input={}))
            s.flush()
            if score is not None:
                s.add(
                    RunItemScore(
                        run_id="run-1", item_id=f"i{index}", metric_name="accuracy", score_numeric=score
                    )
                )
        job.status = EvalJobStatus.SUCCEEDED
        job.run_id = "run-1"
        s.commit()
    (row,) = client.get(f"/v1/projects/{P1}/launch-runs", headers=_headers(MEMBER)).json()["launches"]
    assert row["phase"] == "done" and row["run_id"] == "run-1"
    (metric,) = row["summary"]["metrics"]
    assert metric["label"] == "Correct answers"
    assert (metric["passed"], metric["scored"]) == (2, 3)
    assert metric["mean"] == pytest.approx(2 / 3)


def test_runs_ahead_unit_without_snapshot():
    class Job:
        status = EvalJobStatus.SUBMITTED
        priority = "NORMAL"
        remote_job_id = "x"
        id = "j"

    assert svc.runs_ahead(None, Job(), positions={}, snapshot=None) is None
    Job.status = EvalJobStatus.RUNNING
    assert svc.runs_ahead(None, Job(), positions={}, snapshot={"items": []}) is None


def test_pointer_rules():
    assert svc.pointer_allowed("/env_overrides/ENDPOINT")
    assert svc.pointer_allowed("/evaluator/dataset")
    assert svc.pointer_allowed("/evaluator/config/samples")
    assert not svc.pointer_allowed("/evaluator/config/max_concurrency")
    assert not svc.pointer_allowed("/evaluator/model")
    assert not svc.pointer_allowed("/evaluator/config")
    assert not svc.pointer_allowed("/slot_bindings/x")
    assert not svc.pointer_allowed("env_overrides/x")
    assert not svc.pointer_allowed("/env_overrides")
    doc: dict = {}
    svc.set_pointer(doc, "/a/b~1c", 1)
    assert doc == {"a": {"b/c": 1}} and svc.get_pointer(doc, "/a/b~1c") == 1


def test_a_setting_takes_its_type_from_the_service_schema(client, session_factory, env, conn):
    """A manager who leaves an integer setting as Text still gets a launch the service accepts."""
    version = _add_preset_version(session_factory, env, _spec(conn.id))
    body = _body(env, version)
    body["fields"] = [
        {"pointer": "/evaluator/config/samples", "label": "Passes", "type": "text", "default": "2"},
        {"pointer": THRESHOLD, "label": "Search threshold", "type": "text"},
    ]
    res = client.post(_url(), headers=_headers(MANAGER), json=body)
    assert res.status_code == 200, res.text
    fields = {f["pointer"]: f for f in res.json()["fields"]}
    assert fields["/evaluator/config/samples"]["type"] == "integer"
    assert fields["/evaluator/config/samples"]["default"] == 2
    assert fields[THRESHOLD]["type"] == "number"
    res = _run(client, res.json()["id"], {"/evaluator/config/samples": "3"})
    assert res.status_code == 200, res.text
    (job,) = _jobs(session_factory, res.json()["launch"]["experiment_id"])
    assert job.request_body["evaluator"]["config"]["samples"] == 3
    # A narrower type that the service accepts is kept: a list of numbers for a number setting.
    body["fields"] = [{"pointer": THRESHOLD, "label": "Search threshold", "type": "choice", "options": [0.5, 0.7]}]
    res = client.post(_url(), headers=_headers(MANAGER), json=body | {"name": "Narrow"})
    assert res.status_code == 200, res.text
    assert res.json()["fields"][0]["type"] == "choice"
    assert res.json()["fields"][0]["options"] == [0.5, 0.7]
