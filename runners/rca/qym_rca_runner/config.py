"""The runner's settings, read once from the environment at start."""

from __future__ import annotations

import os
import re
from dataclasses import dataclass, field
from typing import Optional


def _int(name: str, default: int, low: int, high: int) -> int:
    raw = os.environ.get(name, "").strip()
    if not raw:
        return default
    try:
        value = int(raw)
    except ValueError:
        raise SystemExit(f"{name} must be a whole number, got {raw!r}") from None
    if not low <= value <= high:
        raise SystemExit(f"{name} must be between {low} and {high}, got {value}")
    return value


@dataclass(frozen=True)
class Config:
    qym_url: str
    project_id: str
    api_key: str
    runner_key: str
    runner_name: str
    kit_dir: str
    work_dir: str
    max_sessions: int
    session_memory_mb: int
    opencode_bin: str
    opencode_config: Optional[str]
    model_base_url: str
    model_name: str
    ca_bundle: Optional[str]
    keep_workspaces: bool
    poll_seconds: int = 5
    # Variables a session may see. Everything else of the runner's environment,
    # the qym key above all, is left out.
    session_env_names: tuple[str, ...] = field(
        default=(
            "PATH",
            "LANG",
            "LC_ALL",
            "TZ",
            "HTTPS_PROXY",
            "HTTP_PROXY",
            "NO_PROXY",
            "https_proxy",
            "http_proxy",
            "no_proxy",
            "REQUESTS_CA_BUNDLE",
            "SSL_CERT_FILE",
            "NODE_EXTRA_CA_CERTS",
            "RCA_MODEL_API_KEY",
            "LANGFUSE_HOST",
            "LANGFUSE_BASE_URL",
            "LANGFUSE_PUBLIC_KEY",
            "LANGFUSE_SECRET_KEY",
            "DATAIKU_HOST",
            "DATAIKU_API_KEY",
            "DATAIKU_DATABASE",
        )
    )


def load() -> Config:
    missing = [n for n in ("QYM_URL", "QYM_PROJECT_ID", "QYM_API_KEY") if not os.environ.get(n, "").strip()]
    if missing:
        raise SystemExit("Set " + ", ".join(missing) + " (see rca-runner.env.example)")
    key = os.environ.get("RUNNER_KEY", "rca-runner").strip()
    if not re.fullmatch(r"[A-Za-z0-9_.:-]{1,100}", key):
        raise SystemExit("RUNNER_KEY may use letters, digits and _ . : - (at most 100)")
    opencode_config = os.environ.get("RCA_OPENCODE_CONFIG", "").strip() or None
    model_base_url = os.environ.get("RCA_MODEL_BASE_URL", "").strip()
    model_name = os.environ.get("RCA_MODEL_NAME", "").strip()
    if not opencode_config and not (model_base_url and model_name):
        raise SystemExit(
            "Give the model: RCA_MODEL_BASE_URL and RCA_MODEL_NAME (and RCA_MODEL_API_KEY), "
            "or RCA_OPENCODE_CONFIG with the path of a complete opencode.json"
        )
    return Config(
        qym_url=os.environ["QYM_URL"].strip().rstrip("/"),
        project_id=os.environ["QYM_PROJECT_ID"].strip(),
        api_key=os.environ["QYM_API_KEY"].strip(),
        runner_key=key,
        runner_name=os.environ.get("RUNNER_NAME", "").strip() or key,
        kit_dir=os.environ.get("RCA_KIT_DIR", "/opt/rca-kit").strip(),
        work_dir=os.environ.get("RCA_WORK_DIR", "/work").strip(),
        max_sessions=_int("RCA_MAX_SESSIONS", 10, 1, 10),
        session_memory_mb=_int("RCA_SESSION_MEMORY_MB", 1500, 256, 16384),
        opencode_bin=os.environ.get("OPENCODE_BIN", "opencode").strip(),
        opencode_config=opencode_config,
        model_base_url=model_base_url,
        model_name=model_name,
        ca_bundle=os.environ.get("RUNNER_CA_BUNDLE", "").strip() or None,
        keep_workspaces=os.environ.get("RCA_KEEP_WORKSPACES", "").strip().lower() in ("1", "true", "yes"),
    )
