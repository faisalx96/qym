"""Run one command (an OpenCode session or a kit script) under a time limit and a memory cap.

The command runs in its own process group. The watchdog adds up the resident
memory of every process in that group and kills the whole group when the sum
passes the cap, when the time limit passes, or when the runner asks it to stop.
Only that session dies; the other sessions of the runner go on.
"""

from __future__ import annotations

import os
import signal
import subprocess
import threading
import time
from dataclasses import dataclass
from typing import Optional

PAGE = os.sysconf("SC_PAGE_SIZE") if hasattr(os, "sysconf") else 4096


@dataclass
class Outcome:
    returncode: Optional[int]
    seconds: float
    # None, "timeout", "memory" or "stopped"
    killed: Optional[str]
    output_tail: str


def group_rss_bytes(pgid: int) -> int:
    """Resident memory of every process in a process group (Linux /proc)."""
    total = 0
    try:
        names = os.listdir("/proc")
    except OSError:
        return 0
    for name in names:
        if not name.isdigit():
            continue
        try:
            with open(f"/proc/{name}/stat", "rb") as fh:
                stat = fh.read().decode("utf-8", "replace")
            # The command name may hold spaces; the fields after it are fixed.
            fields = stat[stat.rindex(")") + 2 :].split()
            if int(fields[2]) != pgid:
                continue
            with open(f"/proc/{name}/statm", "rb") as fh:
                total += int(fh.read().split()[1]) * PAGE
        except (OSError, ValueError, IndexError):
            continue
    return total


def _kill(proc: subprocess.Popen) -> None:
    try:
        os.killpg(proc.pid, signal.SIGKILL)
    except (ProcessLookupError, PermissionError):
        pass


def run(
    command: list[str],
    *,
    cwd: str,
    env: dict[str, str],
    log_path: str,
    timeout_seconds: float,
    memory_bytes: Optional[int] = None,
    stop: Optional[threading.Event] = None,
    poll_seconds: float = 1.0,
) -> Outcome:
    """Run ``command`` to its end or until a limit; its output goes to ``log_path``."""
    os.makedirs(os.path.dirname(log_path) or ".", exist_ok=True)
    started = time.monotonic()
    killed: Optional[str] = None
    with open(log_path, "ab") as log:
        proc = subprocess.Popen(
            command,
            cwd=cwd,
            env=env,
            stdin=subprocess.DEVNULL,
            stdout=log,
            stderr=subprocess.STDOUT,
            start_new_session=True,
        )
        try:
            while True:
                try:
                    proc.wait(timeout=poll_seconds)
                    break
                except subprocess.TimeoutExpired:
                    pass
                if time.monotonic() - started > timeout_seconds:
                    killed = "timeout"
                elif stop is not None and stop.is_set():
                    killed = "stopped"
                elif memory_bytes and group_rss_bytes(proc.pid) > memory_bytes:
                    killed = "memory"
                if killed:
                    _kill(proc)
                    proc.wait()
                    break
        finally:
            if proc.poll() is None:
                _kill(proc)
                proc.wait()
            else:
                # Children the command left behind still belong to its group.
                _kill(proc)
    return Outcome(
        returncode=None if killed else proc.returncode,
        seconds=time.monotonic() - started,
        killed=killed,
        output_tail=tail(log_path),
    )


def tail(path: str, lines: int = 20, max_bytes: int = 8192) -> str:
    try:
        with open(path, "rb") as fh:
            fh.seek(0, os.SEEK_END)
            size = fh.tell()
            fh.seek(max(0, size - max_bytes))
            text = fh.read().decode("utf-8", "replace")
    except OSError:
        return ""
    return "\n".join(text.splitlines()[-lines:])
