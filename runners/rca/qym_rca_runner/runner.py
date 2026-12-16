"""The runner's main loop: register, claim work into free slots, keep leases alive, report results.

One process runs up to ``max_sessions`` tasks at once, each in a thread of its
own with its own workspace and OpenCode session. qym decides how many slots
are open (the project's setting, capped by ``RCA_MAX_SESSIONS``), which task
goes next and when the runner must stop one.
"""

from __future__ import annotations

import logging
import os
import platform
import shutil
import signal
import subprocess
import threading
import time
import traceback
import uuid
from dataclasses import dataclass, field
from typing import Any, Optional

from . import __version__, tasks
from .client import Client, Refused
from .config import Config

log = logging.getLogger("qym_rca_runner")


@dataclass
class Running:
    task: dict[str, Any]
    thread: threading.Thread
    stop: threading.Event = field(default_factory=threading.Event)
    # Set when qym asked for the stop (canceled, or the task moved on): qym
    # already knows, so the stop is not reported back as a failure.
    stopped_by_qym: bool = False
    progress: str = "Started"


class Runner:
    def __init__(self, config: Config, client: Optional[Client] = None, instance: Optional[str] = None) -> None:
        self.config = config
        self.instance = instance or uuid.uuid4().hex[:16]
        self.client = client or Client(config, self.instance)
        self.running: dict[str, Running] = {}
        self.lock = threading.Lock()
        self.shutdown = threading.Event()
        self.control: dict[str, Any] = {}
        self.replaced = False

    # ----------------------------------------------------------------- lifecycle

    def info(self) -> dict[str, Any]:
        return {
            "version": __version__,
            "kit": _kit_version(self.config.kit_dir),
            "opencode": _opencode_version(self.config.opencode_bin),
            "model": self.config.model_name or "from opencode.json",
            "max_sessions": self.config.max_sessions,
            "session_memory_mb": self.config.session_memory_mb,
            "langfuse": bool(os.environ.get("LANGFUSE_PUBLIC_KEY")),
            "dataiku": bool(os.environ.get("DATAIKU_API_KEY")),
            "host": platform.node(),
        }

    def register(self) -> None:
        delay = 2
        while not self.shutdown.is_set():
            try:
                self.control = self.client.register(self.config.runner_key, self.config.runner_name, self.info())
                log.info("registered as %s (instance %s)", self.config.runner_key, self.instance)
                return
            except Refused as exc:
                log.error("qym refused the registration: %s", exc.message)
            except ConnectionError as exc:
                log.warning("cannot reach qym yet: %s", exc)
            self.shutdown.wait(delay)
            delay = min(60, delay * 2)

    def slots(self) -> int:
        if self.control.get("drain") or not self.control.get("enabled", False):
            return 0
        allowed = min(int(self.control.get("max_sessions") or 1), self.config.max_sessions)
        with self.lock:
            return max(0, allowed - len(self.running))

    def run_forever(self) -> None:
        os.makedirs(self.config.work_dir, exist_ok=True)
        self.register()
        beat = threading.Thread(target=self._heartbeat_loop, name="heartbeat", daemon=True)
        beat.start()
        while not self.shutdown.is_set():
            self.tick()
            self.shutdown.wait(self.config.poll_seconds)
        self._stop_all("The runner is shutting down")

    def tick(self) -> None:
        """Claim work for the free slots."""
        free = self.slots()
        if free <= 0:
            return
        try:
            answer = self.client.claim(free)
        except Refused as exc:
            self._on_refusal(exc)
            return
        except ConnectionError as exc:
            log.warning("claim failed: %s", exc)
            return
        self.control.update({k: v for k, v in answer.items() if k != "tasks"})
        for task in answer.get("tasks") or []:
            self.start(task)

    def start(self, task: dict[str, Any]) -> None:
        holder = Running(task=task, thread=threading.Thread())
        holder.thread = threading.Thread(target=self._work, args=(holder,), name=f"task-{task['id'][:8]}", daemon=True)
        with self.lock:
            self.running[task["id"]] = holder
        log.info("task %s: %s %s (attempt %s)", task["id"], task["kind"], task.get("item_id") or "", task.get("attempt"))
        holder.thread.start()

    def heartbeat(self) -> None:
        with self.lock:
            snapshot = {task_id: holder.progress for task_id, holder in self.running.items()}
        try:
            answer = self.client.heartbeat(snapshot)
        except Refused as exc:
            self._on_refusal(exc)
            return
        except ConnectionError as exc:
            log.warning("heartbeat failed: %s", exc)
            return
        self.control.update({k: v for k, v in answer.items() if k != "stop"})
        for task_id in answer.get("stop") or []:
            with self.lock:
                holder = self.running.get(task_id)
            if holder is not None:
                log.info("task %s: qym asked to stop it", task_id)
                holder.stopped_by_qym = True
                holder.stop.set()

    def _heartbeat_loop(self) -> None:
        while not self.shutdown.is_set():
            self.heartbeat()
            self.shutdown.wait(int(self.control.get("heartbeat_seconds") or 15))

    def _on_refusal(self, exc: Refused) -> None:
        if exc.code == "instance_mismatch":
            log.error("another runner process registered for this project; this one stops")
            self.replaced = True
            self.shutdown.set()
        elif exc.code == "runner_not_registered":
            self.register()
        else:
            log.error("qym refused: %s", exc)
            if exc.status in (401, 403):
                # A revoked or replaced key: wait, a Manager may issue a new one.
                self.shutdown.wait(60)

    def _stop_all(self, reason: str) -> None:
        with self.lock:
            holders = list(self.running.values())
        for holder in holders:
            holder.stop.set()
        for holder in holders:
            holder.thread.join(timeout=30)

    # ----------------------------------------------------------------- one task

    def _work(self, holder: Running) -> None:
        task = holder.task
        workspace = None

        def progress(text: str) -> None:
            holder.progress = text[:500]

        try:
            workspace = tasks.make_workspace(self.config, task["id"])
            ctx = tasks.Context(self.config, self.client, task, holder.stop, progress)
            result = tasks.HANDLERS[task["kind"]](ctx, workspace)
            self._complete(task, result)
            log.info("task %s: done", task["id"])
        except tasks.TaskFailed as exc:
            if holder.stopped_by_qym:
                log.info("task %s: stopped", task["id"])
            elif self.shutdown.is_set() and holder.stop.is_set() and not self.replaced:
                # A deploy or restart: give the task back without using an attempt.
                log.info("task %s: given back to the queue", task["id"])
                try:
                    self.client.fail(task["id"], "The runner stopped", retry=True, released=True)
                except (Refused, ConnectionError) as call_error:
                    log.warning("could not give back %s: %s", task["id"], call_error)
            else:
                self._report_failure(task, str(exc), retry=exc.retry and not self.replaced)
        except Refused as exc:
            log.warning("task %s: qym refused a call (%s); dropping the task", task["id"], exc)
        except Exception as exc:  # noqa: BLE001 - one task never takes the runner down
            log.error("task %s failed: %s", task["id"], traceback.format_exc())
            self._report_failure(task, f"Runner error: {type(exc).__name__}: {exc}", retry=True)
        finally:
            with self.lock:
                self.running.pop(task["id"], None)
            if workspace and not self.config.keep_workspaces:
                shutil.rmtree(workspace, ignore_errors=True)

    # How long a finished task keeps trying to hand in its result while qym cannot be
    # reached (a deploy, a restart). The task stays in the heartbeat, so its lease holds.
    COMPLETE_PATIENCE_SECONDS = 600

    def _complete(self, task: dict[str, Any], result: dict[str, Any]) -> None:
        deadline = time.monotonic() + self.COMPLETE_PATIENCE_SECONDS
        while True:
            try:
                self.client.complete(task["id"], result)
                return
            except ConnectionError as exc:
                if time.monotonic() >= deadline or self.shutdown.is_set():
                    raise
                log.warning("task %s: could not hand in the result yet (%s); trying again", task["id"], exc)
                self.shutdown.wait(15)

    def _report_failure(self, task: dict[str, Any], error: str, *, retry: bool) -> None:
        log.warning("task %s failed: %s", task["id"], error.splitlines()[0] if error else "")
        if self.replaced:
            return
        try:
            self.client.fail(task["id"], error, retry=retry)
        except (Refused, ConnectionError) as exc:
            log.warning("could not report the failure of %s: %s", task["id"], exc)


def _kit_version(kit_dir: str) -> str:
    path = os.path.join(kit_dir, "KIT_VERSION")
    try:
        with open(path, encoding="utf-8") as fh:
            return fh.read().strip()[:100]
    except OSError:
        return "unknown"


def _opencode_version(binary: str) -> str:
    try:
        out = subprocess.run([binary, "--version"], capture_output=True, text=True, timeout=20)
        return (out.stdout or out.stderr).strip().splitlines()[0][:100] if (out.stdout or out.stderr) else "unknown"
    except (OSError, subprocess.SubprocessError, IndexError):
        return "missing"


def main() -> int:
    from .config import load

    logging.basicConfig(level=os.environ.get("LOG_LEVEL", "INFO"), format="%(asctime)s %(levelname)s %(message)s")
    runner = Runner(load())

    def on_signal(signum: int, _frame: Any) -> None:
        log.info("signal %s: finishing; running sessions are stopped and go back to the queue", signum)
        runner.shutdown.set()

    signal.signal(signal.SIGTERM, on_signal)
    signal.signal(signal.SIGINT, on_signal)
    runner.run_forever()
    return 0
