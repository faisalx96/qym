"""Real persistence and orchestration with a replacement for the Kubernetes API."""

import importlib.util
from pathlib import Path

import pytest
from fastapi import HTTPException
from qym_platform.api.evaluation_builder import Action, cancel, catalog, submit
from qym_platform.api.evaluation_exchange import Exchange, exchange
from qym_platform.auth import PRINCIPAL_INFO_KEY, Principal
from qym_platform.db.models import (
    Dataset,
    DatasetItem,
    DatasetVersion,
    DatasetVersionStatus,
    EvaluationAttempt,
    Project,
    ProjectMembership,
    ProjectRole,
    Run,
    RunItem,
    RunItemScore,
    RunWorkflowStatus,
    ServiceHeartbeat,
    User,
)
from qym_platform.services.evaluation_source import Spec, check
from qym_platform.services.evaluation_worker import EvaluationWorker
from qym_platform.services.execution_jobs import manifest
from sqlalchemy import select


@pytest.fixture
def setup_builder(session_factory, monkeypatch):
    monkeypatch.setenv("QYM_EVALUATIONS_ENABLED", "1")
    monkeypatch.setenv("QYM_EVALUATION_IMAGE", "registry/qym@sha256:" + "a" * 64)
    with session_factory() as db:
        user = User(id="author", email="author@example.test")
        db.add(
            ServiceHeartbeat(
                id="worker",
                service="workers",
                info={
                    "loops": {"evaluations": True},
                    "evaluation_image": "registry/qym@sha256:" + "a" * 64,
                },
            )
        )
        db.add_all(
            [
                user,
                Project(id="p", name="Project", slug="p", created_by_user_id="author"),
                ProjectMembership(project_id="p", user_id="author", role=ProjectRole.MANAGER),
                Dataset(
                    id="d",
                    slug="support",
                    name="Support",
                    project_id="p",
                    created_by_user_id="author",
                ),
                DatasetVersion(
                    id="v",
                    version="v1",
                    dataset_id="d",
                    created_by_user_id="author",
                    status=DatasetVersionStatus.PUBLISHED,
                    item_count=2,
                ),
            ]
        )
        for i in range(2):
            db.add(
                DatasetItem(
                    dataset_version_id="v",
                    item_id=str(i),
                    index=i,
                    input={"question": "hello", "id": i},
                    expected_output="HELLO",
                    fingerprint=str(i),
                )
            )
        db.commit()
        principal = Principal(user=user, auth_type="oidc")
        db.info[PRINCIPAL_INFO_KEY] = principal
        spec = Spec(
            name="Uppercase",
            version_id="v",
            task="async def task(question,id): return question.upper()",
            score="def score(output,expected): return float(output==expected)",
            variables={"flag": True},
            metrics=["exact", "custom"],
        )
        worker = EvaluationWorker(session_factory)
        leases = []

        def create(name, profile, token):
            pod = manifest(name, profile)["spec"]["template"]["spec"]
            assert pod["automountServiceAccountToken"] is False
            assert pod["containers"][0]["securityContext"]["readOnlyRootFilesystem"]
            assert profile.image.endswith("a" * 64)
            leases.append("Bearer " + token)

        monkeypatch.setattr(worker.jobs, "create", create)
        yield db, principal, spec, worker, leases


def test_syntax_and_symbol_use():
    spec = Spec(
        name="x",
        version_id="v",
        task="def task(question,id):\n return [question for id in range(2)]",
        score="def score(output): return 1",
        variables={},
        metrics=["exact"],
    )
    assert check(spec, ["question", "id"])["unused"] == ["id"]
    spec.task = "def task(question)\n return 1"
    assert check(spec, ["question"])["task"]["line"] == 1
    spec.task = "def task(expected): return expected"
    assert "Unknown" in check(spec, ["question"])["task"]["error"]


def test_preview_publish_and_run(setup_builder):
    db, principal, spec, worker, leases = setup_builder

    def send(action, source=None):
        return submit("p", Action(action=action, spec=spec, source=source), db, principal)["id"]

    preview = send("preview")
    worker.tick()
    db.expire_all()

    def step(key, pos=0, result=None):
        return exchange(key, Exchange(position=pos, result=result), leases[-1], db)

    with pytest.raises(HTTPException):
        exchange(preview, Exchange(position=0), "Bearer wrong", db)
    assert step(preview)["row"]["inputs"] == {"question": "hello", "id": 0}
    result = {
        "output": "HELLO",
        "metadata": {},
        "scores": {"exact": 1, "custom": 1},
        "latency_ms": 1,
    }
    assert step(preview, result=result)["done"]
    with pytest.raises(HTTPException):
        step(preview, result=result)
    published = send("publish", preview)
    overview = catalog("p", db, principal)
    assert overview["jobs"][0]["result"] == {}
    assert overview["revisions"][0]["name"] == "Uppercase"
    assert overview["enabled"]
    rescore = send("rescore", preview)
    worker.tick()
    db.expire_all()
    assert step(rescore)["row"]["cached"] == {"output": "HELLO", "metadata": {}}
    assert step(rescore, result=result)["done"]
    spec.task += "\n# change"
    with pytest.raises(HTTPException):
        send("run", published)
    spec.task = spec.task.split("\n")[0]
    spec.variables = {"flag": False}
    key = send("run", published)
    worker.tick()
    db.expire_all()
    assert step(key)["spec"]["variables"] == {"flag": False}
    assert step(key, 0, result)["position"] == 1
    with pytest.raises(HTTPException):
        step(key, 0, result)
    assert step(key, 1, result)["done"]
    assert db.scalar(select(Run)).status == RunWorkflowStatus.COMPLETED
    assert len(db.scalars(select(RunItem)).all()) == 2
    assert len(db.scalars(select(RunItemScore)).all()) == 4


def test_private_and_cancel(setup_builder):
    db, principal, spec, worker, _ = setup_builder
    key = submit("p", Action(action="preview", spec=spec), db, principal)["id"]
    assert cancel("p", key, db, principal)["status"] == "cancelled"
    worker.tick()
    assert db.get(EvaluationAttempt, key).token_hash is None
    db.get(Dataset, "d").private_test_set = True
    db.commit()
    assert not catalog("p", db, principal)["versions"]
    with pytest.raises(HTTPException):
        submit("p", Action(action="save", spec=spec), db, principal)


@pytest.mark.asyncio
async def test_runtime_stream_and_rescore():
    path = Path(__file__).resolve().parents[2] / "docker/evaluation/runner.py"
    module = importlib.util.spec_from_file_location("evaluation_runner", path)
    runner = importlib.util.module_from_spec(module)
    module.loader.exec_module(runner)

    class Stream:
        async def aiter_lines(self):
            for line in [
                ": ping",
                "event: delta",
                "data: hello",
                "data: world",
                "",
                "event: done",
                "data: {}",
                "",
            ]:
                yield line

    events = [event async for event in runner.sse(Stream())]
    assert [(e.event, e.data) for e in events] == [("delta", "hello\nworld"), ("done", "{}")]
    spec = {
        "task": "async def task(question): return question.upper()",
        "score": "def score(output,expected): return int(output==expected)",
        "variables": {},
        "metrics": ["exact", "custom"],
    }
    row = {"inputs": {"question": "hello"}, "expected": "HELLO"}
    result = await runner.evaluate(spec, row)
    assert result["scores"] == {"exact": 1, "custom": 1}
    spec["task"] = "raise RuntimeError()"
    assert (await runner.evaluate(spec, dict(row, cached=result)))["output"] == "HELLO"


def test_role_heartbeat_and_custom_shape(setup_builder):
    db, principal, spec, worker, _ = setup_builder
    with pytest.raises(HTTPException) as bad:
        submit(
            "p",
            Action(
                action="preview",
                spec=spec,
                custom={"inputs": {"question": "hello"}, "expected": "ok"},
            ),
            db,
            principal,
        )
    assert bad.value.status_code == 422
    member = db.scalar(select(ProjectMembership))
    member.role = ProjectRole.MEMBER
    db.commit()
    with pytest.raises(HTTPException) as denial:
        submit("p", Action(action="publish", spec=spec), db, principal)
    assert denial.value.status_code == 403
    member.role = ProjectRole.VIEWER
    db.commit()
    with pytest.raises(HTTPException) as denial:
        submit("p", Action(action="save", spec=spec), db, principal)
    assert denial.value.status_code == 403
    member.role = ProjectRole.MANAGER
    db.delete(db.get(ServiceHeartbeat, "worker"))
    db.commit()
    with pytest.raises(HTTPException) as offline:
        submit("p", Action(action="preview", spec=spec), db, principal)
    assert offline.value.status_code == 503
    assert submit("p", Action(action="save", spec=spec), db, principal)["id"]


def test_callback_revoked_and_job_cancelled(setup_builder, monkeypatch):
    db, principal, spec, worker, leases = setup_builder
    key = submit("p", Action(action="preview", spec=spec), db, principal)["id"]
    worker.tick()
    db.expire_all()
    assert cancel("p", key, db, principal)["status"] == "stopping"
    with pytest.raises(HTTPException):
        exchange(key, Exchange(position=0), leases[-1], db)
    deleted = []
    monkeypatch.setattr(worker.jobs, "delete", deleted.append)
    worker.tick()
    db.expire_all()
    assert db.get(EvaluationAttempt, key).status == "cancelled"
    assert deleted == ["evaluation-" + key]


def test_evaluation_migration():
    from alembic.migration import MigrationContext
    from alembic.operations import Operations
    from sqlalchemy import create_engine, inspect

    path = (
        Path(__file__).resolve().parents[2]
        / "packages/platform/qym_platform/migrations/versions/0109_evaluation_builder.py"
    )
    module = importlib.util.spec_from_file_location("builder_migration", path)
    migration = importlib.util.module_from_spec(module)
    module.loader.exec_module(migration)
    with create_engine("sqlite://").begin() as conn:
        migration.op = Operations(MigrationContext.configure(conn))
        migration.upgrade()
        assert set(inspect(conn).get_table_names()) == {
            "evaluation_attempts",
            "evaluation_revisions",
        }
        assert {c["name"] for c in inspect(conn).get_columns("evaluation_attempts")} == set(
            EvaluationAttempt.__table__.columns.keys()
        )
        migration.downgrade()
        assert not inspect(conn).get_table_names()
