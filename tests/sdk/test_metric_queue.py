"""Metrics run in their own queue, separate from task execution.

A task worker hands a finished output to the metric queue and immediately
takes the next item; metric workers (``metric_concurrency`` /
``QYM_METRIC_CONCURRENCY``) score the outputs. These tests pin that tasks are
never blocked by metrics inside a pass, that metric concurrency is bounded,
that results, progress, checkpoints and repeat passes still come out
complete, and that repeat passes are strictly sequential: pass n+1 starts no
task until every item of pass n is scored (the scoring gate).
"""

from __future__ import annotations

import asyncio
import csv
import threading
import time
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List

import pytest

from qym import Evaluator
from qym.core.config import EvaluatorConfig
from qym.core.evaluator import ItemSpans, _resolve_metric_concurrency
from qym.core.observers import EvaluationObserver


@dataclass
class _Item:
    id: str
    input: str
    expected_output: str
    metadata: Dict[str, Any] = field(default_factory=dict)


class _Dataset:
    name = "metric-queue"

    def __init__(self, n: int):
        self._items = [_Item(f"item-{i}", f"q{i}", f"q{i}") for i in range(n)]

    def get_items(self) -> List[_Item]:
        return list(self._items)


class _Recorder(EvaluationObserver):
    def __init__(self) -> None:
        self.metric_results: List[tuple] = []
        self.completed: Dict[int, Dict[str, Any]] = {}
        self.order: List[tuple] = []
        self.passes: List[Dict[str, Any]] = []

    def on_metric_result(self, *, item_index, metric_name, **kwargs) -> None:
        self.metric_results.append((item_index, metric_name))
        self.order.append(("metric", item_index, metric_name))

    def on_item_complete(self, *, item_index, result, **kwargs) -> None:
        self.completed[item_index] = result
        self.order.append(("complete", item_index))

    def on_pass_completed(self, **kwargs) -> None:
        self.passes.append(kwargs)


@pytest.fixture(autouse=True)
def _isolated_env(monkeypatch):
    for name in (
        "QYM_API_KEY",
        "QYM_BASE_URL",
        "QYM_METRIC_CONCURRENCY",
        "LANGFUSE_PUBLIC_KEY",
        "LANGFUSE_SECRET_KEY",
    ):
        monkeypatch.delenv(name, raising=False)


def _config(**overrides: Any) -> Dict[str, Any]:
    config: Dict[str, Any] = {
        "run_name": "metric-queue",
        "task_name": "task",
        "max_retries": 0,
        "checkpoint_enabled": False,
        "otel_enabled": False,
    }
    config.update(overrides)
    return config


def _run(evaluator: Evaluator, timeout: float = 20.0):
    async def _go():
        return await asyncio.wait_for(
            evaluator.arun(show_tui=False, auto_save=False), timeout
        )

    return asyncio.run(_go())


# --------------------------------------------------------------- config


def test_metric_concurrency_defaults_to_max_concurrency():
    assert _resolve_metric_concurrency(EvaluatorConfig(max_concurrency=7)) == 7


def test_metric_concurrency_env_var(monkeypatch):
    monkeypatch.setenv("QYM_METRIC_CONCURRENCY", "3")
    assert _resolve_metric_concurrency(EvaluatorConfig(max_concurrency=7)) == 3


def test_metric_concurrency_config_wins_over_env(monkeypatch):
    monkeypatch.setenv("QYM_METRIC_CONCURRENCY", "3")
    config = EvaluatorConfig(max_concurrency=7, metric_concurrency=5)
    assert _resolve_metric_concurrency(config) == 5


@pytest.mark.parametrize("raw", ["0", "-2", "many", "1.5"])
def test_invalid_metric_concurrency_env_falls_back(monkeypatch, raw):
    monkeypatch.setenv("QYM_METRIC_CONCURRENCY", raw)
    assert _resolve_metric_concurrency(EvaluatorConfig(max_concurrency=4)) == 4


def test_metric_concurrency_config_rejects_zero():
    with pytest.raises(ValueError):
        EvaluatorConfig(metric_concurrency=0)


# --------------------------------------------------------------- non-blocking


@pytest.mark.parametrize("task_kind", ["async", "sync"])
@pytest.mark.parametrize("metric_kind", ["async", "sync"])
def test_tasks_are_not_blocked_by_metrics(task_kind, metric_kind):
    """Every metric waits until ALL tasks have finished.

    With metrics computed inline by the task workers this deadlocks (a worker
    would wait on its own metric before taking the next item); with the
    metric queue every task finishes first and then every item is scored.
    """
    n = 6
    tasks_done = threading.Event()
    done_count = {"n": 0}
    lock = threading.Lock()

    def _mark_done():
        with lock:
            done_count["n"] += 1
            if done_count["n"] == n:
                tasks_done.set()

    def sync_task(question: str) -> str:
        _mark_done()
        return question

    async def async_task(question: str) -> str:
        await asyncio.sleep(0)
        _mark_done()
        return question

    def sync_metric(output: str, expected: str) -> float:
        assert tasks_done.wait(10), "a metric blocked task execution"
        return 1.0 if output == expected else 0.0

    async def async_metric(output: str, expected: str) -> float:
        while not tasks_done.is_set():
            await asyncio.sleep(0.01)
        return 1.0 if output == expected else 0.0

    metric = sync_metric if metric_kind == "sync" else async_metric
    metric.__name__ = "waits_for_all_tasks"
    evaluator = Evaluator(
        task=sync_task if task_kind == "sync" else async_task,
        dataset=_Dataset(n),
        metrics=[metric],
        config=_config(max_concurrency=2, metric_concurrency=n, metric_timeout=15),
    )

    result = _run(evaluator)

    assert tasks_done.is_set()
    assert len(result.results) == n
    assert not result.errors
    for item_result in result.results.values():
        assert item_result["scores"]["waits_for_all_tasks"] == 1.0


def test_task_throughput_with_slow_metric():
    """A slow metric does not slow down task execution."""
    n = 8
    metric_s = 0.3
    task_finished_at: List[float] = []

    async def task(question: str) -> str:
        await asyncio.sleep(0.01)
        task_finished_at.append(time.monotonic())
        return question

    async def slow_metric(output: str, expected: str) -> float:
        await asyncio.sleep(metric_s)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(n),
        metrics=[slow_metric],
        config=_config(max_concurrency=2, metric_concurrency=2),
    )
    started = time.monotonic()
    result = _run(evaluator)
    elapsed = time.monotonic() - started

    assert len(result.results) == n
    # Inline metrics would need n/2 * (0.01 + 0.3) ~ 1.24s just to get
    # through the tasks; queued, all tasks are done in a fraction of one
    # metric's runtime.
    assert max(task_finished_at) - min(task_finished_at) < metric_s
    # The run still waits for the metric queue to drain: n/2 * 0.3s.
    assert elapsed >= (n / 2) * metric_s * 0.9


# --------------------------------------------------------------- bounded


@pytest.mark.parametrize("metric_kind", ["async", "sync"])
def test_metric_concurrency_is_bounded_by_env_var(monkeypatch, metric_kind):
    monkeypatch.setenv("QYM_METRIC_CONCURRENCY", "2")
    lock = threading.Lock()
    state = {"active": 0, "peak": 0}

    def _enter():
        with lock:
            state["active"] += 1
            state["peak"] = max(state["peak"], state["active"])

    def _exit():
        with lock:
            state["active"] -= 1

    def sync_metric(output: str, expected: str) -> float:
        _enter()
        try:
            time.sleep(0.05)
        finally:
            _exit()
        return 1.0

    async def async_metric(output: str, expected: str) -> float:
        _enter()
        try:
            await asyncio.sleep(0.05)
        finally:
            _exit()
        return 1.0

    async def task(question: str) -> str:
        return question

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(10),
        metrics=[sync_metric if metric_kind == "sync" else async_metric],
        config=_config(max_concurrency=10),
    )
    assert evaluator.metric_concurrency == 2

    result = _run(evaluator)

    assert len(result.results) == 10
    assert state["peak"] == 2


# --------------------------------------------------------------- correctness


def test_items_complete_with_scores_after_their_metrics(tmp_path: Path):
    recorder = _Recorder()

    async def task(question: str) -> str:
        await asyncio.sleep(0.001)
        return question if question != "q3" else "wrong"

    async def exact(output: str, expected: str) -> float:
        await asyncio.sleep(0.02)
        return 1.0 if output == expected else 0.0

    def length(output: str) -> float:
        return float(len(output))

    def broken(output: str) -> float:
        raise ValueError("metric exploded")

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(6),
        metrics=[exact, length, broken],
        observer=recorder,
        config=_config(
            max_concurrency=3,
            metric_concurrency=2,
            checkpoint_enabled=True,
            output_dir=str(tmp_path),
        ),
    )
    result = _run(evaluator)

    assert sorted(result.results) == [f"item-{i}" for i in range(6)]
    assert result.results["item-3"]["scores"]["exact"] == 0.0
    assert result.results["item-0"]["scores"]["exact"] == 1.0
    assert result.results["item-0"]["scores"]["length"] == 2.0
    assert "metric exploded" in result.results["item-0"]["scores"]["broken"]["error"]

    # Each item is reported complete only after all of its metrics, and the
    # completion carries the scores (the same payload goes to the platform).
    assert sorted(recorder.completed) == list(range(6))
    for idx, completed in recorder.completed.items():
        assert set(completed["scores"]) == {"exact", "length", "broken"}
        complete_at = recorder.order.index(("complete", idx))
        metric_positions = [
            i
            for i, ev in enumerate(recorder.order)
            if ev[0] == "metric" and ev[1] == idx
        ]
        assert len(metric_positions) == 3
        assert max(metric_positions) < complete_at

    # The checkpoint has every item with its scores.
    checkpoint = Path(result.last_saved_path)
    with checkpoint.open(newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 6
    exact_col = next(c for c in rows[0] if "exact" in c and "meta" not in c)
    by_id = {row["item_id"]: row for row in rows}
    assert float(by_id["item-0"][exact_col]) == 1.0
    assert float(by_id["item-3"][exact_col]) == 0.0


def test_task_failures_skip_the_metric_queue():
    scored: List[str] = []

    def task(question: str) -> str:
        if question == "q1":
            raise RuntimeError("task exploded")
        return question

    def metric(output: str) -> float:
        scored.append(output)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(3),
        metrics=[metric],
        config=_config(max_concurrency=2),
    )
    result = _run(evaluator)

    assert sorted(scored) == ["q0", "q2"]
    assert "item-1" in result.errors
    assert sorted(result.results) == ["item-0", "item-2"]


def test_repeat_passes_report_their_own_metrics():
    recorder = _Recorder()

    async def task(question: str) -> str:
        return question

    async def slow_exact(output: str, expected: str) -> float:
        await asyncio.sleep(0.02)
        return 1.0 if output == expected else 0.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(4),
        metrics=[slow_exact],
        observer=recorder,
        samples=2,
        config=_config(max_concurrency=4, metric_concurrency=1),
    )
    result = _run(evaluator)

    assert len(result.results) == 4
    for entries in result.passes.values():
        assert sorted(entries) == [1, 2]
    # pass_completed for pass 1 fires once pass 1's metrics are all in (the
    # pass is complete when its scoring is, not when its tasks are).
    assert recorder.passes and recorder.passes[0]["pass_number"] == 1
    assert recorder.passes[0]["metrics"]


def test_graceful_stop_still_scores_finished_tasks():
    started: List[str] = []
    stop = {"flag": False}

    async def task(question: str) -> str:
        started.append(question)
        if len(started) >= 3:
            stop["flag"] = True
        return question

    async def slow_metric(output: str) -> float:
        await asyncio.sleep(0.05)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(10),
        metrics=[slow_metric],
        config=_config(max_concurrency=1, metric_concurrency=1),
    )
    evaluator.config.should_stop = lambda: stop["flag"]

    result = _run(evaluator)

    assert result.interrupted
    # Every task that ran was scored before the run finished.
    assert len(result.results) == len(started) == 3
    for item_result in result.results.values():
        assert item_result["scores"]["slow_metric"] == 1.0


def test_cancel_reports_queued_outputs_as_failed():
    """Cancelling a run marks outputs still waiting for metrics as failed."""
    failed: List[int] = []

    class _Failures(EvaluationObserver):
        def on_item_error(self, *, item_index, error, **kwargs):
            failed.append(item_index)

    async def task(question: str) -> str:
        return question

    async def stuck_metric(output: str) -> float:
        await asyncio.sleep(30)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(4),
        metrics=[stuck_metric],
        observer=_Failures(),
        config=_config(
            max_concurrency=4,
            metric_concurrency=1,
            metric_timeout=None,
            interrupt_grace_seconds=0.1,
        ),
    )
    async def _go():
        run = asyncio.ensure_future(evaluator.arun(show_tui=False, auto_save=False))
        await asyncio.sleep(0.3)
        run.cancel()
        with pytest.raises(asyncio.CancelledError):
            await run

    asyncio.run(_go())
    # 3 outputs were queued behind the one stuck metric; the stuck one is
    # cancelled after the grace period. None of them is left in limbo.
    assert sorted(failed) == [0, 1, 2, 3]


# --------------------------------------------------------------- tracing


def test_eval_span_context_moves_from_task_worker_to_metric_worker():
    """The hand-off must not nest the next item under the previous one."""
    from opentelemetry import trace
    from opentelemetry.sdk.trace import TracerProvider
    from opentelemetry.sdk.trace.export import SimpleSpanProcessor
    from opentelemetry.sdk.trace.export.in_memory_span_exporter import (
        InMemorySpanExporter,
    )

    exporter = InMemorySpanExporter()
    provider = TracerProvider()
    provider.add_span_processor(SimpleSpanProcessor(exporter))
    tracer = provider.get_tracer("test")

    async def _main():
        handed: asyncio.Queue = asyncio.Queue()

        async def task_worker():
            for i in range(2):
                spans = ItemSpans(tracer=tracer)
                spans.eval_span, spans.eval_token = ItemSpans._start_span(
                    tracer, f"eval-{i}"
                )
                spans.task_span, spans.task_token = ItemSpans._start_span(
                    tracer, f"task-{i}"
                )
                spans.end_task(output="ok")
                spans.suspend_eval_context()
                # Back to the worker's own (empty) context.
                assert not trace.get_current_span().get_span_context().is_valid
                await handed.put(spans)

        async def metric_worker():
            for _ in range(2):
                spans = await handed.get()
                spans.resume_eval_context()
                spans.metrics_span, spans.metrics_token = ItemSpans._start_span(
                    tracer, "eval_metrics"
                )
                spans.end_metrics(scores={})
                spans.end_eval(output="ok")
                assert not trace.get_current_span().get_span_context().is_valid

        await asyncio.gather(task_worker(), metric_worker())

    asyncio.run(_main())

    finished = {span.name: span for span in exporter.get_finished_spans()}
    assert finished["eval-0"].parent is None
    assert finished["eval-1"].parent is None
    assert finished["task-1"].parent.span_id == finished["eval-1"].context.span_id
    metrics_spans = [s for s in exporter.get_finished_spans() if s.name == "eval_metrics"]
    parents = {s.parent.span_id for s in metrics_spans}
    assert parents == {
        finished["eval-0"].context.span_id,
        finished["eval-1"].context.span_id,
    }


def test_stuck_metric_holds_the_next_pass_but_not_its_own_tasks():
    """A metric stuck on pass 1 holds up pass 2, never pass 1's own tasks.

    Inside a pass task execution and scoring are independent queues (every
    task of pass 1 runs while its first metric is stuck); between passes the
    scoring gate holds pass 2 until pass 1 is scored.
    """
    recorder = _Recorder()
    # Built inside the loop: on Python 3.9 an asyncio.Event binds to the loop current at creation.
    release: dict = {}
    task_calls: List[tuple] = []
    seen = {"passes": set()}

    async def task(question: str) -> str:
        task_calls.append(question)
        return question

    async def sticky(output: str, expected: str) -> float:
        # First scored item of the run blocks until the test releases it.
        if not seen["passes"]:
            seen["passes"].add("blocked")
            await release["event"].wait()
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(3),
        metrics=[sticky],
        observer=recorder,
        samples=3,
        config=_config(max_concurrency=2, metric_concurrency=1),
    )

    async def _go():
        release["event"] = asyncio.Event()
        run = asyncio.create_task(evaluator.arun(show_tui=False, auto_save=False))
        # The 3 tasks of pass 1 finish while the first metric is stuck...
        deadline = time.monotonic() + 5.0
        while len(task_calls) < 3 and time.monotonic() < deadline:
            await asyncio.sleep(0.01)
        assert len(task_calls) == 3, task_calls
        # ...and pass 2 starts no task while pass 1 is not scored.
        for _ in range(20):
            await asyncio.sleep(0.01)
        assert len(task_calls) == 3, task_calls
        assert not recorder.completed  # nothing scored yet
        assert not recorder.passes
        release["event"].set()
        return await asyncio.wait_for(run, 10.0)

    result = asyncio.run(_go())
    assert len(result.results) == 3
    for entries in result.passes.values():
        assert sorted(entries) == [1, 2, 3]
        for pass_number, entry in entries.items():
            assert entry.get("pass_number", pass_number) == pass_number
    assert [p["pass_number"] for p in recorder.passes] == [1, 2, 3]
    assert all(p["metrics"] for p in recorder.passes)


# --------------------------------------------------------------- pass gate


def _pass_counter():
    """Ground-truth pass number of a task call: the n-th call for an input."""
    calls: Dict[str, int] = {}

    def _next(question: str) -> int:
        calls[question] = calls.get(question, 0) + 1
        return calls[question]

    return _next


class _PassLog(EvaluationObserver):
    def __init__(self, log: List[tuple]) -> None:
        self.log = log

    def on_pass_completed(self, *, pass_number, **kwargs) -> None:
        self.log.append(("pass_completed", pass_number, time.monotonic()))


def test_next_pass_starts_only_after_the_previous_pass_is_scored():
    """With a slow metric, no task of pass n+1 starts before pass n is scored."""
    log: List[tuple] = []  # (event, pass, monotonic time), in event order
    next_pass = _pass_counter()

    async def task(question: str) -> str:
        p = next_pass(question)
        log.append(("task_start", p, time.monotonic()))
        await asyncio.sleep(0.001)
        return f"{question}|{p}"

    async def slow_metric(output: str) -> float:
        await asyncio.sleep(0.02)
        log.append(("scored", int(output.split("|")[1]), time.monotonic()))
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(6),
        metrics=[slow_metric],
        observer=_PassLog(log),
        samples=3,
        config=_config(max_concurrency=3, metric_concurrency=1),
    )
    result = _run(evaluator)

    def _positions(event: str, p: int) -> List[int]:
        return [i for i, ev in enumerate(log) if ev[0] == event and ev[1] == p]

    for p in (1, 2):
        last_scored = max(_positions("scored", p))
        (completed,) = _positions("pass_completed", p)
        first_next_task = min(_positions("task_start", p + 1))
        assert last_scored < completed < first_next_task, log
        assert log[last_scored][2] <= log[first_next_task][2]
    assert [ev[1] for ev in log if ev[0] == "pass_completed"] == [1, 2, 3]
    assert sum(1 for ev in log if ev[0] == "scored") == 18
    for entries in result.passes.values():
        assert sorted(entries) == [1, 2, 3]


def test_tasks_of_a_pass_never_wait_on_its_metrics():
    """Inside a pass every metric waits for ALL tasks of that pass.

    With one task worker this deadlocks (and times out) if a task waited on
    a metric; with the gate only between passes it completes.
    """
    n = 4
    next_pass = _pass_counter()
    ran: Dict[int, int] = {1: 0, 2: 0}

    async def task(question: str) -> str:
        p = next_pass(question)
        ran[p] += 1
        return f"{question}|{p}"

    async def waits_for_its_pass(output: str) -> float:
        p = int(output.split("|")[1])
        while ran[p] < n:
            await asyncio.sleep(0.005)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(n),
        metrics=[waits_for_its_pass],
        samples=2,
        config=_config(max_concurrency=1, metric_concurrency=n, metric_timeout=10),
    )
    result = _run(evaluator, timeout=15.0)

    assert ran == {1: n, 2: n}
    for entries in result.passes.values():
        assert sorted(entries) == [1, 2]
        assert all(e["scores"]["waits_for_its_pass"] == 1.0 for e in entries.values())


@pytest.mark.parametrize("failing_pass", [1, 2])
def test_a_pass_whose_tasks_all_fail_still_opens_the_gate(failing_pass):
    recorder = _Recorder()
    next_pass = _pass_counter()

    async def task(question: str) -> str:
        if next_pass(question) == failing_pass:
            raise RuntimeError("pass down")
        return question

    async def slow_metric(output: str) -> float:
        await asyncio.sleep(0.01)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(3),
        metrics=[slow_metric],
        observer=recorder,
        samples=3,
        config=_config(max_concurrency=2, metric_concurrency=1),
    )
    result = _run(evaluator, timeout=10.0)

    assert [p["pass_number"] for p in recorder.passes] == [1, 2, 3]
    for entries in result.passes.values():
        assert sorted(entries) == [1, 2, 3]
        for p, entry in entries.items():
            assert ("error" in entry) == (p == failing_pass)


def test_graceful_stop_during_the_scoring_gate_ends_the_run():
    """A stop while pass 1 is being scored: pass 1 is scored, pass 2 never runs."""
    started: List[str] = []
    stop = {"flag": False, "scored": 0}

    async def task(question: str) -> str:
        started.append(question)
        return question

    async def slow_metric(output: str) -> float:
        stop["scored"] += 1
        if stop["scored"] == 2:  # every task of pass 1 ran long before this
            stop["flag"] = True
        await asyncio.sleep(0.02)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(4),
        metrics=[slow_metric],
        samples=3,
        config=_config(max_concurrency=4, metric_concurrency=1),
    )
    evaluator.config.should_stop = lambda: stop["flag"]

    result = _run(evaluator, timeout=10.0)

    assert result.interrupted
    assert sorted(started) == ["q0", "q1", "q2", "q3"]  # no pass-2 task
    for entries in result.passes.values():
        assert sorted(entries) == [1]
        assert entries[1]["scores"]["slow_metric"] == 1.0


def test_cancel_during_the_scoring_gate_ends_the_run():
    """Cancelling while the gate waits on a stuck metric ends the run promptly."""
    failed: List[int] = []
    started: List[str] = []

    class _Failures(EvaluationObserver):
        def on_item_error(self, *, item_index, error, **kwargs):
            failed.append(item_index)

    async def task(question: str) -> str:
        started.append(question)
        return question

    async def stuck_metric(output: str) -> float:
        await asyncio.sleep(30)
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(3),
        metrics=[stuck_metric],
        observer=_Failures(),
        samples=2,
        config=_config(
            max_concurrency=3,
            metric_concurrency=1,
            metric_timeout=None,
            interrupt_grace_seconds=0.1,
        ),
    )

    async def _go():
        run = asyncio.ensure_future(evaluator.arun(show_tui=False, auto_save=False))
        deadline = time.monotonic() + 5.0
        while len(started) < 3 and time.monotonic() < deadline:
            await asyncio.sleep(0.01)
        await asyncio.sleep(0.1)  # pass 1's tasks ran; the gate is waiting
        assert len(started) == 3
        run.cancel()
        with pytest.raises(asyncio.CancelledError):
            await asyncio.wait_for(run, 5.0)

    asyncio.run(_go())
    assert len(started) == 3  # pass 2 never started
    # The stuck item and the two queued behind it are reported, none lost.
    assert sorted(failed) == [0, 1, 2]


def test_dead_metric_worker_fails_the_run_instead_of_hanging(monkeypatch):
    """An item a metric worker dies on is never recorded: the gate must not wait for it."""
    import qym.core.evaluator as evaluator_module

    real = evaluator_module.serialize_checkpoint_row
    calls = {"n": 0}

    def explodes_once(**kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            raise RuntimeError("recording exploded")
        return real(**kwargs)

    monkeypatch.setattr(evaluator_module, "serialize_checkpoint_row", explodes_once)
    started: List[str] = []

    async def task(question: str) -> str:
        started.append(question)
        return question

    async def metric(output: str) -> float:
        return 1.0

    evaluator = Evaluator(
        task=task,
        dataset=_Dataset(3),
        metrics=[metric],
        samples=2,
        config=_config(max_concurrency=3, metric_concurrency=2),
    )
    with pytest.raises(RuntimeError, match="recording exploded"):
        _run(evaluator, timeout=10.0)
    assert len(started) == 3  # pass 2 never started
