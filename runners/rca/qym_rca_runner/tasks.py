"""The three kinds of task, each done with the RCA kit in a workspace of its own.

A workspace is a fresh copy of the kit under ``RCA_WORK_DIR/<task id>``, so
sessions never see each other's files and the kit in the image stays as built.
The kit's own scripts do the work, in the same order as its ``parallel_rca.py``:

- prepare: the kit's exporter builds ``source_report.json`` from the run qym
  sent; ``scope.py`` lists the items at or under the threshold.
- item: fetch that item's traces (``fetch_trace.py``), write its brief
  (``item_brief.py``), run one OpenCode session with ``prompts/worker.md``,
  check the result with ``validate_item.py``.
- review: put every finished item file back, merge them (``merge_items.py``),
  run one OpenCode session with ``prompts/review.md``, check the document
  (``validate_output.py``) and render it (``render_rca.py``).
"""

from __future__ import annotations

import json
import os
import re
import shutil
import sys
import threading
from dataclasses import dataclass
from typing import Any, Callable, Optional

from . import session
from .client import Client
from .config import Config

HERE = os.path.dirname(os.path.abspath(__file__))
KIT_IGNORE = shutil.ignore_patterns("outputs", "dumps", "temp", ".git", ".env", "__pycache__")
PROVIDER = "qym-model"
OPENCODE_OFFLINE = {
    "OPENCODE_DISABLE_AUTOUPDATE": "1",
    "OPENCODE_DISABLE_MODELS_FETCH": "1",
    "OPENCODE_DISABLE_DEFAULT_PLUGINS": "1",
    "OPENCODE_DISABLE_LSP_DOWNLOAD": "1",
    "OPENCODE_DISABLE_CLAUDE_CODE": "1",
    "OPENCODE_DISABLE_EXTERNAL_SKILLS": "1",
}


class TaskFailed(Exception):
    """The task cannot finish; ``retry`` says whether another attempt may help."""

    def __init__(self, message: str, *, retry: bool = True) -> None:
        super().__init__(message)
        self.retry = retry


@dataclass
class Context:
    config: Config
    client: Client
    task: dict[str, Any]
    stop: threading.Event
    progress: Callable[[str], None]

    @property
    def investigation(self) -> dict[str, Any]:
        return self.task["investigation"]

    @property
    def session_seconds(self) -> int:
        return int(self.task.get("session_minutes") or 45) * 60


def safe_name(value: str) -> str:
    """A directory name for a run: the kit keeps its outputs under ``outputs/<name>``."""
    name = re.sub(r"[^A-Za-z0-9_.-]", "_", value or "")[:120].strip("._")
    return name or "run"


# --------------------------------------------------------------------------- workspace


def make_workspace(config: Config, task_id: str) -> str:
    root = os.path.join(config.work_dir, task_id)
    if os.path.exists(root):
        shutil.rmtree(root, ignore_errors=True)
    shutil.copytree(config.kit_dir, root, ignore=KIT_IGNORE, symlinks=False)
    for name in ("outputs", "dumps", "temp"):
        os.makedirs(os.path.join(root, name), exist_ok=True)
    return root


def opencode_config(config: Config) -> dict[str, Any]:
    """The OpenCode settings of a session: one OpenAI-compatible model, no updates, no sharing."""
    if config.opencode_config:
        with open(config.opencode_config, encoding="utf-8") as fh:
            return json.load(fh)
    return {
        "$schema": "https://opencode.ai/config.json",
        "autoupdate": False,
        "share": "disabled",
        "model": f"{PROVIDER}/{config.model_name}",
        "provider": {
            PROVIDER: {
                "npm": "@ai-sdk/openai-compatible",
                "name": "Model gateway",
                "options": {"baseURL": config.model_base_url, "apiKey": "{env:RCA_MODEL_API_KEY}"},
                "models": {config.model_name: {"name": config.model_name}},
            }
        },
    }


def session_env(config: Config, workspace: str) -> dict[str, str]:
    """The environment of a session: the allowed names only, never the qym key."""
    env = {name: os.environ[name] for name in config.session_env_names if name in os.environ}
    env.setdefault("PATH", "/usr/local/bin:/usr/bin:/bin")
    # Each session gets its own home: OpenCode keeps its database, logs and
    # state there, and parallel sessions must not share them.
    home = os.path.join(workspace, "temp", "home")
    os.makedirs(home, exist_ok=True)
    env["HOME"] = home
    for name, sub in (("XDG_CACHE_HOME", ".cache"), ("XDG_CONFIG_HOME", ".config"), ("XDG_DATA_HOME", ".local/share"), ("XDG_STATE_HOME", ".local/state")):
        env[name] = os.path.join(home, sub)
    env["PYTHONDONTWRITEBYTECODE"] = "1"
    # OpenCode reaches the internet at start-up unless told not to: the model
    # list (models.dev), default plugins and LSP servers from npm, skills and
    # Claude Code settings. Each fetch hangs or fails without internet, so all
    # are off; the OpenAI-compatible provider is built into the binary.
    env.update(OPENCODE_OFFLINE)
    if config.ca_bundle:
        env.setdefault("REQUESTS_CA_BUNDLE", config.ca_bundle)
        env.setdefault("NODE_EXTRA_CA_CERTS", config.ca_bundle)
    return env


def _script(ctx: Context, workspace: str, args: list[str], *, name: str, timeout: int = 600) -> session.Outcome:
    """Run a kit script with the workspace as its root."""
    outcome = session.run(
        [sys.executable, *args],
        cwd=workspace,
        env=session_env(ctx.config, workspace),
        log_path=os.path.join(workspace, "temp", "logs", f"{name}.log"),
        timeout_seconds=timeout,
        stop=ctx.stop,
    )
    _raise_if_stopped(outcome)
    return outcome


def _raise_if_stopped(outcome: session.Outcome) -> None:
    if outcome.killed == "stopped":
        raise TaskFailed("Stopped: the investigation was canceled or the runner is shutting down")


def _opencode(ctx: Context, workspace: str, prompt: str, *, title: str, log_name: str, minutes: Optional[int] = None) -> None:
    """One headless OpenCode session in the workspace."""
    with open(os.path.join(workspace, "opencode.json"), "w", encoding="utf-8") as fh:
        json.dump(opencode_config(ctx.config), fh, indent=2)
    seconds = (minutes * 60) if minutes else ctx.session_seconds
    outcome = session.run(
        [ctx.config.opencode_bin, "run", "--dir", workspace, "--title", title, "--auto", "--format", "json", prompt],
        cwd=workspace,
        env=session_env(ctx.config, workspace),
        log_path=os.path.join(workspace, "temp", "logs", f"{log_name}.log"),
        timeout_seconds=seconds,
        memory_bytes=ctx.config.session_memory_mb * 1024 * 1024,
        stop=ctx.stop,
    )
    _raise_if_stopped(outcome)
    if outcome.killed == "timeout":
        raise TaskFailed(f"The session ran past {seconds // 60} minutes and was stopped")
    if outcome.killed == "memory":
        raise TaskFailed(f"The session used more than {ctx.config.session_memory_mb} MB of memory and was stopped")
    if outcome.returncode != 0:
        raise TaskFailed(f"The session ended with exit code {outcome.returncode}:\n{outcome.output_tail}")


def build_prompt(template_path: str, mapping: dict[str, Any], extra: str = "") -> str:
    """The kit's prompt template with its {placeholders} filled, as parallel_rca.py fills it."""
    with open(template_path, encoding="utf-8") as fh:
        text = fh.read()
    for key, value in mapping.items():
        text = text.replace("{%s}" % key, str(value))
    if extra.strip():
        text += "\n\n" + extra.strip() + "\n"
    return text


def _extra(ctx: Context, *, rework: str = "") -> str:
    parts = []
    instructions = str(ctx.task.get("instructions") or "").strip()
    if instructions:
        parts.append("## Project instructions (from qym)\n\n" + instructions)
    if rework:
        parts.append(
            "## The review sent this item back\n\nRead the reviewer's note and fix what it names:\n\n" + rework
        )
    return "\n\n".join(parts)


def _write_json(path: str, value: Any) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(value, fh, ensure_ascii=False, indent=1)


def _scope_marker(run_name: str, threshold: float, items: list[str]) -> dict[str, Any]:
    return {
        "scope_kind": "never_correct",
        "run_name": run_name,
        "base_run_name": None,
        "threshold": threshold,
        "mode": "relative",
        "n_items": len(items),
        "items": items,
    }


def _run_dir(ctx: Context, workspace: str) -> tuple[str, str]:
    name = safe_name(ctx.investigation.get("run_name") or ctx.investigation["run_id"])
    return name, os.path.join(workspace, "outputs", name)


def _place_report(ctx: Context, workspace: str, report: bytes, keep_items: Optional[list[str]] = None) -> tuple[str, str]:
    """Write source_report.json (optionally only some items) and a manifest into the workspace."""
    name, run_dir = _run_dir(ctx, workspace)
    os.makedirs(run_dir, exist_ok=True)
    if keep_items is not None:
        document = json.loads(report.decode("utf-8"))
        wanted = set(keep_items)
        for one_pass in document.get("passes") or []:
            one_pass["questions"] = [q for q in one_pass.get("questions") or [] if q.get("item_id") in wanted]
        report = json.dumps(document, ensure_ascii=False, indent=1).encode("utf-8")
    with open(os.path.join(run_dir, "source_report.json"), "wb") as fh:
        fh.write(report)
    _write_json(
        os.path.join(run_dir, "manifest.json"),
        {
            "run_id": ctx.investigation["run_id"],
            "run_name": name,
            "report_path": f"outputs/{name}/source_report.json",
            "versions": [],
        },
    )
    return name, run_dir


# --------------------------------------------------------------------------- prepare


def prepare(ctx: Context, workspace: str) -> dict[str, Any]:
    investigation = ctx.investigation
    ctx.progress("Reading the run from qym")
    source = ctx.client.run_source(investigation["id"])
    temp = os.path.join(workspace, "temp")
    _write_json(os.path.join(temp, "run.json"), source["run"])
    _write_json(os.path.join(temp, "passes.json"), source["passes"])
    run_info = (source["run"] or {}).get("run") or {}
    name = safe_name(str(run_info.get("run_name") or investigation.get("run_name") or investigation["run_id"]))
    report_path = os.path.join(workspace, "outputs", name, "source_report.json")
    ctx.progress("Building the run report")
    outcome = _script(
        ctx,
        workspace,
        [
            os.path.join(HERE, "export_report.py"),
            "--scripts",
            os.path.join(workspace, "scripts"),
            "--run",
            os.path.join(temp, "run.json"),
            "--passes",
            os.path.join(temp, "passes.json"),
            "--metric",
            investigation["metric_name"],
            "--out",
            report_path,
        ],
        name="export",
    )
    if outcome.returncode != 0 or not os.path.isfile(report_path):
        raise TaskFailed(f"The kit could not build the run report:\n{outcome.output_tail}")
    in_scope: list[str] = []
    if investigation["scope"] == "run":
        outcome = _script(
            ctx,
            workspace,
            ["scripts/scope.py", report_path, "--json", "--threshold", str(investigation["threshold"])],
            name="scope",
        )
        if outcome.returncode != 0:
            raise TaskFailed(f"The kit could not list the items in scope:\n{outcome.output_tail}")
        log = os.path.join(workspace, "temp", "logs", "scope.log")
        with open(log, encoding="utf-8") as fh:
            text = fh.read()
        try:
            in_scope = list(json.loads(text[text.index("{") :])["in_scope"])
        except (ValueError, KeyError) as exc:
            raise TaskFailed(f"The scope list was not JSON: {exc}") from exc
    with open(report_path, "rb") as fh:
        ctx.client.put_artifact(ctx.task["id"], "source_report.json", fh.read())
    return {"run_name": name, "in_scope": in_scope}


# --------------------------------------------------------------------------- item


def _item_traces(report_path: str, item_id: str) -> list[str]:
    with open(report_path, encoding="utf-8") as fh:
        report = json.load(fh)
    found = []
    for one_pass in report.get("passes") or []:
        for question in one_pass.get("questions") or []:
            trace = question.get("trace_id")
            if question.get("item_id") == item_id and trace and trace not in found:
                found.append(trace)
    return found


def item(ctx: Context, workspace: str) -> dict[str, Any]:
    investigation = ctx.investigation
    item_id = ctx.task["item_id"]
    report = ctx.client.artifact(investigation["id"], "source_report.json")
    name, run_dir = _place_report(ctx, workspace, report)
    items_dir = os.path.join(run_dir, "items", "v1")
    _write_json(os.path.join(items_dir, "scope.json"), _scope_marker(name, float(investigation["threshold"]), [item_id]))

    traces = _item_traces(os.path.join(run_dir, "source_report.json"), item_id)
    if traces and (os.environ.get("LANGFUSE_PUBLIC_KEY") or os.path.isfile(os.path.join(workspace, ".env"))):
        ctx.progress(f"Fetching {len(traces)} traces")
        ids_file = os.path.join(items_dir, "_trace_ids.txt")
        with open(ids_file, "w", encoding="utf-8") as fh:
            fh.write("\n".join(traces) + "\n")
        _script(ctx, workspace, ["scripts/fetch_trace.py", "--ids-file", ids_file, "--out", "dumps"], name="traces")

    safe_item = re.sub(r"[^A-Za-z0-9_.-]", "_", item_id)[:60]
    brief = os.path.join(items_dir, f"brief_{safe_item}.md")
    outcome = _script(
        ctx,
        workspace,
        ["scripts/item_brief.py", name, item_id, "--version", "1", "--out", brief],
        name="brief",
    )
    if outcome.returncode != 0:
        raise TaskFailed(f"The kit could not write the item brief:\n{outcome.output_tail}")

    item_path = os.path.join(items_dir, f"{item_id}.json")
    prompt = build_prompt(
        os.path.join(workspace, "prompts", "worker.md"),
        {
            "run_name": name,
            "item_id": item_id,
            "version": 1,
            "brief_path": os.path.relpath(brief, workspace),
            "item_path": os.path.relpath(item_path, workspace),
            "base_run_name": "",
        },
        _extra(ctx, rework=str(ctx.task.get("rework_note") or "")),
    )
    ctx.progress("The agent is analyzing the item")
    _opencode(ctx, workspace, prompt, title=f"RCA {name} item {safe_item}", log_name="worker")
    if not os.path.isfile(item_path):
        raise TaskFailed("The session ended without writing the item file")
    outcome = _script(ctx, workspace, ["scripts/validate_item.py", item_path, "--run-name", name], name="validate")
    if outcome.returncode != 0:
        raise TaskFailed(f"The item file breaks the kit's rules:\n{outcome.output_tail}")
    with open(item_path, encoding="utf-8") as fh:
        entry = json.load(fh)
    return {"item": entry}


# --------------------------------------------------------------------------- review


def rework_requests(notes: str) -> dict[str, str]:
    """``REWORK: <item id> ...`` lines of the review notes, by item."""
    found: dict[str, str] = {}
    for line in notes.splitlines():
        text = line.strip()
        if not text.startswith("REWORK:"):
            continue
        rest = text.split("REWORK:", 1)[1].strip()
        if not rest:
            continue
        item_id = rest.split()[0].strip(",;:.")
        if item_id:
            found[item_id] = rest
    return found


def review(ctx: Context, workspace: str) -> dict[str, Any]:
    investigation = ctx.investigation
    ctx.progress("Collecting the findings")
    entries = ctx.client.item_results(investigation["id"])
    item_ids = [str(e.get("item_id")) for e in entries]
    report = ctx.client.artifact(investigation["id"], "source_report.json")
    # Only the analyzed items: items left out (over the limit, or failed) must
    # not make the merge refuse the document.
    name, run_dir = _place_report(ctx, workspace, report, keep_items=item_ids)
    items_dir = os.path.join(run_dir, "items", "v1")
    threshold = float(investigation["threshold"])
    _write_json(os.path.join(items_dir, "scope.json"), _scope_marker(name, threshold, item_ids))
    for entry in entries:
        _write_json(os.path.join(items_dir, f"{entry['item_id']}.json"), entry)

    agent = "qym RCA runner: one OpenCode session per item + review session"
    outcome = _script(
        ctx,
        workspace,
        ["scripts/merge_items.py", name, "--version", "1", "--agent", agent, "--threshold", str(threshold)],
        name="merge",
    )
    document_path = os.path.join(run_dir, "v1.json")
    if outcome.returncode != 0 or not os.path.isfile(document_path):
        raise TaskFailed(f"The kit refused to merge the findings:\n{outcome.output_tail}")

    notes_path = os.path.join(items_dir, "review_notes.md")
    prompt = build_prompt(
        os.path.join(workspace, "prompts", "review.md"),
        {
            "run_name": name,
            "version": 1,
            "n_items": len(entries),
            "notes_path": os.path.relpath(notes_path, workspace),
        },
        _extra(ctx),
    )
    ctx.progress(f"The agent is reviewing {len(entries)} items together")
    minutes = max(60, int(ctx.task.get("session_minutes") or 45))
    _opencode(ctx, workspace, prompt, title=f"RCA {name} review", log_name="review", minutes=minutes)

    notes = ""
    if os.path.isfile(notes_path):
        with open(notes_path, encoding="utf-8") as fh:
            notes = fh.read()
    # Only items this review saw can be redone; a misspelled id would otherwise
    # send back a redo that names nothing and stall the investigation.
    known = set(item_ids)
    rework = {key: why for key, why in rework_requests(notes).items() if key in known}
    if rework and int(investigation.get("review_round") or 0) < 1:
        return {"rework": rework}

    outcome = _script(
        ctx,
        workspace,
        ["scripts/validate_output.py", name, "--expect-version", "1", "--document-only"],
        name="validate",
    )
    if outcome.returncode != 0:
        raise TaskFailed(f"The review left the document breaking the kit's rules:\n{outcome.output_tail}")
    md_path = os.path.join(run_dir, "v1.md")
    outcome = _script(ctx, workspace, ["scripts/render_rca.py", document_path, "--md", md_path], name="render")
    # The findings are already valid; a rendering error must not throw them
    # away. qym publishes them and says the Excel and Markdown files are missing.
    render_error = "" if outcome.returncode == 0 else f"render_rca.py failed:\n{outcome.output_tail}"

    uploads = [
        ("report.json", document_path),
        ("report.md", md_path),
        ("report.xlsx", os.path.join(run_dir, "v1.xlsx")),
        ("review_notes.md", notes_path),
    ]
    for artifact, path in uploads:
        if os.path.isfile(path):
            with open(path, "rb") as fh:
                ctx.client.put_artifact(ctx.task["id"], artifact, fh.read())
    return {"rework": rework, "render_error": render_error}


HANDLERS: dict[str, Callable[[Context, str], dict[str, Any]]] = {
    "prepare": prepare,
    "item": item,
    "review": review,
}
