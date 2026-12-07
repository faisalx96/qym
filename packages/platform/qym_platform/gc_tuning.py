"""Garbage-collector thresholds for a server process."""

from __future__ import annotations

import gc
import os

# Young-generation collections every 20,000 allocations (Python: 700), and
# full ones a tenth as often. A heavy run's payload allocates millions of
# short-lived objects, and the default thresholds spent about a third of a
# request in the cyclic collector, rescanning the whole app's object graph
# (tools/perf/heavy.py). ``QYM_GC_THRESHOLD`` ("700,10,10") overrides it.
GC_THRESHOLD = (20000, 20, 10)


def tune_gc() -> None:
    """Set this process's garbage-collector thresholds (``GC_THRESHOLD``)."""
    raw = os.environ.get("QYM_GC_THRESHOLD", "").strip()
    thresholds = tuple(int(part) for part in raw.split(",")) if raw else GC_THRESHOLD
    gc.set_threshold(*thresholds)
