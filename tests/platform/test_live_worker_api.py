"""Worker UI controls, permissions and secret-safe responses on both databases."""

from __future__ import annotations

import json
from datetime import date, datetime, timedelta

import pytest
from sqlalchemy import event
from sqlalchemy.orm import Query
from test_live_worker_settings import SECRETS, session_factory, values  # noqa: F401

from qym_platform.db.models import (
    ApiKey,
    AuditLog,
    LiveDay,
    LiveJob,
    LiveSource,
    LiveTurn,
    LiveWorkerEvent,
    LiveWorkerSettings,
    Project,
    ProjectMembership,
    ProjectRole,
    User,
    UserRole,
)
from qym_platform.services import live_worker_settings
from qym_platform.services.live_ingest import record_heartbeat

ADMIN = {"X-User-Email": "owner@example.test"}
BASE = "/api/projects/test/live/worker"
NOW = datetime(2026, 11, 3, 22)
JOB = {
    "kind": "backfill",
    "since_day": "2026-01-01",
    "until_day": "2026-01-31",
    "limit": 2000,
}
REEVALUATE = {"kind": "reevaluate", "trace_id": "trace-1"}
WRITES = [
    ("PUT", "/state", {"state": "paused"}),
    ("PUT", "/key", {"api_key_id": None}),
    ("POST", "/settings", {"values": {}}),
    ("POST", "/settings/1/restore", None),
    ("POST", "/jobs", JOB),
    ("POST", "/jobs", REEVALUATE),
    ("POST", "/jobs/missing/cancel", None),
]
STEPS = ["fetch", "judge", "sql", "chart", "save"]


@pytest.fixture(autouse=True)
def auth(monkeypatch):
    monkeypatch.setenv("QYM_AUTH_MODE", "proxy_headers")
    monkeypatch.setattr("qym_platform.services.live_overview.utcnow", lambda: NOW)


def read(client, **params):
    response = client.get(BASE, headers=ADMIN, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def save(client, values, **extra):
    return client.post(
        BASE + "/settings", headers=ADMIN, json={"values": values, **extra}
    )


def assert_safe(value):
    content = json.dumps(value)
    for secret in [*SECRETS.values(), "gateway-secret"]:
        assert secret not in content
    assert "secrets_encrypted" not in content
    assert "key_hash" not in content


@pytest.mark.parametrize(
    "control, running, model_ids",
    [
        ("legacy", None, []),
        ({}, {}, []),
        ({"models": "legacy"}, {"models": "legacy"}, []),
        ({"models": {"ids": "judge-a"}}, {"models": {"ids": "judge-a"}}, []),
        (
            {"models": {"ids": ["judge-a", 1]}},
            {"models": {"ids": ["judge-a", 1]}},
            [],
        ),
        (
            {"models": {"ids": ["judge-a"]}},
            {"models": {"ids": ["judge-a"]}},
            ["judge-a"],
        ),
    ],
)
def test_read_defensive_worker_metadata(
    client, session_factory, control, running, model_ids
):
    with session_factory() as db:
        record_heartbeat(
            db, db.get(LiveSource, "source"), NOW, None, None, {"control": control}, NOW
        )
        db.commit()
    body = read(client)
    assert body["running"] == running
    assert body["model_ids"] == model_ids


@pytest.mark.parametrize(
    "job",
    [
        {"id": "active", "kind": "backfill", "progress": {}},  # Old worker.
        {"waiting_reason": "worker paused", "blocked_job_id": "queued-job"},
        {
            "id": "active",
            "kind": "backfill",
            "progress": {},
            "waiting_reason": "another job is running",
            "blocked_job_id": "queued-job",
        },
    ],
)
def test_read_preserves_heartbeat_job_waiting_reason(client, session_factory, job):
    control = {"state": "paused", "errors_last_hour": 0, "last_error": None, "job": job}
    with session_factory() as db:
        record_heartbeat(
            db, db.get(LiveSource, "source"), NOW, None, None, {"control": control}, NOW
        )
        db.commit()
        assert db.get(LiveSource, "source").worker["control"]["job"] == job
    assert read(client)["running"] == control


def test_read_without_version_and_with_version(client, session_factory, values):
    body = read(client)
    assert body == {
        "state": {"desired": "running", "changed_at": None, "changed_by": None},
        "running": None,
        "worker": {},
        "stale": True,
        "status": {
            "desired_state": "running",
            "worker_key_set": False,
            "errors_last_hour": 0,
            "id": "source",
            "key": "worker",
            "name": "Worker",
            "environment": "test",
            "product": None,
            "day_key_timezone": "UTC",
            "stale": True,
            "seconds_since_heartbeat": None,
            "last_heartbeat_at": None,
            "last_poll_at": None,
            "last_turn_at": None,
            "today": "2026-11-03",
            "worker": {},
        },
        "today": {
            "day": "2026-11-03",
            "turns_seen": 0,
            "evaluated": 0,
            "failed": 0,
            "in_qym": 0,
        },
        "worker_key": None,
        "api_keys": [],
        "settings": None,
        "versions": [],
        "jobs": [],
        "connections": [
            {
                "id": "connection",
                "name": "Gateway",
                "base_url": "https://gateway.example/v1",
                "api_key_last4": "",
            }
        ],
        "model_ids": [],
    }
    assert save(client, values, secrets=SECRETS).status_code == 201
    control = {
        "models": {"ids": ["judge-a"]},
        "settings_version_applied": 1,
        "verification": {
            "version": 1,
            "checks": {
                "database.connect": "ok",
                "langfuse.auth": "ok",
                "gateway.models": "ok",
                "dataiku.auth": "ok",
            },
        },
    }
    with session_factory() as db:
        source = db.get(LiveSource, "source")
        record_heartbeat(
            db,
            source,
            NOW,
            NOW - timedelta(seconds=30),
            None,
            {"control": control, "worker_version": "2", "eval_code_version": "abc"},
            NOW,
        )
        # Many distinct creators make accidental per-row lookups visible.
        for i in range(55):
            db.add(
                User(
                    id=f"creator-{i}",
                    email=f"creator-{i}@test",
                    display_name=f"Creator {i}",
                    role=UserRole.MEMBER,
                )
            )
        db.flush()
        for i in range(55):
            db.add(
                LiveWorkerSettings(
                    source_id=source.id,
                    version=i + 2,
                    values=values,
                    secret_hints={"database_password": "5678"},
                    secrets_encrypted={},
                    created_by_user_id=f"creator-{i}",
                )
            )
            db.add(
                LiveJob(
                    source_id=source.id,
                    kind="backfill",
                    status="done",
                    requested_by_user_id=f"creator-{i}",
                    requested_at=NOW + timedelta(seconds=i),
                    updated_at=NOW + timedelta(minutes=1, seconds=i),
                )
            )
        db.commit()
        engine = db.get_bind()
    user_queries = []

    def count_users(conn, cursor, statement, parameters, context, many):
        if statement.lstrip().startswith("SELECT") and "FROM users" in statement:
            user_queries.append(statement)

    event.listen(engine, "before_cursor_execute", count_users)
    try:
        body = read(client, source="worker")
    finally:
        event.remove(engine, "before_cursor_execute", count_users)
    assert body["running"] == control
    assert body["worker"] == {
        "control": control,
        "worker_version": "2",
        "eval_code_version": "abc",
    }
    assert body["stale"] is False
    assert body["status"]["stale"] is False
    assert body["status"]["last_heartbeat_at"] == "2026-11-03T22:00:00Z"
    assert body["status"]["last_poll_at"] == "2026-11-03T21:59:30Z"
    assert body["status"]["worker"] == body["worker"]
    assert body["model_ids"] == ["judge-a"]
    assert body["settings"]["version"] == 56
    assert body["settings"]["created_by"] == "Creator 54"
    assert [v["version"] for v in body["versions"]] == list(range(56, 6, -1))
    # Even the oldest visible version is compared to its predecessor outside the window.
    assert all(v["changed_sections"] == [] for v in body["versions"])
    assert len(body["jobs"]) == 20
    assert [j["requested_by"] for j in body["jobs"]] == [
        f"Creator {i}" for i in range(54, 34, -1)
    ]
    assert [j["updated_at"] for j in body["jobs"]] == [
        f"2026-11-03T22:01:{i:02d}Z" for i in range(54, 34, -1)
    ]
    assert len(user_queries) <= 3, user_queries
    assert_safe(body)
    assert (
        client.get(BASE, headers=ADMIN, params={"source": "missing"}).status_code == 404
    )


def test_read_version_changes_are_section_names_only(client, session_factory, values):
    assert save(client, values, secrets=SECRETS).status_code == 201
    values["models"]["judge_a"] = "other-judge"
    values["evaluation"]["parallel_turns"] = 3
    assert save(client, values, note="Two sections changed").status_code == 201
    assert save(client, values, secrets=SECRETS, note="Same secrets").status_code == 201
    body = read(client)
    assert [row["changed_sections"] for row in body["versions"]] == [
        [],
        ["evaluation", "models"],
        list(live_worker_settings.SETTINGS_SECTIONS),
    ]
    assert_safe(body)
    for row in body["versions"]:
        assert set(row) == {
            "version",
            "created_at",
            "created_by",
            "created_by_user_id",
            "note",
            "changed_sections",
        }


@pytest.mark.parametrize("jobs_limit", [1, 50, 200])
def test_read_jobs_limit(client, session_factory, jobs_limit):
    with session_factory() as db:
        for i in range(205):
            db.add(
                LiveJob(
                    id=f"job-{i}",
                    source_id="source",
                    kind="backfill",
                    status="done",
                    requested_at=NOW + timedelta(seconds=i),
                )
            )
        db.commit()
    jobs = read(client, jobs_limit=jobs_limit)["jobs"]
    assert [job["id"] for job in jobs] == [
        f"job-{i}" for i in range(204, 204 - jobs_limit, -1)
    ]


@pytest.mark.parametrize("jobs_limit", [0, 201])
def test_read_jobs_limit_bounds(client, jobs_limit):
    response = client.get(BASE, headers=ADMIN, params={"jobs_limit": jobs_limit})
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.parametrize("with_day", [False, True])
@pytest.mark.parametrize(
    "zone", ["Asia/Riyadh", "UTC", "Unknown/Timezone", "/UTC", "Asia", "+03:00"]
)
def test_read_today_uses_source_timezone_and_selected_source(
    client, session_factory, monkeypatch, with_day, zone
):
    now = datetime(2026, 11, 3, 22, 30)
    monkeypatch.setattr("qym_platform.services.live_overview.utcnow", lambda: now)
    today = now.date() + timedelta(days=1 if zone == "Asia/Riyadh" else 0)
    with session_factory() as db:
        # At 22:30 UTC it is already November 4 in Riyadh.
        db.get(LiveSource, "source").day_key_timezone = zone
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        db.flush()
        for source_id, day, seen, evaluated, failed, count in [
            ("source", NOW.date(), 12, 9, 2, 3),
            ("source", NOW.date() + timedelta(days=1), 100, 90, 10, 2),
            ("second", NOW.date(), 200, 180, 20, 4),
        ]:
            if with_day or day != today or source_id != "source":
                db.add(
                    LiveDay(
                        source_id=source_id,
                        day=day,
                        turns_seen=seen,
                        evaluated=evaluated,
                        failed=failed,
                    )
                )
            for i in range(count):
                db.add(
                    LiveTurn(
                        source_id=source_id,
                        day=day,
                        turn_id=f"{day}-{i}",
                        turn_at=NOW,
                        status="completed",
                        question="Question",
                    )
                )
        db.commit()
    body = read(client, source="worker")
    assert body["status"]["day_key_timezone"] == (
        "Asia/Riyadh" if zone == "Asia/Riyadh" else "UTC"
    )
    seen, evaluated, failed, count = (
        (100, 90, 10, 2) if zone == "Asia/Riyadh" else (12, 9, 2, 3)
    )
    assert body["today"] == {
        "day": today.isoformat(),
        "turns_seen": seen if with_day else 0,
        "evaluated": evaluated if with_day else 0,
        "failed": failed if with_day else 0,
        "in_qym": count,
    }
    second = read(client, source="second")
    assert second["status"]["day_key_timezone"] == "UTC"
    assert second["today"] == {
        "day": "2026-11-03",
        "turns_seen": 200,
        "evaluated": 180,
        "failed": 20,
        "in_qym": 4,
    }


def test_state_round_trip_and_audit(client, session_factory):
    response = client.put(BASE + "/state", headers=ADMIN, json={"state": "paused"})
    assert response.status_code == 200, response.text
    assert response.json()["state"] == {
        "desired": "paused",
        "changed_at": "2026-11-03T22:00:00Z",
        "changed_by": "Owner",
    }
    assert read(client)["state"] == response.json()["state"]
    assert (
        client.put(BASE + "/state", headers=ADMIN, json={"state": "paused"}).status_code
        == 200
    )
    with session_factory() as db:
        row = db.query(AuditLog).filter_by(action="live.worker.state").one()
        assert (row.actor_user_id, row.entity_type, row.entity_id) == (
            "u",
            "live_source",
            "source",
        )
        assert row.before == {"state": "running"}
        assert row.after == {"state": "paused"}
        assert_safe([row.before, row.after])
    assert (
        client.put(
            BASE + "/state", headers=ADMIN, json={"state": "running"}
        ).status_code
        == 200
    )
    assert read(client)["state"]["desired"] == "running"
    with session_factory() as db:
        headers = seed_member(db, ProjectRole.MEMBER)
    response = client.put(BASE + "/state", headers=headers, json={"state": "paused"})
    assert response.status_code == 200, response.text
    assert response.json()["state"]["changed_by"] == "Member"


def test_key_set_clear_foreign_and_revoked(client, session_factory):
    with session_factory() as db:
        db.add(Project(id="other", slug="other", name="Other", created_by_user_id="u"))
        db.flush()
        for key, project, name, revoked in [
            ("a", "p", "Zulu", None),
            ("b", "p", "Alpha", None),
            ("foreign", "other", "Foreign", None),
            ("revoked", "p", "Revoked", NOW),
            ("runner", "p", "RCA runner", None),
        ]:
            db.add(
                ApiKey(
                    id=key,
                    project_id=project,
                    user_id="u",
                    name=name,
                    prefix=f"prefix-{key}",
                    key_hash=b"hash",
                    revoked_at=revoked,
                    # An RCA runner key works only on the runner's routes.
                    kind="rca_runner" if key == "runner" else "user",
                )
            )
        db.commit()
    response = client.put(BASE + "/key", headers=ADMIN, json={"api_key_id": "a"})
    assert response.status_code == 200, response.text
    assert response.json()["worker_key"] == {
        "id": "a",
        "name": "Zulu",
        "prefix": "prefix-a",
        "changed_at": "2026-11-03T22:00:00Z",
        "changed_by": "Owner",
    }
    assert read(client)["worker_key"] == response.json()["worker_key"]
    assert [k["name"] for k in read(client)["api_keys"]] == ["Alpha", "Zulu"]
    with session_factory() as db:
        db.get(ApiKey, "a").revoked_at = NOW
        db.commit()
    assert read(client)["worker_key"] is None
    response = client.put(BASE + "/key", headers=ADMIN, json={"api_key_id": None})
    assert response.status_code == 200
    assert response.json() == {"worker_key": None}
    for key in ("foreign", "revoked", "missing", "runner"):
        response = client.put(BASE + "/key", headers=ADMIN, json={"api_key_id": key})
        assert response.status_code == 422
        assert response.json()["detail"] == "api key not found"
        assert response.json()["error"]["code"] == "api_key_not_found"
    with session_factory() as db:
        rows = (
            db.query(AuditLog)
            .filter_by(action="live.worker.key")
            .order_by(AuditLog.created_at)
            .all()
        )
        assert len(rows) == 2
        assert rows[0].before == {"prefix": None}
        assert rows[0].after == {"prefix": "prefix-a"}
        assert rows[1].after == {"prefix": None}


def test_settings_save_returns_version_and_hints_only(client, session_factory, values):
    response = save(client, values, secrets=SECRETS, note="Initial")
    assert response.status_code == 201, response.text
    assert response.json() == {"version": 1}
    body = read(client)
    assert body["settings"]["secret_hints"] == {
        "langfuse_secret_key": "1234",
        "database_password": "5678",
    }
    assert body["settings"]["created_by"] == "Owner"
    assert_safe(body)
    assert save(client, values, note="Next").status_code == 201
    with session_factory() as db:
        rows = (
            db.query(AuditLog)
            .filter_by(action="live.worker.settings")
            .order_by(AuditLog.created_at, AuditLog.id)
            .all()
        )
        assert len(rows) == 2
        by_version = {r.after["version"]: r for r in rows}
        assert by_version[1].before == {}
        assert set(by_version[1].after) == {"version", "values", "secret_hints"}
        assert by_version[2].before == by_version[1].after
        assert_safe([[r.before, r.after] for r in rows])


def test_save_omitted_secret_keeps_previous_token(client, session_factory, values):
    assert save(client, values, secrets=SECRETS).status_code == 201
    assert save(client, values).status_code == 201
    with session_factory() as db:
        source = db.get(LiveSource, "source")
        versions = live_worker_settings.list_versions(db, source)
        assert versions[0].secrets_encrypted == versions[1].secrets_encrypted
        resolved, errors = live_worker_settings.resolved_secrets(
            db, source, versions[0]
        )
        assert errors == []
        assert all(resolved[k] == v for k, v in SECRETS.items())


def test_settings_409_without_encryption_key(
    client, session_factory, values, monkeypatch
):
    monkeypatch.delenv("QYM_LLM_CONFIG_ENCRYPTION_KEY")
    response = save(client, values, secrets=SECRETS)
    assert response.status_code == 409
    assert response.json()["detail"] == "encryption key not configured"
    assert response.json()["error"]["code"] == "encryption_key_not_configured"
    with session_factory() as db:
        assert db.query(LiveWorkerSettings).count() == 0
        assert db.query(AuditLog).count() == 0


def test_evaluator_traces_save_and_read(client, session_factory, values):
    values["evaluator_traces"] = {
        "enabled": True,
        "host": "https://traces.example",
        "public_key": "pk-traces",
    }
    secret = "traces-secret-9012"
    response = save(
        client, values, secrets={**SECRETS, "evaluator_traces_secret_key": secret}
    )
    assert response.status_code == 201, response.text
    body = read(client)
    assert body["settings"]["values"] == values
    assert body["settings"]["secret_hints"]["evaluator_traces_secret_key"] == "9012"
    for payload in (response.json(), body):
        assert_safe(payload)
        assert secret not in json.dumps(payload)


@pytest.mark.parametrize("field", ["host", "public_key", "evaluator_traces_secret_key"])
def test_evaluator_traces_incomplete_422(client, session_factory, values, field):
    section = {
        "enabled": True,
        "host": "https://traces.example",
        "public_key": "pk-traces",
    }
    secrets = {**SECRETS, "evaluator_traces_secret_key": "traces-secret-9012"}
    if field == "evaluator_traces_secret_key":
        secrets.pop(field)
        loc = ["body", "secrets", field]
    else:
        section.pop(field)
        loc = ["body", "values", "evaluator_traces", field]
    values["evaluator_traces"] = section
    response = save(client, values, secrets=secrets)
    assert response.status_code == 422, response.text
    body = response.json()
    assert body["error"]["code"] == "validation_error"
    assert body["detail"] == body["error"]["details"]
    assert len(body["detail"]) == 1
    assert body["detail"][0]["loc"] == loc
    assert_safe(body)
    assert "traces-secret-9012" not in response.text


def test_evaluator_traces_legacy_read_restore_and_save(client, session_factory, values):
    assert save(client, values, secrets=SECRETS).status_code == 201
    legacy = {key: value for key, value in values.items() if key != "evaluator_traces"}
    with session_factory() as db:
        db.query(LiveWorkerSettings).one().values = legacy
        db.commit()
    assert read(client)["settings"]["values"] == legacy
    response = client.post(BASE + "/settings/1/restore", headers=ADMIN)
    assert response.status_code == 201, response.text
    assert read(client)["settings"]["values"] == legacy
    assert save(client, legacy).status_code == 201
    assert read(client)["settings"]["values"] == values


def test_settings_422_field_path(client, session_factory, values):
    values["evaluation"]["parallel_turns"] = 9
    response = save(client, values, secrets=SECRETS)
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "validation_error"
    assert response.json()["error"]["details"][0]["loc"] == [
        "body",
        "values",
        "evaluation",
        "parallel_turns",
    ]
    assert response.json()["detail"] == response.json()["error"]["details"]
    values["evaluation"]["parallel_turns"] = 2
    for secrets, field in [
        ({}, "database_password"),
        ({**SECRETS, "unknown": "secret"}, "unknown"),
    ]:
        response = save(client, values, secrets=secrets)
        assert response.status_code == 422
        assert response.json()["detail"][0]["loc"] == ["body", "secrets", field]
        assert response.json()["detail"][0]["type"] == "value_error"
        assert_safe(response.json())
    values["models"]["connection_id"] = "missing"
    response = save(client, values, secrets=SECRETS)
    assert response.status_code == 422
    assert response.json()["detail"][0]["loc"] == [
        "body",
        "values",
        "models",
        "connection_id",
    ]


def test_restore_creates_new_version(client, session_factory, values):
    assert save(client, values, secrets=SECRETS).status_code == 201
    values["evaluation"]["parallel_turns"] = 5
    assert save(client, values).status_code == 201
    response = client.post(BASE + "/settings/1/restore", headers=ADMIN)
    assert response.status_code == 201, response.text
    assert response.json() == {"version": 3}
    assert read(client)["settings"]["values"]["evaluation"]["parallel_turns"] == 2
    with session_factory() as db:
        row = db.query(AuditLog).filter_by(action="live.worker.restore").one()
        assert (row.before["version"], row.after["version"]) == (2, 3)
        assert_safe([row.before, row.after])
    assert client.post(BASE + "/settings/99/restore", headers=ADMIN).status_code == 404


def test_jobs_create_validations(client, session_factory, monkeypatch):
    cases = [
        ({"until_day": "2025-12-31"}, "until_day before since_day"),
        ({"until_day": "2026-02-01"}, "At most 31 days per job"),
        ({"limit": 0}, "limit must be 1 to 2000"),
        ({"limit": 2001}, "limit must be 1 to 2000"),
        ({"redo": ["failed", "failed"]}, "redo must not contain duplicate labels"),
        ({"redo": ["all", "all"]}, "redo must not contain duplicate labels"),
        ({"redo": ["all", "failed"]}, "redo all must not be combined with others"),
        (
            {"redo": ["inconclusive", "all"]},
            "redo all must not be combined with others",
        ),
        (
            {"since_day": "2026-11-05", "until_day": "2026-11-05"},
            "until_day in the future",
        ),
    ]
    for changes, message in cases:
        response = client.post(BASE + "/jobs", headers=ADMIN, json={**JOB, **changes})
        assert response.status_code == 422, response.text
        assert response.json()["detail"] == message
        assert response.json()["error"]["code"] == "validation_error"
    response = client.post(BASE + "/jobs", headers=ADMIN, json=JOB)
    assert response.status_code == 201, response.text
    assert response.json()["status"] == "queued"
    assert response.json()["requested_by"] == "Owner"
    assert response.json()["params"]["redo"] == ["failed"]
    duplicate = client.post(BASE + "/jobs", headers=ADMIN, json=JOB)
    assert duplicate.status_code == 409
    assert duplicate.json()["detail"] == "a backfill job is already queued or running"
    assert duplicate.json()["error"]["code"] == "conflict"
    with session_factory() as db:
        db.get(LiveJob, response.json()["id"]).status = "running"
        db.commit()
    assert client.post(BASE + "/jobs", headers=ADMIN, json=JOB).status_code == 409
    preview = client.post(
        BASE + "/jobs", headers=ADMIN, json={**JOB, "kind": "backfill_preview"}
    )
    assert preview.status_code == 201, preview.text
    assert preview.json()["params"]["redo"] == ["failed"]
    with session_factory() as db:
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        row = db.query(AuditLog).filter_by(action="live.worker.job").first()
        assert row.after == response.json()["params"]
        db.commit()
    assert (
        client.post(BASE + "/jobs?source=second", headers=ADMIN, json=JOB).status_code
        == 201
    )
    monkeypatch.setenv("QYM_LIVE_JOB_MAX_DAYS", "2")
    assert (
        client.post(BASE + "/jobs", headers=ADMIN, json=JOB).json()["detail"]
        == "At most 2 days per job"
    )


@pytest.mark.parametrize("kind", ["backfill", "backfill_preview"])
@pytest.mark.parametrize(
    "redo",
    [None, [], ["failed"], ["inconclusive"], ["failed", "inconclusive"], ["all"]],
)
def test_jobs_redo(client, session_factory, kind, redo):
    response = client.post(
        BASE + "/jobs", headers=ADMIN, json={**JOB, "kind": kind, "redo": redo}
    )
    assert response.status_code == 201, response.text
    expected = ["failed"] if redo is None else redo
    assert response.json()["params"]["redo"] == expected
    assert read(client)["jobs"][0]["params"]["redo"] == expected
    assert read(client)["jobs"][0]["params"]["limit"] == JOB["limit"]
    with session_factory() as db:
        assert db.get(LiveJob, response.json()["id"]).params["redo"] == expected


@pytest.mark.parametrize("kind", ["backfill", "backfill_preview"])
def test_jobs_redo_unknown_label(client, kind):
    response = client.post(
        BASE + "/jobs", headers=ADMIN, json={**JOB, "kind": kind, "redo": ["success"]}
    )
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "validation_error"


@pytest.mark.parametrize("stale_precheck", [False, True])
def test_jobs_duplicate_insert_is_409(
    client, session_factory, monkeypatch, stale_precheck
):
    with session_factory() as db:
        db.add(LiveJob(source_id="source", kind="backfill", status="queued"))
        db.commit()
    if stale_precheck:
        original_first = Query.first

        def first(query):
            if query.column_descriptions[0]["expr"] is LiveJob.id:
                return None
            return original_first(query)

        monkeypatch.setattr(Query, "first", first)
    response = client.post(BASE + "/jobs", headers=ADMIN, json=JOB)
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == "a backfill job is already queued or running"
    if stale_precheck:
        from qym_platform.services.live_jobs import JobError, create_job
        from qym_platform.settings import PlatformSettings

        with session_factory() as db:
            source = db.get(LiveSource, "source")
            source.desired_state = "paused"
            with pytest.raises(JobError) as error:
                create_job(
                    db,
                    source,
                    "backfill",
                    date(2026, 1, 1),
                    date(2026, 1, 31),
                    2000,
                    PlatformSettings(),
                    "u",
                    NOW,
                )
            assert error.value.status == 409
            assert db.is_active
            db.commit()
        with session_factory() as db:
            assert db.get(LiveSource, "source").desired_state == "paused"
            assert db.query(LiveJob).count() == 1


@pytest.mark.parametrize("zone", ["UTC+03:00", "Asia"])
def test_jobs_unknown_timezone_is_422(client, session_factory, zone):
    with session_factory() as db:
        db.get(LiveSource, "source").day_key_timezone = zone
        db.commit()
    response = client.post(BASE + "/jobs", headers=ADMIN, json=JOB)
    assert response.status_code == 422, response.text
    assert response.json()["detail"] == "source timezone not recognised"


def test_jobs_params_are_utc_bounds_of_the_source_timezone(client, session_factory):
    with session_factory() as db:
        db.get(LiveSource, "source").day_key_timezone = "Asia/Riyadh"
        db.commit()
    # 22:00 UTC on November 3 is already November 4 in Riyadh.
    response = client.post(
        BASE + "/jobs",
        headers=ADMIN,
        json={**JOB, "since_day": "2026-11-04", "until_day": "2026-11-04"},
    )
    assert response.status_code == 201, response.text
    assert response.json()["params"] == {
        "since_day": "2026-11-04",
        "until_day": "2026-11-04",
        "limit": 2000,
        "redo": ["failed"],
        "since": "2026-11-03T21:00:00Z",
        "until": "2026-11-04T20:59:59.999999Z",
    }


def test_jobs_cancel_queued_running_terminal(client, session_factory):
    with session_factory() as db:
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        db.flush()
        for status in ("queued", "running", "done", "failed", "cancelled"):
            db.add(
                LiveJob(
                    id=status,
                    source_id="source",
                    kind="backfill_preview" if status == "running" else "backfill",
                    status=status,
                )
            )
        db.add(
            LiveJob(id="foreign", source_id="second", kind="backfill", status="queued")
        )
        db.commit()
    for status in ("queued", "running"):
        response = client.post(BASE + f"/jobs/{status}/cancel", headers=ADMIN)
        assert response.status_code == 200, response.text
        job = response.json()
        assert job["status"] == ("cancelled" if status == "queued" else "running")
        assert job["cancel_requested"] is (status == "running")
        assert job["finished_at"] == (
            "2026-11-03T22:00:00Z" if status == "queued" else None
        )
    for status in ("done", "failed", "cancelled", "queued"):
        response = client.post(BASE + f"/jobs/{status}/cancel", headers=ADMIN)
        assert response.status_code == 409
        assert response.json()["detail"] == "job already finished"
    for job_id in ("missing", "foreign"):
        assert (
            client.post(BASE + f"/jobs/{job_id}/cancel", headers=ADMIN).status_code
            == 404
        )
    with session_factory() as db:
        assert (
            db.query(AuditLog).filter_by(action="live.worker.job.cancel").count() == 2
        )


def test_events_list_filters_and_limit(client, session_factory):
    with session_factory() as db:
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        db.flush()
        for i in range(205):
            db.add(
                LiveWorkerEvent(
                    source_id="source" if i < 204 else "second",
                    level="error" if i % 2 else "info",
                    component="database" if i % 3 else "langfuse",
                    code="connect",
                    message=f"Event {i}",
                    details={"attempt": i, "langfuse_secret_key": "sk"},
                    fingerprint=str(i),
                    count=2,
                    first_at=NOW,
                    last_at=NOW + timedelta(seconds=i),
                )
            )
        db.commit()
    response = client.get(BASE + "/events", headers=ADMIN)
    assert response.status_code == 200
    rows = response.json()["events"]
    assert response.json()["total"] == 204
    assert response.json()["page"] == 1
    assert response.json()["limit"] == 50
    assert len(rows) == 50
    assert rows[0]["message"] == "Event 203"
    assert all(row["details"] == {"attempt": 203 - i} for i, row in enumerate(rows))
    assert set(rows[0]) == {
        "id",
        "level",
        "component",
        "code",
        "message",
        "details",
        "count",
        "first_at",
        "last_at",
    }
    assert rows[0]["first_at"] == "2026-11-03T22:00:00Z"
    for filters, total in (
        ({"component": "database"}, 136),
        ({"level": "error"}, 102),
        ({"component": "database", "level": "error"}, 68),
    ):
        body = client.get(
            BASE + "/events", headers=ADMIN, params={**filters, "limit": 200}
        ).json()
        assert body["total"] == total
        rows = body["events"]
        assert rows
        assert all(all(row[k] == v for k, v in filters.items()) for row in rows)
        assert [r["last_at"] for r in rows] == sorted(
            [r["last_at"] for r in rows], reverse=True
        )
    assert (
        len(client.get(BASE + "/events?limit=200", headers=ADMIN).json()["events"])
        == 200
    )
    assert client.get(BASE + "/events?limit=201", headers=ADMIN).status_code == 422
    assert client.get(BASE + "/events?page=0", headers=ADMIN).status_code == 422
    page = client.get(BASE + "/events?limit=10&page=2", headers=ADMIN).json()
    assert page["total"] == 204
    assert page["page"] == 2
    assert page["limit"] == 10
    assert [row["message"] for row in page["events"]] == [
        f"Event {i}" for i in range(193, 183, -1)
    ]
    assert client.get(BASE + "/events?limit=10&page=22", headers=ADMIN).json() == {
        "events": [],
        "total": 204,
        "page": 22,
        "limit": 10,
    }
    assert client.get(BASE + "/events?component=missing", headers=ADMIN).json() == {
        "events": [],
        "total": 0,
        "page": 1,
        "limit": 50,
    }


def test_events_filter_multiple_components_and_levels_before_paging(
    client, session_factory
):
    with session_factory() as db:
        for i in range(30):
            db.add(
                LiveWorkerEvent(
                    source_id="source",
                    level=["error", "warning", "info"][i % 3],
                    component=["gateway", "dataiku", "judge"][i % 5 % 3],
                    code="connect",
                    message=f"Event {i}",
                    details={},
                    fingerprint=str(i),
                    count=1,
                    first_at=NOW,
                    last_at=NOW + timedelta(seconds=i),
                )
            )
        db.commit()
    filters = {"component": ["gateway", "dataiku"], "level": ["error", "warning"]}
    expected = [i for i in range(29, -1, -1) if i % 3 != 2 and i % 5 % 3 != 2]
    for page in (1, 2, 3):
        response = client.get(
            BASE + "/events",
            headers=ADMIN,
            params={**filters, "limit": 10, "page": page},
        )
        assert response.status_code == 200
        body = response.json()
        assert body["total"] == len(expected)
        assert body["page"] == page
        assert body["limit"] == 10
        assert [row["message"] for row in body["events"]] == [
            f"Event {i}" for i in expected[(page - 1) * 10 : page * 10]
        ]
        assert all(
            row["component"] in filters["component"]
            and row["level"] in filters["level"]
            for row in body["events"]
        )


def seed_member(db, role, project_id="p"):
    db.add(
        User(
            id="member",
            email="member@test",
            display_name="Member",
            role=UserRole.MEMBER,
        )
    )
    db.flush()
    db.add(ProjectMembership(project_id=project_id, user_id="member", role=role))
    db.commit()
    return {"X-User-Email": "member@test"}


def test_viewer_is_403_on_every_write(client, session_factory):
    with session_factory() as db:
        headers = seed_member(db, ProjectRole.VIEWER)
    assert client.get(BASE, headers=headers).status_code == 200
    assert client.get(BASE + "/activity", headers=headers).status_code == 200
    for method, path, body in WRITES:
        response = client.request(method, BASE + path, headers=headers, json=body)
        assert response.status_code == 403, response.text


def test_archived_is_409_on_every_write(client, session_factory):
    with session_factory() as db:
        db.get(Project, "p").is_active = False
        db.commit()
    assert read(client)["settings"] is None
    for method, path, body in WRITES:
        response = client.request(method, BASE + path, headers=ADMIN, json=body)
        assert response.status_code == 409, response.text
        assert response.headers["X-Qym-Project-State"] == "archived"


def test_other_project_member_is_404(client, session_factory):
    with session_factory() as db:
        db.add(Project(id="other", slug="other", name="Other", created_by_user_id="u"))
        db.flush()
        headers = seed_member(db, ProjectRole.MEMBER, "other")
    for method, path, body in [
        ("GET", "", None),
        ("GET", "/activity", None),
        ("GET", "/events", None),
        *WRITES,
    ]:
        response = client.request(method, BASE + path, headers=headers, json=body)
        assert response.status_code == 404, response.text


@pytest.mark.parametrize(
    "heartbeat_age, job_age, cancelled",
    [
        (120, 1, True),
        (121, 1, True),
        (119, 600, False),
        (0, 600, False),
        (None, 120, True),
        (None, 119, False),
    ],
)
def test_cancel_running_uses_worker_heartbeat_or_job_update(
    client, session_factory, heartbeat_age, job_age, cancelled
):
    from qym_platform.services.live_jobs import JobError, report_progress

    with session_factory() as db:
        source = db.get(LiveSource, "source")
        source.last_heartbeat_at = (
            NOW - timedelta(seconds=heartbeat_age)
            if heartbeat_age is not None
            else None
        )
        db.add(
            LiveJob(
                id="stalled",
                source_id=source.id,
                kind="backfill",
                status="running",
                updated_at=NOW - timedelta(seconds=job_age),
            )
        )
        db.commit()
    response = client.post(BASE + "/jobs/stalled/cancel", headers=ADMIN)
    assert response.status_code == 200, response.text
    job = response.json()
    assert job["cancel_requested"] is True
    assert job["status"] == ("cancelled" if cancelled else "running")
    assert bool(job["finished_at"]) is cancelled
    assert job["error"] == (
        "cancelled while the worker was not responding" if cancelled else None
    )
    assert client.post(BASE + "/jobs", headers=ADMIN, json=JOB).status_code == (
        201 if cancelled else 409
    )
    with session_factory() as db:
        for status in (
            ["running", "done", "failed", "cancelled"] if cancelled else ["running"]
        ):
            with pytest.raises(JobError) as exc:
                report_progress(
                    db, db.get(LiveSource, "source"), "stalled", status, {}, None, NOW
                )
            assert exc.value.status == 409


@pytest.mark.parametrize("redo", [["failed", "failed"], ["all", "failed"]])
def test_preview_rejects_invalid_redo_combinations(client, redo):
    response = client.post(
        BASE + "/jobs",
        headers=ADMIN,
        json={**JOB, "kind": "backfill_preview", "redo": redo},
    )
    assert response.status_code == 422, response.text


@pytest.mark.parametrize("with_day", [False, True])
def test_read_today_uses_source_day_and_selected_source(
    client, session_factory, with_day
):
    with session_factory() as db:
        # 22:00 UTC on November 3 is already November 4 in the source timezone;
        # the strip reports the source's today, not the UTC day.
        db.get(LiveSource, "source").day_key_timezone = "Asia/Riyadh"
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        db.flush()
        today = NOW.date() + timedelta(days=1)
        for source_id, day, seen, evaluated, failed, count in [
            ("source", today, 12, 9, 2, 3),
            ("source", NOW.date(), 100, 90, 10, 2),
            ("second", today, 200, 180, 20, 4),
        ]:
            if with_day or day != today or source_id != "source":
                db.add(
                    LiveDay(
                        source_id=source_id,
                        day=day,
                        turns_seen=seen,
                        evaluated=evaluated,
                        failed=failed,
                    )
                )
            for i in range(count):
                db.add(
                    LiveTurn(
                        source_id=source_id,
                        day=day,
                        turn_id=f"{day}-{i}",
                        turn_at=NOW,
                        status="completed",
                        question="Question",
                    )
                )
        db.commit()
    assert read(client, source="worker")["today"] == {
        "day": "2026-11-04",
        "turns_seen": 12 if with_day else 0,
        "evaluated": 9 if with_day else 0,
        "failed": 2 if with_day else 0,
        "in_qym": 3,
    }


def seed_turn(db, turn_id="trace-1", source_id="source"):
    db.add(
        LiveTurn(
            source_id=source_id,
            day=date(2026, 11, 3),
            turn_id=turn_id,
            turn_at=datetime(2026, 11, 3, 9),
            status="completed",
            question="Question",
        )
    )


def slot(kind, **changes):
    return {
        "kind": kind,
        "job_id": None,
        "trace_id": None,
        "step": None,
        "step_index": None,
        "step_count": 5,
        "done": None,
        "total": None,
        "started_at": "2026-11-03T21:59:00.000001Z",
        "reported_at": "2026-11-03T21:59:57.5Z",
        **changes,
    }


def report(db, control, at=NOW, last_poll_at=None):
    record_heartbeat(
        db,
        db.get(LiveSource, "source"),
        at,
        last_poll_at,
        None,
        {"control": control},
        at,
    )
    db.commit()


def activity(client, **params):
    response = client.get(BASE + "/activity", headers=ADMIN, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_activity_before_any_report(client, session_factory):
    assert activity(client) == {
        "server_time": "2026-11-03T22:00:00Z",
        "worker": {
            "state": "waiting",
            "reason": None,
            "last_report_at": None,
            "stale": True,
            "last_poll_at": None,
            "poll_interval_s": None,
        },
        "activity": None,
        "job": None,
    }


def test_activity_passes_the_worker_report_through(client, session_factory):
    job_slot = slot(
        "backfill",
        job_id="running-job",
        trace_id="trace-1",
        step="judge",
        step_index=2,
        done=7,
        total=20,
    )
    live_slot = slot("live", done=0, total=2, step="fetch", step_index=1)
    with session_factory() as db:
        db.add(
            LiveJob(
                id="running-job",
                source_id="source",
                kind="backfill",
                status="running",
                params={"since_day": "2026-11-01", "until_day": "2026-11-02", "limit": 20},
                progress={"evaluated": 7, "found": 20, "listing_stopped_early": True},
                requested_by_user_id="u",
                requested_at=NOW - timedelta(minutes=5),
                updated_at=NOW - timedelta(seconds=30),
            )
        )
        report(
            db,
            {
                "state": "running",
                "reason": "evaluating",
                "running": {"evaluation": {"poll_interval_s": 30}},
                "activity": {
                    "steps": STEPS,
                    # Unknown keys are dropped; positions follow the step name.
                    "live": {**live_slot, "future_key": 1, "step_index": 4},
                    "job": {**job_slot, "step_count": 9},
                },
            },
            at=NOW - timedelta(seconds=3),
            last_poll_at=NOW - timedelta(seconds=8),
        )
    assert activity(client) == {
        "server_time": "2026-11-03T22:00:00Z",
        "worker": {
            "state": "running",
            "reason": "evaluating",
            "last_report_at": "2026-11-03T21:59:57Z",
            "stale": False,
            "last_poll_at": "2026-11-03T21:59:52Z",
            "poll_interval_s": 30,
        },
        "activity": {"steps": STEPS, "live": live_slot, "job": job_slot},
        "job": {
            "id": "running-job",
            "kind": "backfill",
            "status": "running",
            "trace_id": None,
            "params": {"since_day": "2026-11-01", "until_day": "2026-11-02"},
            "progress": {"evaluated": 7, "found": 20, "listing_stopped_early": True},
            "requested_at": "2026-11-03T21:55:00Z",
            "requested_by": "Owner",
            "updated_at": "2026-11-03T21:59:30Z",
        },
    }
    # The worker read keeps the same pass-through of the job's progress.
    assert read(client)["jobs"][0]["progress"]["listing_stopped_early"] is True


@pytest.mark.parametrize(
    "malformed",
    [
        "idle",
        [],
        {},
        {"steps": [], "live": None, "job": None},
        {"steps": ["fetch", "fetch"], "live": None, "job": None},
        {"steps": ["fetch", "deploy"], "live": None, "job": None},
        {"steps": [*STEPS, "fetch"], "live": None, "job": None},
        {"steps": STEPS, "live": "evaluating", "job": None},
        {"steps": STEPS, "live": slot("backfill"), "job": None},
        {"steps": STEPS, "live": None, "job": slot("live")},
        {"steps": STEPS, "live": None, "job": slot("backfill", step="deploy")},
        {"steps": ["fetch"], "live": None, "job": slot("backfill", step="judge")},
        {"steps": STEPS, "live": None, "job": slot("backfill", done=True)},
        {"steps": STEPS, "live": None, "job": slot("backfill", total=-1)},
        {"steps": STEPS, "live": None, "job": slot("backfill", done=1.5)},
        {"steps": STEPS, "live": None, "job": slot("backfill", job_id=7)},
        {"steps": STEPS, "live": None, "job": slot("backfill", job_id="j" * 65)},
        {"steps": STEPS, "live": None, "job": slot("backfill", trace_id="t" * 201)},
        {"steps": STEPS, "live": None, "job": slot("backfill", reported_at=None)},
        {"steps": STEPS, "live": None, "job": slot("backfill", reported_at="soon")},
        {"steps": STEPS, "live": None, "job": slot("backfill", started_at=5)},
    ],
)
def test_activity_malformed_report_is_null(client, session_factory, malformed):
    with session_factory() as db:
        report(db, {"state": "restarting", "reason": 5, "activity": malformed})
    body = activity(client)
    assert body["activity"] is None
    assert body["worker"]["state"] == "waiting"
    assert body["worker"]["reason"] is None
    assert body["worker"]["stale"] is False


def test_activity_old_worker_and_stale_report(client, session_factory):
    with session_factory() as db:
        source = db.get(LiveSource, "source")
        source.worker = {"poll_interval_s": 60}
        report(db, {"state": "paused"}, at=NOW - timedelta(seconds=301))
    body = activity(client)
    assert body["activity"] is None
    assert body["worker"] == {
        "state": "paused",
        "reason": None,
        "last_report_at": "2026-11-03T21:54:59Z",
        "stale": True,
        "last_poll_at": None,
        "poll_interval_s": 60,
    }
    with session_factory() as db:
        # A report that stopped keeps its last activity; only its age says so.
        report(
            db,
            {"activity": {"steps": STEPS, "live": slot("live"), "job": None}},
            at=NOW - timedelta(seconds=301),
        )
    body = activity(client)
    assert body["worker"]["stale"] is True
    assert body["activity"] == {"steps": STEPS, "live": slot("live"), "job": None}


def test_activity_job_is_the_named_then_running_then_oldest_queued(
    client, session_factory
):
    with session_factory() as db:
        seed_turn(db)
        for job_id, kind, status, minutes, params in (
            ("queued-old", "backfill", "queued", 30, {}),
            ("queued-new", "reevaluate", "queued", 10, {"trace_ids": ["trace-1"]}),
            ("finished", "backfill", "done", 40, {}),
        ):
            db.add(
                LiveJob(
                    id=job_id,
                    source_id="source",
                    kind=kind,
                    status=status,
                    params=params,
                    requested_at=NOW - timedelta(minutes=minutes),
                    updated_at=NOW - timedelta(minutes=minutes),
                )
            )
        db.commit()
    assert activity(client)["job"] == {
        "id": "queued-old",
        "kind": "backfill",
        "status": "queued",
        "trace_id": None,
        "params": {},
        "progress": {},
        "requested_at": "2026-11-03T21:30:00Z",
        "requested_by": None,
        "updated_at": "2026-11-03T21:30:00Z",
    }
    with session_factory() as db:
        db.add(
            LiveJob(
                id="running-preview",
                source_id="source",
                kind="backfill_preview",
                status="running",
                requested_at=NOW - timedelta(minutes=5),
            )
        )
        db.commit()
    assert activity(client)["job"]["id"] == "running-preview"
    with session_factory() as db:
        report(
            db,
            {
                "activity": {
                    "steps": STEPS,
                    "live": None,
                    "job": slot("reevaluate", job_id="queued-new", trace_id="trace-1"),
                }
            },
        )
    job = activity(client)["job"]
    assert (job["id"], job["kind"], job["trace_id"]) == (
        "queued-new",
        "reevaluate",
        "trace-1",
    )
    with session_factory() as db:
        # A job the worker names but qym no longer runs does not win.
        db.get(LiveJob, "queued-new").status = "done"
        db.commit()
    assert activity(client)["job"]["id"] == "running-preview"


def test_activity_selected_source(client, session_factory):
    with session_factory() as db:
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
                last_heartbeat_at=NOW - timedelta(seconds=1),
                worker={"control": {"state": "paused"}},
            )
        )
        db.commit()
    assert activity(client, source="second")["worker"]["state"] == "paused"
    assert activity(client, source="worker")["worker"]["state"] == "waiting"
    response = client.get(BASE + "/activity", headers=ADMIN, params={"source": "none"})
    assert response.status_code == 404


def test_reevaluate_creates_one_job_per_source(client, session_factory):
    with session_factory() as db:
        seed_turn(db)
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        db.flush()
        seed_turn(db, "trace-2")
        seed_turn(db, "second-trace", source_id="second")
        db.commit()
    response = client.post(BASE + "/jobs", headers=ADMIN, json=REEVALUATE)
    assert response.status_code == 201, response.text
    job = response.json()
    assert job == {
        "id": job["id"],
        "kind": "reevaluate",
        "params": {"trace_ids": ["trace-1"], "redo": ["all"], "limit": 1},
        "status": "queued",
        "progress": {},
        "error": None,
        "requested_by": "Owner",
        "requested_by_user_id": "u",
        "requested_at": "2026-11-03T22:00:00Z",
        "updated_at": "2026-11-03T22:00:00Z",
        "started_at": None,
        "finished_at": None,
        "cancel_requested": False,
    }
    assert read(client)["jobs"][0] == job
    with session_factory() as db:
        row = db.query(AuditLog).filter_by(action="live.worker.job").one()
        assert row.after == job["params"]
    for trace_id in ("trace-1", "trace-2"):
        duplicate = client.post(
            BASE + "/jobs", headers=ADMIN, json={**REEVALUATE, "trace_id": trace_id}
        )
        assert duplicate.status_code == 409, duplicate.text
        assert (
            duplicate.json()["detail"] == "A re-evaluation is already queued or running"
        )
        assert duplicate.json()["error"]["code"] == "conflict"
    # Other kinds and other sources keep their own queue.
    assert client.post(BASE + "/jobs", headers=ADMIN, json=JOB).status_code == 201
    other = client.post(
        BASE + "/jobs?source=second",
        headers=ADMIN,
        json={**REEVALUATE, "trace_id": "second-trace"},
    )
    assert other.status_code == 201, other.text
    cancelled = client.post(BASE + f"/jobs/{job['id']}/cancel", headers=ADMIN)
    assert cancelled.status_code == 200, cancelled.text
    assert cancelled.json()["status"] == "cancelled"
    again = client.post(
        BASE + "/jobs", headers=ADMIN, json={**REEVALUATE, "trace_id": "trace-2"}
    )
    assert again.status_code == 201, again.text
    assert again.json()["params"]["trace_ids"] == ["trace-2"]
    with session_factory() as db:
        db.get(LiveJob, again.json()["id"]).status = "running"
        db.commit()
    running = client.post(BASE + "/jobs", headers=ADMIN, json=REEVALUATE)
    assert running.status_code == 409


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "reevaluate"},
        {"kind": "reevaluate", "trace_id": None},
        {"kind": "reevaluate", "trace_id": ""},
        {"kind": "reevaluate", "trace_id": "   "},
        {"kind": "reevaluate", "trace_id": 7},
        {"kind": "reevaluate", "trace_id": ["trace-1"]},
        {"kind": "reevaluate", "trace_id": "t" * 201},
    ],
)
def test_reevaluate_invalid_trace_id_is_422(client, session_factory, body):
    with session_factory() as db:
        seed_turn(db)
        db.commit()
    response = client.post(BASE + "/jobs", headers=ADMIN, json=body)
    assert response.status_code == 422, response.text
    assert response.json()["error"]["code"] == "validation_error"
    assert response.json()["detail"][0]["loc"] == ["body", "trace_id"]
    with session_factory() as db:
        assert db.query(LiveJob).count() == 0


def test_job_body_keeps_its_field_paths(client):
    response = client.post(
        BASE + "/jobs", headers=ADMIN, json={"kind": "backfill", "limit": "many"}
    )
    assert response.status_code == 422, response.text
    assert sorted(tuple(error["loc"]) for error in response.json()["detail"]) == [
        ("body", "limit"),
        ("body", "since_day"),
        ("body", "until_day"),
    ]
    for body in ({"kind": "restart"}, {}, []):
        response = client.post(BASE + "/jobs", headers=ADMIN, json=body)
        assert response.status_code == 422, response.text


def test_reevaluate_unknown_turn_is_404(client, session_factory):
    with session_factory() as db:
        db.add(
            LiveSource(
                id="second",
                project_id="p",
                key="second",
                name="Second",
                environment="test",
                is_active=False,
            )
        )
        db.flush()
        seed_turn(db, "second-trace", source_id="second")
        db.commit()
    for trace_id in ("trace-1", "second-trace"):
        response = client.post(
            BASE + "/jobs", headers=ADMIN, json={**REEVALUATE, "trace_id": trace_id}
        )
        assert response.status_code == 404, response.text
        assert response.json()["detail"] == "turn not found"
    with session_factory() as db:
        assert db.query(LiveJob).count() == 0
        assert db.query(AuditLog).filter_by(action="live.worker.job").count() == 0


def test_reevaluate_duplicate_insert_is_409(client, session_factory, monkeypatch):
    with session_factory() as db:
        seed_turn(db)
        db.add(LiveJob(source_id="source", kind="reevaluate", status="queued"))
        db.commit()
    original_first = Query.first

    def first(query):
        if query.column_descriptions[0]["expr"] is LiveJob.id:
            return None
        return original_first(query)

    monkeypatch.setattr(Query, "first", first)
    response = client.post(BASE + "/jobs", headers=ADMIN, json=REEVALUATE)
    assert response.status_code == 409, response.text
    assert response.json()["detail"] == "A re-evaluation is already queued or running"
    with session_factory() as db:
        assert db.query(LiveJob).count() == 1
