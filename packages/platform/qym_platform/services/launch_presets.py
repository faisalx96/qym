"""Launch presets: ready-made evaluations members start in one click (migration 0110).

The eval team (project managers) turns one of an environment's config presets into a
launch preset: a name and a plain description, optionally a dataset, a locked product
call limit and the few fields a member may change. A member then runs it from the
"Run an evaluation" page, which only ever sends values for those fields.

A launch is an ordinary experiment. :func:`build_spec` takes the config preset's
version (pinned, else the current one), re-maps it onto the environment's current
schema (``eval_presets.remap_version``), writes the dataset, the member's values and
the call limit, and the route hands the document to ``api.experiments.launch_experiment``
with ``base_source`` naming the preset version, so every experiment rule (roles,
priority, rate limit, validation, keys, tokens) applies unchanged.

Rules this module adds:

- **Exposed fields only.** A value for any pointer that is not one of the preset's
  ``fields`` is refused (422). Fields may point into ``/env_overrides/...`` or
  ``/evaluator/...``; never at platform-owned keys, ``run_metadata``,
  ``slot_bindings`` (the models stay the eval team's choice) or the call limit.
- **Call limit.** ``max_concurrency`` is written to ``/evaluator/config/max_concurrency``
  at every launch: how many dataset items the Evaluation Service sends to the
  product at the same time. Members never see or change it.
- **One at a time.** While a member's earlier launch of the same preset is still
  queued or running, a new launch returns that experiment instead
  (:func:`active_launch`); the route locks the preset row first, so two fast clicks
  create one experiment.
- **Plain words.** :func:`run_status` turns job states into a phase, a sentence and,
  while waiting, the number of runs ahead (local dispatch order plus the remote
  queue snapshot). Raw job errors are only shown to project managers.
"""

from __future__ import annotations

import copy
import re
from dataclasses import dataclass
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple

from sqlalchemy import func
from sqlalchemy.orm import Session

from qym_platform.db.models import (
    EvalConfigPreset,
    EvalConfigPresetVersion,
    EvalEnvironment,
    EvalEnvironmentSchema,
    EvalExperiment,
    EvalExperimentJob,
    EvalExperimentStatus,
    EvalJobStatus,
    EvalLaunchPreset,
    EvalLaunchPresetRun,
    Run,
    RunItem,
    RunItemScore,
    RunMetricSpec,
)
from qym_platform.services import eval_presets
from qym_platform.services.eval_config import PLATFORM_OWNED_CONFIG_FIELDS
from qym_platform.services.eval_experiments import current_jobs
from qym_platform.services.eval_queue import linked_runs, queue_positions
from qym_platform.services.eval_remote_queue import read_snapshot
from qym_platform.services.eval_run_scores import run_metric_summaries
from qym_platform.services.eval_schema_form import split_pointer

FIELD_TYPES = ("text", "number", "integer", "boolean", "choice", "dataset")
MAX_FIELDS = 20
MAX_SUMMARY_METRICS = 20
MAX_CHOICES = 50
MAX_CONCURRENCY_LIMIT = 1000
CALL_LIMIT_POINTER = "/evaluator/config/max_concurrency"
DATASET_POINTER = "/evaluator/dataset"
DATASET_VERSION_POINTER = "/evaluator/dataset_version"
DEFAULT_PASS_THRESHOLD = 1.0
ACTIVE_EXPERIMENT_STATUSES = (EvalExperimentStatus.QUEUED, EvalExperimentStatus.RUNNING)
_REFUSED_EVALUATOR = {"model", "datasets", "task", "config"}
_REFUSED_CONFIG = set(PLATFORM_OWNED_CONFIG_FIELDS) | {"max_concurrency", "run_metadata"}
_PRIORITY_RANK = {"HIGH": 0, "NORMAL": 1, "LOW": 2}


class LaunchPresetError(Exception):
    """A refusal with an HTTP status and a plain message (or a structured detail)."""

    def __init__(self, status_code: int, detail: Any) -> None:
        super().__init__(str(detail))
        self.status_code = status_code
        self.detail = detail


# --------------------------------------------------------------------------- pointers


def pointer_allowed(pointer: str) -> bool:
    """Whether a member may be given ``pointer`` (see the module rules)."""
    try:
        parts = split_pointer(pointer)
    except ValueError:
        return False
    if not parts or any(not part for part in parts):
        return False
    if parts[0] == "env_overrides":
        return len(parts) >= 2
    if parts[0] != "evaluator" or len(parts) < 2:
        return False
    if parts[1] == "config":
        return len(parts) == 3 and parts[2] not in _REFUSED_CONFIG
    return len(parts) == 2 and parts[1] not in _REFUSED_EVALUATOR


def get_pointer(document: Any, pointer: str) -> Any:
    node = document
    for part in split_pointer(pointer):
        if not isinstance(node, Mapping) or part not in node:
            return None
        node = node[part]
    return copy.deepcopy(node)


def set_pointer(document: Dict[str, Any], pointer: str, value: Any) -> None:
    parts = split_pointer(pointer)
    node = document
    for part in parts[:-1]:
        child = node.get(part)
        if not isinstance(child, dict):
            child = {}
            node[part] = child
        node = child
    node[parts[-1]] = value


# --------------------------------------------------------------------------- definitions


def _text(value: Any, name: str, limit: int, *, required: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise LaunchPresetError(422, f"{name} must be text")
    value = value.strip()
    if required and not value:
        raise LaunchPresetError(422, f"{name} must not be empty")
    if len(value) > limit:
        raise LaunchPresetError(422, f"{name} must be at most {limit} characters")
    return value


def normalize_fields(raw: Any) -> List[Dict[str, Any]]:
    """Check the eval team's field list; returns the stored shape."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise LaunchPresetError(422, "fields must be a list")
    if len(raw) > MAX_FIELDS:
        raise LaunchPresetError(422, f"A preset can expose at most {MAX_FIELDS} fields")
    fields: List[Dict[str, Any]] = []
    seen: set = set()
    for index, item in enumerate(raw, 1):
        if not isinstance(item, Mapping):
            raise LaunchPresetError(422, f"Field {index} must be an object")
        pointer = _text(item.get("pointer"), f"Field {index} pointer", 500, required=True)
        if not pointer_allowed(pointer):
            raise LaunchPresetError(
                422,
                f"Field {index} ({pointer}) cannot be exposed. Use a setting under "
                "/env_overrides/ or /evaluator/; models, run metadata and the call "
                "limit stay locked.",
            )
        if pointer in seen:
            raise LaunchPresetError(422, f"Field {pointer} is listed twice")
        seen.add(pointer)
        kind = item.get("type") or "text"
        if kind not in FIELD_TYPES:
            raise LaunchPresetError(
                422, f"Field {index} type must be one of: {', '.join(FIELD_TYPES)}"
            )
        if kind == "dataset" and pointer != DATASET_POINTER:
            raise LaunchPresetError(
                422, f"The dataset type is only for {DATASET_POINTER}"
            )
        field = {
            "pointer": pointer,
            "label": _text(item.get("label"), f"Field {index} label", 120, required=True),
            "help": _text(item.get("help"), f"Field {index} help", 500),
            "type": kind,
        }
        if kind == "choice":
            options = item.get("options")
            if not isinstance(options, list) or not 1 <= len(options) <= MAX_CHOICES:
                raise LaunchPresetError(
                    422, f"Field {index} needs 1 to {MAX_CHOICES} options"
                )
            cleaned = []
            for option in options:
                if not isinstance(option, (str, int, float)) or isinstance(option, bool):
                    raise LaunchPresetError(
                        422, f"Field {index} options must be text or numbers"
                    )
                cleaned.append(option)
            field["options"] = cleaned
        if "default" in item and item["default"] is not None:
            field["default"] = coerce_value(field, item["default"])
        fields.append(field)
    return fields


def normalize_summary_metrics(raw: Any) -> List[Dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise LaunchPresetError(422, "summary_metrics must be a list")
    if len(raw) > MAX_SUMMARY_METRICS:
        raise LaunchPresetError(
            422, f"The summary can show at most {MAX_SUMMARY_METRICS} metrics"
        )
    out: List[Dict[str, Any]] = []
    seen: set = set()
    for index, item in enumerate(raw, 1):
        if not isinstance(item, Mapping):
            raise LaunchPresetError(422, f"Summary metric {index} must be an object")
        name = _text(item.get("name"), f"Summary metric {index} name", 200, required=True)
        if name in seen:
            raise LaunchPresetError(422, f"Summary metric {name} is listed twice")
        seen.add(name)
        entry: Dict[str, Any] = {
            "name": name,
            "label": _text(item.get("label"), f"Summary metric {index} label", 120)
            or name,
        }
        threshold = item.get("pass_threshold")
        if threshold is not None:
            if isinstance(threshold, bool) or not isinstance(threshold, (int, float)):
                raise LaunchPresetError(
                    422, f"Summary metric {index} pass threshold must be a number"
                )
            entry["pass_threshold"] = float(threshold)
        out.append(entry)
    return out


_JSON_TYPE_TO_FIELD = {"integer": "integer", "number": "number", "boolean": "boolean", "string": "text"}


def _resolve_node(node: Any, defs: Mapping[str, Any]) -> Optional[Dict[str, Any]]:
    """A schema node with ``$ref`` followed and a nullable union narrowed to its non-null branch."""
    for _ in range(10):
        if not isinstance(node, Mapping):
            return None
        ref = node.get("$ref")
        if isinstance(ref, str):
            node = defs.get(ref.rsplit("/", 1)[-1])
            continue
        branches = node.get("anyOf") or node.get("oneOf")
        if isinstance(branches, list):
            real = [b for b in branches if not (isinstance(b, Mapping) and b.get("type") == "null")]
            if len(real) == 1:
                node = real[0]
                continue
        return dict(node)
    return None


def _schema_node(schema: Optional[Mapping[str, Any]], parts: Sequence[str]) -> Optional[Dict[str, Any]]:
    if not isinstance(schema, Mapping):
        return None
    defs = schema.get("$defs") or schema.get("definitions") or {}
    node: Optional[Dict[str, Any]] = _resolve_node(schema, defs)
    for part in parts:
        props = node.get("properties") if node else None
        if not isinstance(props, Mapping) or part not in props:
            return None
        node = _resolve_node(props[part], defs)
    return node


def schema_field_type(
    db: Session, env: EvalEnvironment, pointer: str
) -> Optional[Tuple[str, Optional[List[Any]]]]:
    """``(type, choices)`` the Evaluation Service declares for ``pointer``, or ``None`` when it does not say.

    The eval team picks a type for each exposed setting; when the service's schema
    declares one, the schema wins, so a member's value is sent as the service expects
    (``"3"`` for an integer setting would be refused at launch).
    """
    parts = split_pointer(pointer)
    if not parts:
        return None
    if parts[0] == "evaluator":
        from qym_platform.services.eval_config import EvaluatorInputs
        from qym_platform.services.eval_evaluator_schema import environment_evaluator_schema

        schema = environment_evaluator_schema(db, env) or EvaluatorInputs.model_json_schema()
        node = _schema_node(schema, parts[1:])
    elif parts[0] == "env_overrides":
        row = db.get(EvalEnvironmentSchema, env.current_schema_id) if env.current_schema_id else None
        node = _schema_node(row.schema_json if row is not None else None, parts[1:])
    else:
        return None
    if not node:
        return None
    enum = node.get("enum")
    if isinstance(enum, list) and enum and all(
        isinstance(o, (str, int, float)) and not isinstance(o, bool) for o in enum
    ):
        return "choice", list(enum)
    kind = _JSON_TYPE_TO_FIELD.get(str(node.get("type") or ""))
    return (kind, None) if kind else None


def _is_number(value: Any) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _fits_schema(field: Mapping[str, Any], kind: str, choices: Optional[List[Any]]) -> bool:
    """Whether the eval team's own type is a narrower form of what the service declares.

    A choice of numbers for a number setting, or a whole number for a number setting,
    sends values the service accepts, so the team's choice is kept.
    """
    mine = field.get("type")
    options = field.get("options") or []
    if mine == kind and kind != "choice":
        return True
    if mine == "choice" and options:
        if kind == "choice":
            return all(o in (choices or []) for o in options)
        if kind == "text":
            return all(isinstance(o, str) for o in options)
        if kind == "number":
            return all(_is_number(o) for o in options)
        if kind == "integer":
            return all(_is_number(o) and int(o) == o for o in options)
        return False
    return mine == "integer" and kind == "number"


def apply_schema_types(
    db: Session, env: EvalEnvironment, fields: List[Dict[str, Any]]
) -> List[Dict[str, Any]]:
    """The fields with a type the service accepts: the team's own when it fits the
    service's schema, otherwise the type the schema declares."""
    out = []
    for field in fields:
        declared = schema_field_type(db, env, field["pointer"]) if field["type"] != "dataset" else None
        if declared is not None:
            kind, choices = declared
            if not _fits_schema(field, kind, choices):
                field = {**field, "type": kind}
                if kind == "choice":
                    field["options"] = field.get("options") or choices
                else:
                    field.pop("options", None)
                if "default" in field:
                    field["default"] = coerce_value(field, field["default"])
        out.append(field)
    return out


_SCHEMA_TYPE_WORDS = {
    "integer": "must be a whole number",
    "number": "must be a number",
    "boolean": "must be yes or no",
    "string": "must be text",
}


def _plain_message(message: str) -> str:
    """A JSON-schema message in plain words (``'3' is not of type 'integer'`` → must be a whole number)."""
    match = re.search(r"is not of type '(\w+)'", message)
    if match and match.group(1) in _SCHEMA_TYPE_WORDS:
        return f"This value {_SCHEMA_TYPE_WORDS[match.group(1)]}."
    if " is less than the minimum of " in message:
        return "This value is too small (the lowest allowed is " + message.rsplit(" ", 1)[-1] + ")."
    if " is greater than the maximum of " in message:
        return "This value is too large (the highest allowed is " + message.rsplit(" ", 1)[-1] + ")."
    if " is not one of " in message:
        return "This value is not one of the allowed choices."
    return message


def coerce_value(field: Mapping[str, Any], value: Any) -> Any:
    """A member's value in the field's type, or a plain 422 naming the field."""
    label = field.get("label") or field.get("pointer")
    kind = field.get("type") or "text"
    if value is None:
        return None
    if kind in ("text", "dataset"):
        if isinstance(value, (int, float)) and not isinstance(value, bool):
            value = str(value)
        if not isinstance(value, str):
            raise LaunchPresetError(422, f"{label} must be text")
        value = value.strip()
        if len(value) > 5000:
            raise LaunchPresetError(422, f"{label} is too long")
        return value
    if kind == "boolean":
        if not isinstance(value, bool):
            raise LaunchPresetError(422, f"{label} must be yes or no")
        return value
    if kind in ("number", "integer"):
        if isinstance(value, str):
            try:
                value = float(value.strip())
            except ValueError:
                raise LaunchPresetError(422, f"{label} must be a number") from None
        if isinstance(value, bool) or not isinstance(value, (int, float)):
            raise LaunchPresetError(422, f"{label} must be a number")
        if value != value or value in (float("inf"), float("-inf")):
            raise LaunchPresetError(422, f"{label} must be a number")
        if kind == "integer":
            if int(value) != value:
                raise LaunchPresetError(422, f"{label} must be a whole number")
            return int(value)
        return value
    if kind == "choice":
        options = field.get("options") or []
        if value not in options:
            raise LaunchPresetError(
                422, f"{label} must be one of: {', '.join(str(o) for o in options)}"
            )
        return value
    raise LaunchPresetError(422, f"{label} has an unknown type")


def resolve_source(
    db: Session,
    project_id: str,
    environment_id: Any,
    config_preset_id: Any,
    config_preset_version: Any,
) -> Tuple[EvalEnvironment, EvalConfigPreset, Optional[int]]:
    """The environment and config preset a definition names, both of this project."""
    if not isinstance(environment_id, str) or not environment_id:
        raise LaunchPresetError(422, "Pick an environment")
    env = (
        db.query(EvalEnvironment)
        .filter(EvalEnvironment.id == environment_id, EvalEnvironment.project_id == project_id)
        .first()
    )
    if env is None:
        raise LaunchPresetError(404, "Environment not found")
    if not isinstance(config_preset_id, str) or not config_preset_id:
        raise LaunchPresetError(422, "Pick a config preset of the environment")
    try:
        preset = eval_presets.get_preset(db, env, config_preset_id)
    except eval_presets.PresetError as exc:
        raise LaunchPresetError(exc.status_code, exc.detail) from None
    version: Optional[int] = None
    if config_preset_version is not None:
        if isinstance(config_preset_version, bool) or not isinstance(
            config_preset_version, int
        ):
            raise LaunchPresetError(422, "config_preset_version must be a whole number")
        try:
            eval_presets.get_version(db, preset, config_preset_version)
        except eval_presets.PresetError as exc:
            raise LaunchPresetError(exc.status_code, exc.detail) from None
        version = config_preset_version
    elif eval_presets.current_version(db, preset) is None:
        raise LaunchPresetError(422, "The config preset has no published version")
    return env, preset, version


def name_taken(
    db: Session, project_id: str, name: str, exclude_id: Optional[str] = None
) -> bool:
    query = db.query(EvalLaunchPreset.id).filter(
        EvalLaunchPreset.project_id == project_id,
        func.lower(EvalLaunchPreset.name) == name.lower(),
    )
    if exclude_id:
        query = query.filter(EvalLaunchPreset.id != exclude_id)
    return query.first() is not None


# --------------------------------------------------------------------------- launch


@dataclass
class BuiltSpec:
    spec: Dict[str, Any]
    version: EvalConfigPresetVersion
    dropped: List[Dict[str, Any]]


def source_version(db: Session, preset: EvalLaunchPreset) -> EvalConfigPresetVersion:
    config_preset = db.get(EvalConfigPreset, preset.config_preset_id)
    if config_preset is None:
        raise LaunchPresetError(409, "This evaluation's setup was removed. Contact the eval team.")
    if preset.config_preset_version is not None:
        try:
            return eval_presets.get_version(db, config_preset, preset.config_preset_version)
        except eval_presets.PresetError:
            raise LaunchPresetError(
                409, "This evaluation's setup was removed. Contact the eval team."
            ) from None
    version = eval_presets.current_version(db, config_preset)
    if version is None:
        raise LaunchPresetError(409, "This evaluation is not ready yet. Contact the eval team.")
    return version


def build_spec(
    db: Session,
    preset: EvalLaunchPreset,
    env: EvalEnvironment,
    values: Mapping[str, Any],
) -> BuiltSpec:
    """The experiment spec for one launch with the member's ``values`` applied."""
    version = source_version(db, preset)
    schema = (
        db.get(EvalEnvironmentSchema, env.current_schema_id)
        if env.current_schema_id
        else None
    )
    if schema is None:
        raise LaunchPresetError(409, "This evaluation is not ready yet. Contact the eval team.")
    remapped = eval_presets.remap_version(db, version, schema)
    if remapped.errors:
        raise LaunchPresetError(
            409,
            "This evaluation needs an update by the eval team before it can run.",
        )
    spec = copy.deepcopy(remapped.config)
    if preset.dataset:
        set_pointer(spec, DATASET_POINTER, preset.dataset)
        set_pointer(spec, DATASET_VERSION_POINTER, preset.dataset_version or None)
    fields = {f["pointer"]: f for f in (preset.fields or []) if isinstance(f, Mapping)}
    unknown = sorted(set(values) - set(fields))
    if unknown:
        raise LaunchPresetError(
            422,
            {
                "message": "Some values cannot be changed for this evaluation.",
                "errors": [
                    {"pointer": p, "label": p, "message": "This setting is locked."}
                    for p in unknown
                ],
            },
        )
    for pointer, field in fields.items():
        if pointer in values:
            value = coerce_value(field, values[pointer])
        elif "default" in field:
            value = field["default"]
        else:
            continue
        if value is None or value == "":
            continue
        set_pointer(spec, pointer, value)
    if preset.max_concurrency:
        set_pointer(spec, CALL_LIMIT_POINTER, int(preset.max_concurrency))
    return BuiltSpec(spec=spec, version=version, dropped=list(remapped.dropped))


def field_defaults(
    db: Session, preset: EvalLaunchPreset, env: Optional[EvalEnvironment]
) -> Dict[str, Any]:
    """``{pointer: value}`` a member sees first: the field default, else the preset's value."""
    document: Dict[str, Any] = {}
    try:
        version = source_version(db, preset)
        document = copy.deepcopy(version.config or {})
        if env is not None and env.current_schema_id:
            schema = db.get(EvalEnvironmentSchema, env.current_schema_id)
            if schema is not None:
                document = eval_presets.remap_version(db, version, schema).config
    except LaunchPresetError:
        document = {}
    if preset.dataset:
        set_pointer(document, DATASET_POINTER, preset.dataset)
    out: Dict[str, Any] = {}
    for field in preset.fields or []:
        if not isinstance(field, Mapping):
            continue
        pointer = field.get("pointer")
        if not isinstance(pointer, str):
            continue
        out[pointer] = field["default"] if "default" in field else get_pointer(document, pointer)
    return out


def active_launch(
    db: Session, preset_id: str, user_id: str
) -> Optional[EvalExperiment]:
    """The member's launch of this preset that is still queued or running."""
    return (
        db.query(EvalExperiment)
        .join(EvalLaunchPresetRun, EvalLaunchPresetRun.experiment_id == EvalExperiment.id)
        .filter(
            EvalLaunchPresetRun.launch_preset_id == preset_id,
            EvalLaunchPresetRun.user_id == user_id,
            EvalExperiment.status.in_(ACTIVE_EXPERIMENT_STATUSES),
        )
        .order_by(EvalExperiment.created_at.desc())
        .first()
    )


_FIELD_ERROR_KEYS = ("pointer", "form_pointer")


def plain_launch_errors(
    preset: EvalLaunchPreset, detail: Any
) -> Dict[str, Any]:
    """An experiment create refusal, said in plain words, with field labels when we know them."""
    fields = [f for f in (preset.fields or []) if isinstance(f, Mapping)]
    if isinstance(detail, Mapping):
        out = []
        for error in detail.get("errors") or []:
            if not isinstance(error, Mapping):
                continue
            pointer = next(
                (
                    error.get(key)
                    for key in _FIELD_ERROR_KEYS
                    if isinstance(error.get(key), str) and error.get(key)
                ),
                "",
            )
            field = next(
                (
                    f
                    for f in fields
                    if pointer == f["pointer"] or pointer.startswith(f["pointer"] + "/")
                ),
                None,
            )
            out.append(
                {
                    "pointer": field["pointer"] if field else None,
                    "label": field["label"] if field else None,
                    "message": _plain_message(str(error.get("message") or "This value is not valid.")),
                }
            )
        if any(e["pointer"] for e in out):
            message = "Some values are not valid. Fix them and run again."
        else:
            message = (
                "This evaluation cannot start because of its setup. Contact the eval team."
            )
        return {"message": message, "errors": out}
    return {"message": str(detail or "The evaluation could not start."), "errors": []}


# --------------------------------------------------------------------------- status


def _rank(priority: Any) -> int:
    return _PRIORITY_RANK.get(str(priority or "NORMAL").upper(), 1)


def runs_ahead(
    db: Session,
    job: EvalExperimentJob,
    *,
    positions: Mapping[str, int],
    snapshot: Optional[Mapping[str, Any]],
) -> Optional[int]:
    """How many runs start before this waiting job: our queue, then the service's.

    A job still queued in qym waits for the jobs before it in its environment and for
    every remote job already waiting at its priority or higher. A submitted job waits
    for remote jobs of a higher priority, or of the same priority sent earlier.
    ``None`` when there is nothing to count (not waiting, or no snapshot).
    """
    mine = _rank(job.priority)
    items = [
        item
        for item in (snapshot or {}).get("items") or []
        if isinstance(item, Mapping) and item.get("status") == "PENDING"
    ]
    if job.status == EvalJobStatus.QUEUED:
        local = max(int(positions.get(job.id, 1)) - 1, 0)
        remote = sum(1 for item in items if _rank(item.get("priority")) <= mine)
        return local + remote
    if job.status in (EvalJobStatus.SUBMITTING, EvalJobStatus.SUBMITTED):
        if snapshot is None:
            return None
        own = next(
            (item for item in items if item.get("remote_job_id") == job.remote_job_id),
            None,
        )
        if own is None:
            return None
        own_created = str(own.get("created_at") or "")
        return sum(
            1
            for item in items
            if item is not own
            and (
                _rank(item.get("priority")) < mine
                or (
                    _rank(item.get("priority")) == mine
                    and str(item.get("created_at") or "") < own_created
                )
            )
        )
    return None


_FAILED_MESSAGES = {
    EvalJobStatus.FAILED: "The evaluation failed. Contact the eval team if this repeats.",
    EvalJobStatus.TIMED_OUT: "The evaluation took too long and was stopped.",
    EvalJobStatus.CANCELLED: "The evaluation was cancelled.",
}


def run_status(
    db: Session,
    experiment: EvalExperiment,
    jobs: Sequence[EvalExperimentJob],
    *,
    positions: Mapping[str, int],
    snapshots: Mapping[str, Optional[Mapping[str, Any]]],
    show_details: bool,
) -> Dict[str, Any]:
    """``{phase, message, runs_ahead, detail}`` for a member's launch."""
    jobs = current_jobs(list(jobs))
    statuses = {job.status for job in jobs}
    detail = None
    if show_details:
        errors = [job.error or job.wait_reason for job in jobs if job.error or job.wait_reason]
        detail = "; ".join(str(e) for e in errors)[:2000] or None
    if not jobs:
        return {"phase": "queued", "message": "Waiting to start.", "runs_ahead": None, "detail": detail}
    if statuses & {EvalJobStatus.RUNNING, EvalJobStatus.CANCELLING}:
        return {"phase": "running", "message": "Running now.", "runs_ahead": 0, "detail": detail}
    waiting = [
        job
        for job in jobs
        if job.status
        in (EvalJobStatus.QUEUED, EvalJobStatus.SUBMITTING, EvalJobStatus.SUBMITTED)
    ]
    if waiting:
        counts = [
            runs_ahead(
                db, job, positions=positions, snapshot=snapshots.get(job.environment_id)
            )
            for job in waiting
        ]
        known = [c for c in counts if c is not None]
        ahead = min(known) if known else None
        if ahead is None:
            message = "Waiting to start."
        elif ahead == 0:
            message = "Next in line."
        else:
            message = f"{ahead} run{'s' if ahead != 1 else ''} ahead of yours."
        return {"phase": "queued", "message": message, "runs_ahead": ahead, "detail": detail}
    if EvalJobStatus.BLOCKED in statuses:
        return {
            "phase": "on_hold",
            "message": "The evaluation is on hold. Contact the eval team.",
            "runs_ahead": None,
            "detail": detail,
        }
    if statuses == {EvalJobStatus.SUCCEEDED}:
        return {"phase": "done", "message": "Finished.", "runs_ahead": None, "detail": detail}
    if EvalJobStatus.SUCCEEDED in statuses:
        return {
            "phase": "done",
            "message": "Finished, but part of the evaluation did not complete.",
            "runs_ahead": None,
            "detail": detail,
        }
    for status in (EvalJobStatus.FAILED, EvalJobStatus.TIMED_OUT, EvalJobStatus.CANCELLED):
        if status in statuses:
            phase = "cancelled" if status == EvalJobStatus.CANCELLED else "failed"
            return {
                "phase": phase,
                "message": _FAILED_MESSAGES[status],
                "runs_ahead": None,
                "detail": detail,
            }
    return {"phase": "queued", "message": "Waiting to start.", "runs_ahead": None, "detail": detail}


def results_summary(
    db: Session, run: Run, summary_metrics: Sequence[Mapping[str, Any]]
) -> Dict[str, Any]:
    """Per metric: a plain label, the mean and how many items passed."""
    summary = run_metric_summaries(db, {run.id: run}).get(run.id) or {}
    means: Dict[str, Optional[float]] = summary.get("means") or {}
    wanted = list(summary_metrics) or [{"name": name, "label": name} for name in means]
    specs = {
        spec.metric_name: spec
        for spec in db.query(RunMetricSpec).filter(RunMetricSpec.run_id == run.id)
    }
    metrics = []
    for entry in wanted:
        name = str(entry.get("name"))
        spec = specs.get(name)
        threshold = entry.get("pass_threshold")
        if threshold is None:
            threshold = (
                spec.pass_threshold
                if spec is not None and spec.pass_threshold is not None
                else DEFAULT_PASS_THRESHOLD
            )
        lower_is_better = bool(spec is not None and spec.direction == "minimize")
        score = RunItemScore.score_numeric
        passed_filter = score <= threshold if lower_is_better else score >= threshold
        base = (
            db.query(func.count(RunItemScore.item_id))
            .join(
                RunItem,
                (RunItem.run_id == RunItemScore.run_id)
                & (RunItem.item_id == RunItemScore.item_id),
            )
            .filter(
                RunItemScore.run_id == run.id,
                RunItemScore.metric_name == name,
                RunItem.error.is_(None),
                score.isnot(None),
            )
        )
        scored = int(base.scalar() or 0)
        passed = int(base.filter(passed_filter).scalar() or 0)
        metrics.append(
            {
                "name": name,
                "label": str(entry.get("label") or name),
                "mean": means.get(name),
                "passed": passed,
                "scored": scored,
                "pass_threshold": threshold,
            }
        )
    return {
        "run_id": run.id,
        "item_count": summary.get("item_count", 0),
        "error_item_count": summary.get("error_item_count", 0),
        "metrics": metrics,
    }


def launch_rows(
    db: Session,
    links: Sequence[EvalLaunchPresetRun],
    *,
    presets: Mapping[str, EvalLaunchPreset],
    show_details: bool,
) -> List[Dict[str, Any]]:
    """The payload of each launch: status in words, runs ahead, and the summary when done."""
    experiment_ids = [link.experiment_id for link in links]
    if not experiment_ids:
        return []
    experiments = {
        x.id: x
        for x in db.query(EvalExperiment).filter(EvalExperiment.id.in_(experiment_ids))
    }
    jobs_by_experiment: Dict[str, List[EvalExperimentJob]] = {}
    for job in db.query(EvalExperimentJob).filter(
        EvalExperimentJob.experiment_id.in_(experiment_ids)
    ):
        jobs_by_experiment.setdefault(job.experiment_id, []).append(job)
    all_jobs = [job for jobs in jobs_by_experiment.values() for job in jobs]
    env_ids = {job.environment_id for job in all_jobs}
    positions = queue_positions(db, env_ids)
    snapshots = {env_id: read_snapshot(db, env_id) for env_id in env_ids}
    runs = linked_runs(db, all_jobs)
    out = []
    for link in links:
        experiment = experiments.get(link.experiment_id)
        if experiment is None:
            continue
        jobs = jobs_by_experiment.get(experiment.id, [])
        status = run_status(
            db,
            experiment,
            jobs,
            positions=positions,
            snapshots=snapshots,
            show_details=show_details,
        )
        current = current_jobs(jobs)
        run = next((runs[j.id] for j in current if j.id in runs), None)
        preset = presets.get(link.launch_preset_id)
        summary = None
        if run is not None and status["phase"] == "done":
            summary = results_summary(
                db, run, (preset.summary_metrics if preset else None) or []
            )
        out.append(
            {
                "id": link.id,
                "launch_preset_id": link.launch_preset_id,
                "launch_preset_name": preset.name if preset else None,
                "experiment_id": experiment.id,
                "experiment_status": experiment.status.value,
                "run_id": run.id if run is not None else None,
                "values": link.values or {},
                "created_at": link.created_at,
                **status,
                "summary": summary,
            }
        )
    return out


_SLUG = re.compile(r"\s+")


def experiment_name(preset: EvalLaunchPreset, user_label: str) -> str:
    return _SLUG.sub(" ", f"{preset.name} · {user_label}").strip()[:200]


def iter_fields(preset: EvalLaunchPreset) -> Iterable[Mapping[str, Any]]:
    return (f for f in preset.fields or [] if isinstance(f, Mapping))
