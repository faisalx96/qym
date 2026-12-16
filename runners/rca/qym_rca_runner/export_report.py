"""Build the kit's ``source_report.json`` from the run qym sent, with the kit's own exporter.

Run as a script in the task's workspace:

    python export_report.py --scripts <kit>/scripts --run run.json --passes passes.json \
        --metric accuracy --out outputs/<run>/source_report.json

The kit's exporter (``scripts/export_qym_run_report.py``) normally reads the run
from qym's run pages with a browser cookie. Here its two fetch functions return
the JSON the runner already downloaded with its runner key, and its ``main()``
does the rest unchanged, without Langfuse (the item tasks fetch the traces they
need). The kit scores items by a metric named ``accuracy``; when the project
scores by another metric, that metric is copied under the name ``accuracy``.

Kit contract: the exporter module has ``fetch_run``, ``fetch_run_passes`` and
``main()`` taking ``--run-id``, ``--out`` and ``--no-traces``.
"""

from __future__ import annotations

import argparse
import json
import os
import sys
from typing import Any

KIT_METRIC = "accuracy"


def alias_metric(run: dict[str, Any], passes: dict[str, Any], metric: str) -> None:
    """Copy ``metric`` under the name the kit reads (in place)."""
    if metric == KIT_METRIC:
        return
    snapshot = run.get("snapshot") or {}
    names = list(snapshot.get("metric_names") or [])
    for row in snapshot.get("rows") or []:
        for key in ("pass_scores", "pass_metric_meta", "metric_meta"):
            block = row.get(key)
            if isinstance(block, dict) and metric in block:
                block[KIT_METRIC] = block[metric]
        values = row.get("metric_values")
        if isinstance(values, list) and metric in names:
            index = names.index(metric)
            if index < len(values):
                if KIT_METRIC in names:
                    # The run has its own "accuracy" too: the project's metric replaces it in every
                    # field, so the item list and the pass scores tell the same story.
                    own = names.index(KIT_METRIC)
                    if own < len(values):
                        values[own] = values[index]
                else:
                    values.append(values[index])
    if metric in names and KIT_METRIC not in names:
        snapshot["metric_names"] = names + [KIT_METRIC]
    for row in passes.get("passes") or []:
        means = row.get("metric_means")
        if isinstance(means, dict) and metric in means:
            means[KIT_METRIC] = means[metric]


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--scripts", required=True)
    parser.add_argument("--run", required=True)
    parser.add_argument("--passes", required=True)
    parser.add_argument("--metric", default=KIT_METRIC)
    parser.add_argument("--out", required=True)
    args = parser.parse_args()

    with open(args.run, encoding="utf-8") as fh:
        run = json.load(fh)
    with open(args.passes, encoding="utf-8") as fh:
        passes = json.load(fh)
    alias_metric(run, passes, args.metric)
    run_id = str((run.get("run") or {}).get("run_id") or (run.get("run") or {}).get("id") or "run")

    sys.path.insert(0, os.path.abspath(args.scripts))
    import export_qym_run_report as exporter  # type: ignore[import-not-found]

    exporter.fetch_run = lambda *a, **k: run
    exporter.fetch_run_passes = lambda *a, **k: passes
    sys.argv = ["export_qym_run_report.py", "--run-id", run_id, "--out", args.out, "--no-traces"]
    result = exporter.main()
    return int(result or 0)


if __name__ == "__main__":
    raise SystemExit(main())
