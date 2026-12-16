"""The RCA runner's own logic: session limits, environment, kit glue and shutdown behaviour.

The full path (platform, image, real kit, real OpenCode) is checked by hand
before a release; see runners/rca/README.md "Checking a build".
"""

from __future__ import annotations

import os
import sys
import threading
import time
from typing import Any

import pytest

pytestmark = pytest.mark.skipif(not sys.platform.startswith("linux"), reason="the session watchdog reads /proc")

from qym_rca_runner import export_report, runner, session, tasks  # noqa: E402
from qym_rca_runner.config import Config  # noqa: E402


def _config(tmp_path, **extra: Any) -> Config:
    values: dict[str, Any] = dict(
        qym_url="http://qym",
        project_id="p1",
        api_key="secret-qym-key",
        runner_key="rca-runner",
        runner_name="rca-runner",
        kit_dir=str(tmp_path / "kit"),
        work_dir=str(tmp_path / "work"),
        max_sessions=3,
        session_memory_mb=1500,
        opencode_bin="opencode",
        opencode_config=None,
        model_base_url="http://gateway/v1",
        model_name="glm",
        ca_bundle=None,
        keep_workspaces=False,
    )
    values.update(extra)
    return Config(**values)


# --------------------------------------------------------------------------- session limits


def test_session_is_killed_at_the_time_limit(tmp_path):
    outcome = session.run(
        [sys.executable, "-c", "import time; time.sleep(30)"],
        cwd=str(tmp_path),
        env=dict(os.environ),
        log_path=str(tmp_path / "log.txt"),
        timeout_seconds=1,
        poll_seconds=0.2,
    )
    assert outcome.killed == "timeout"
    assert outcome.returncode is None
    assert outcome.seconds < 10


def test_session_over_the_memory_cap_is_killed_with_its_children(tmp_path):
    # The parent stays small; a child it starts holds the memory. The sum counts.
    child = "import time; b = bytearray(200 * 1024 * 1024); b[::4096] = b'x' * len(b[::4096]); time.sleep(30)"
    parent = f"import subprocess, sys, time; subprocess.Popen([sys.executable, '-c', {child!r}]); time.sleep(30)"
    outcome = session.run(
        [sys.executable, "-c", parent],
        cwd=str(tmp_path),
        env=dict(os.environ),
        log_path=str(tmp_path / "log.txt"),
        timeout_seconds=25,
        memory_bytes=100 * 1024 * 1024,
        poll_seconds=0.2,
    )
    assert outcome.killed == "memory"


def test_stop_event_ends_the_whole_process_group(tmp_path):
    marker = tmp_path / "child.pid"
    script = (
        "import os, subprocess, sys, time; "
        f"p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(60)']); open({str(marker)!r}, 'w').write(str(p.pid)); "
        "time.sleep(60)"
    )
    stop = threading.Event()
    threading.Timer(1.0, stop.set).start()
    outcome = session.run(
        [sys.executable, "-c", script],
        cwd=str(tmp_path),
        env=dict(os.environ),
        log_path=str(tmp_path / "log.txt"),
        timeout_seconds=30,
        stop=stop,
        poll_seconds=0.2,
    )
    assert outcome.killed == "stopped"
    child = int(marker.read_text())
    for _ in range(50):
        if not os.path.exists(f"/proc/{child}") or "Z" in open(f"/proc/{child}/stat").read().split(")")[1][:3]:
            break
        time.sleep(0.1)
    else:
        pytest.fail("the session's child process was left running")


def test_session_output_tail_is_kept(tmp_path):
    outcome = session.run(
        [sys.executable, "-c", "print('first'); print('last line'); raise SystemExit(3)"],
        cwd=str(tmp_path),
        env=dict(os.environ),
        log_path=str(tmp_path / "log.txt"),
        timeout_seconds=20,
    )
    assert outcome.killed is None
    assert outcome.returncode == 3
    assert outcome.output_tail.splitlines()[-1] == "last line"


# --------------------------------------------------------------------------- environment


def test_session_environment_leaves_the_qym_key_out_and_works_offline(tmp_path, monkeypatch):
    monkeypatch.setenv("QYM_API_KEY", "secret-qym-key")
    monkeypatch.setenv("RCA_MODEL_API_KEY", "model-key")
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", "pk")
    monkeypatch.setenv("HOME", "/home/rca")
    workspace = tmp_path / "ws"
    workspace.mkdir()
    env = tasks.session_env(_config(tmp_path), str(workspace))
    assert "QYM_API_KEY" not in env
    assert "secret-qym-key" not in env.values()
    assert env["RCA_MODEL_API_KEY"] == "model-key"
    assert env["LANGFUSE_PUBLIC_KEY"] == "pk"
    # Every session has its own home: OpenCode keeps a database there.
    assert env["HOME"].startswith(str(workspace))
    assert env["XDG_DATA_HOME"].startswith(env["HOME"])
    for name in tasks.OPENCODE_OFFLINE:
        assert env[name] == "1"


def test_opencode_config_reads_the_model_key_from_the_environment(tmp_path):
    config = tasks.opencode_config(_config(tmp_path))
    provider = config["provider"][tasks.PROVIDER]
    assert config["model"] == f"{tasks.PROVIDER}/glm"
    assert provider["options"]["baseURL"] == "http://gateway/v1"
    assert provider["options"]["apiKey"] == "{env:RCA_MODEL_API_KEY}"
    assert config["share"] == "disabled" and config["autoupdate"] is False


def test_workspace_is_a_clean_copy_of_the_kit(tmp_path):
    kit = tmp_path / "kit"
    (kit / "scripts").mkdir(parents=True)
    (kit / "scripts" / "a.py").write_text("x")
    (kit / ".env").write_text("LANGFUSE_SECRET_KEY=leak")
    (kit / "outputs" / "old").mkdir(parents=True)
    root = tasks.make_workspace(_config(tmp_path), "task-1")
    assert os.path.isfile(os.path.join(root, "scripts", "a.py"))
    assert not os.path.exists(os.path.join(root, ".env"))
    assert os.listdir(os.path.join(root, "outputs")) == []


# --------------------------------------------------------------------------- kit glue


def test_rework_lines_are_read_by_item():
    notes = "## Changes\n\nno changes\n\nREWORK: item-4 — the trace contradicts the finding\nREWORK:\n  REWORK: q_7, evidence missing\nREWORK: q_9: wrong pass\nREWORK: :\n"
    found = tasks.rework_requests(notes)
    assert sorted(found) == ["item-4", "q_7", "q_9"]
    assert "contradicts" in found["item-4"]


def test_run_names_become_safe_folder_names():
    assert tasks.safe_name("rag-qa/gpt 4o:005") == "rag-qa_gpt_4o_005"
    assert tasks.safe_name("..") == "run"
    assert len(tasks.safe_name("x" * 500)) == 120


def test_prompt_template_is_filled_and_project_instructions_are_added(tmp_path):
    template = tmp_path / "worker.md"
    template.write_text("Item {item_id} of {run_name}; keep {unknown} as it is.")
    text = tasks.build_prompt(str(template), {"item_id": "i1", "run_name": "r"}, "## Project instructions\n\nUse Arabic terms.")
    assert text.startswith("Item i1 of r; keep {unknown} as it is.")
    assert text.rstrip().endswith("Use Arabic terms.")


def test_project_metric_is_copied_under_the_name_the_kit_reads():
    run = {
        "snapshot": {
            "metric_names": ["answer_correctness"],
            "rows": [
                {
                    "metric_values": [0.0],
                    "pass_scores": {"answer_correctness": [0.0, 1.0]},
                    "metric_meta": {"answer_correctness": {"verdict": "wrong"}},
                }
            ],
        }
    }
    passes = {"passes": [{"metric_means": {"answer_correctness": 0.5}}]}
    export_report.alias_metric(run, passes, "answer_correctness")
    row = run["snapshot"]["rows"][0]
    assert run["snapshot"]["metric_names"] == ["answer_correctness", "accuracy"]
    assert row["metric_values"] == [0.0, 0.0]
    assert row["pass_scores"]["accuracy"] == [0.0, 1.0]
    assert row["metric_meta"]["accuracy"] == {"verdict": "wrong"}
    assert passes["passes"][0]["metric_means"]["accuracy"] == 0.5


def test_a_run_with_its_own_accuracy_reads_the_project_metric_everywhere():
    run = {
        "snapshot": {
            "metric_names": ["accuracy", "answer_correctness"],
            "rows": [{"metric_values": [1.0, 0.0], "pass_scores": {"accuracy": [1.0], "answer_correctness": [0.0]}}],
        }
    }
    export_report.alias_metric(run, {}, "answer_correctness")
    row = run["snapshot"]["rows"][0]
    assert run["snapshot"]["metric_names"] == ["accuracy", "answer_correctness"]
    assert row["metric_values"] == [0.0, 0.0]
    assert row["pass_scores"]["accuracy"] == [0.0]


def test_review_keeps_only_analyzed_items_in_the_report(tmp_path):
    report = (
        b'{"passes": [{"pass_number": 1, "questions": [{"item_id": "a"}, {"item_id": "b"}, {"item_id": "c"}]}]}'
    )
    ctx = tasks.Context(_config(tmp_path), None, {"investigation": {"run_id": "r1", "run_name": "run 1"}}, threading.Event(), lambda _t: None)  # type: ignore[arg-type]
    name, run_dir = tasks._place_report(ctx, str(tmp_path), report, keep_items=["a", "c"])
    import json

    kept = json.loads(open(os.path.join(run_dir, "source_report.json")).read())
    assert name == "run_1"
    assert [q["item_id"] for q in kept["passes"][0]["questions"]] == ["a", "c"]


# --------------------------------------------------------------------------- runner loop


class FakeClient:
    def __init__(self) -> None:
        self.failed: list[tuple[str, str, bool, bool]] = []
        self.completed: list[str] = []

    def fail(self, task_id: str, error: str, retry: bool = True, released: bool = False) -> None:
        self.failed.append((task_id, error, retry, released))

    def complete(self, task_id: str, result: dict[str, Any]) -> None:
        self.completed.append(task_id)


def _runner_with(tmp_path, monkeypatch, handler):
    (tmp_path / "kit").mkdir(exist_ok=True)
    client = FakeClient()
    rn = runner.Runner(_config(tmp_path), client=client, instance="i1")  # type: ignore[arg-type]
    monkeypatch.setitem(tasks.HANDLERS, "item", handler)
    holder = runner.Running(task={"id": "t1", "kind": "item"}, thread=threading.current_thread())
    rn.running["t1"] = holder
    return rn, client, holder


def _stops_when_told(ctx, _workspace):
    ctx.stop.wait(5)
    raise tasks.TaskFailed("Stopped: the investigation was canceled or the runner is shutting down")


def test_shutdown_gives_the_task_back_without_using_an_attempt(tmp_path, monkeypatch):
    rn, client, holder = _runner_with(tmp_path, monkeypatch, _stops_when_told)
    rn.shutdown.set()
    holder.stop.set()
    rn._work(holder)
    assert client.failed == [("t1", "The runner stopped", True, True)]
    assert "t1" not in rn.running


def test_a_task_qym_stopped_is_not_reported_back(tmp_path, monkeypatch):
    rn, client, holder = _runner_with(tmp_path, monkeypatch, _stops_when_told)
    holder.stopped_by_qym = True
    holder.stop.set()
    rn._work(holder)
    assert client.failed == []


def test_a_failed_task_is_reported_with_its_reason(tmp_path, monkeypatch):
    def broken(_ctx, _workspace):
        raise tasks.TaskFailed("The item file breaks the kit's rules", retry=False)

    rn, client, holder = _runner_with(tmp_path, monkeypatch, broken)
    rn._work(holder)
    assert client.failed == [("t1", "The item file breaks the kit's rules", False, False)]


def test_a_finished_result_waits_out_a_qym_outage(tmp_path, monkeypatch):
    rn, client, holder = _runner_with(tmp_path, monkeypatch, lambda _ctx, _ws: {"item": {}})
    calls = {"n": 0}

    def flaky(task_id: str, result: dict[str, Any]) -> None:
        calls["n"] += 1
        if calls["n"] < 3:
            raise ConnectionError("qym is restarting")
        client.completed.append(task_id)

    monkeypatch.setattr(client, "complete", flaky)
    monkeypatch.setattr(rn.shutdown, "wait", lambda _seconds: False)
    rn._work(holder)
    assert client.completed == ["t1"] and client.failed == []


def test_free_slots_follow_qym_and_the_local_cap(tmp_path):
    rn = runner.Runner(_config(tmp_path, max_sessions=3), client=FakeClient(), instance="i1")  # type: ignore[arg-type]
    rn.control = {"enabled": True, "max_sessions": 5}
    assert rn.slots() == 3
    rn.control = {"enabled": True, "max_sessions": 2}
    rn.running["x"] = runner.Running(task={"id": "x"}, thread=threading.current_thread())
    assert rn.slots() == 1
    rn.control = {"enabled": True, "max_sessions": 5, "drain": True}
    assert rn.slots() == 0
    rn.control = {"enabled": False, "max_sessions": 5}
    assert rn.slots() == 0
