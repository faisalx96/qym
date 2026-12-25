"""Receive-time worker state and the control document for Viz agent."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from typing import Any, Optional

from cryptography.fernet import InvalidToken
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from qym_platform import secrets as secret_storage
from qym_platform.auth import Principal
from qym_platform.datetime_utils import to_api_timestamp
from qym_platform.db.models import (
    ApiKey, AuditLog, PerformanceTarget, PerformanceTargetToken, Project, VizAgentRun, VizAgentWorker,
)
from qym_platform.services import (
    performance_control, performance_redaction, viz_agent_settings as settings,
)
from qym_platform.services.performance_ingest import refusal
from qym_platform.services.performance_runs import PerformanceError
from qym_platform.services.performance_views import Access
from qym_platform.settings import PlatformSettings

ACTIVE = ("queued", "running", "waiting_for_token", "stopping")


def lock_project(db: Session, project_id: str) -> None:
    """Serialize registration, key changes, settings and starts, even before the first row."""
    if db.get_bind().dialect.name == "sqlite":
        # SQLite ignores FOR UPDATE. Acquire the writer lock before reading the state.
        db.execute(
            update(VizAgentWorker).where(VizAgentWorker.project_id == project_id)
            .values(updated_at=VizAgentWorker.updated_at)
            .execution_options(synchronize_session=False)
        )
    else:
        # Serialize starts without blocking the foreign key check of a load
        # test which may already hold the target row.
        db.execute(select(Project.id).where(Project.id == project_id).with_for_update(key_share=True))


def find(db: Session, project_id: str, *, lock: bool = False) -> Optional[VizAgentWorker]:
    query = select(VizAgentWorker).where(VizAgentWorker.project_id == project_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    return db.scalar(query)


def active_run(db: Session, project_id: str) -> Optional[VizAgentRun]:
    return db.scalar(select(VizAgentRun).where(
        VizAgentRun.project_id == project_id, VizAgentRun.status.in_(ACTIVE)
    ))


def _pinned(db: Session, project_id: str, run: Optional[VizAgentRun]) -> Optional[dict]:
    if run:
        return {"version": run.settings_version, "values": settings.pinned_values(run.settings)}
    latest = settings.current(db, project_id)
    return {"version": latest.version, "values": settings.stored_values(latest.values)} if latest else None


def check_public_data(
    db: Session, project_id: str, data: Any, *, bearer: Optional[str] = None,
    gateway_key_encrypted: Optional[str] = None,
) -> None:
    """Reject echoed credentials before worker text or settings can reach a page."""
    tokens = [bearer] if bearer else []
    encrypted = list(db.scalars(
        select(PerformanceTargetToken.token_encrypted).join(PerformanceTarget).where(
            PerformanceTarget.project_id == project_id, PerformanceTarget.kind == "chat",
            PerformanceTargetToken.name.in_(("access_token", "refresh_token")),
        )
    ))
    pinned = _pinned(db, project_id, active_run(db, project_id))
    gateway = settings.connection(db, project_id, pinned["values"]) if pinned else None
    if gateway and gateway.llm_api_key_encrypted:
        encrypted.append(gateway.llm_api_key_encrypted)
    if gateway_key_encrypted and gateway_key_encrypted not in encrypted:
        encrypted.append(gateway_key_encrypted)
    for value in encrypted:
        try:
            tokens.append(secret_storage.decrypt_llm_api_key(value))
        except (InvalidToken, RuntimeError, ValueError, TypeError):
            # An unreadable connection cannot have supplied a key to this process.
            continue
    masker = performance_redaction.Masker(tokens)

    def contains_token(value: Any) -> bool:
        if isinstance(value, dict):
            return any(contains_token(v) for v in value.values())
        if isinstance(value, list):
            return any(contains_token(v) for v in value)
        return isinstance(value, str) and masker.contains(value)

    if contains_token(data):
        raise refusal("contains_token")


def chosen(db: Session, worker: VizAgentWorker, principal: Principal) -> bool:
    if not worker.worker_key_id or worker.worker_key_id != principal.api_key_id:
        return False
    key = db.get(ApiKey, worker.worker_key_id)
    return bool(key and key.project_id == worker.project_id and key.kind == "user"
                and key.revoked_at is None)


def choose_key(
    db: Session, project_id: str, key_id: Optional[str], user_id: str, now: datetime
) -> None:
    lock_project(db, project_id)
    if key_id:
        key = db.get(ApiKey, key_id)
        if not key or key.project_id != project_id or key.kind != "user":
            raise PerformanceError("api_key_not_found", 404, "API key not found")
        if key.revoked_at:
            raise PerformanceError("api_key_revoked", 409, "Choose a key that is still active.")
    worker = find(db, project_id, lock=True)
    if not worker:
        worker = VizAgentWorker(project_id=project_id, key="default", name="Viz agent")
        db.add(worker)
        db.flush()
    if worker.worker_key_id == key_id:
        return
    if active_run(db, project_id):
        raise PerformanceError("run_active", 409, "Stop the active run before changing the key.")
    db.add(AuditLog(
        actor_user_id=user_id, action="viz_agent.worker.key", entity_type="viz_agent_worker",
        entity_id=worker.id, before={"key_id": worker.worker_key_id}, after={"key_id": key_id},
    ))
    worker.worker_key_id = key_id
    worker.worker_key_changed_by_user_id = user_id
    worker.worker_key_changed_at = now
    db.flush()


def register(
    db: Session, project_id: str, principal: Principal, key: str, instance: str,
    body: Any, now: datetime, config: PlatformSettings,
) -> tuple[dict, bool]:
    lock_project(db, project_id)
    worker = find(db, project_id, lock=True)
    first = not worker or worker.registered_at is None
    if not worker:
        worker = VizAgentWorker(project_id=project_id)
        db.add(worker)
    elif worker.worker_key_id and not chosen(db, worker, principal):
        raise refusal("tokens_not_disclosed")
    elif not first and worker.key != key:
        last = worker.last_heartbeat_at or worker.registered_at
        if now - last <= timedelta(seconds=config.viz_agent_stale_after_seconds) or active_run(db, project_id):
            raise PerformanceError("worker_limit_reached", 409, "This project already has a worker.")
    if instance != worker.instance_id or worker.key != key:
        worker.current_run_id = worker.settings_version = None
        worker.models = []
        worker.reported_state = "idle"
    worker.key = key
    worker.name = body.name
    worker.info = {
        **body.info.model_dump(), "registered_key_id": principal.api_key_id,
        "last_run_number": (worker.info or {}).get("last_run_number", 0),
    }
    worker.defaults = body.defaults.model_dump()
    worker.instance_id = instance
    worker.registered_at = worker.last_heartbeat_at = now
    db.flush()
    run = active_run(db, project_id)
    return {
        "id": worker.id, "key": worker.key, "instance_id": instance,
        "secrets_disclosed": chosen(db, worker, principal),
        "resumable_run_id": run.id if run and run.claimed_at else None,
        "limits": {
            "heartbeat_interval_s": 10, "control_interval_idle_s": 10,
            "control_interval_run_s": 2, "progress_interval_s": 5,
            "stale_after_s": config.viz_agent_stale_after_seconds,
            "progress_max_bytes": config.performance_progress_max_bytes,
            "chart_max_bytes": config.viz_agent_chart_max_bytes,
            "picture_max_bytes": config.viz_agent_picture_max_bytes,
            "page_max_bytes": config.viz_agent_page_max_bytes,
            "page_template_max_bytes": config.viz_agent_page_template_max_bytes,
            "questions_per_run_max": 2000,
        },
    }, first


def registered(
    db: Session, project_id: str, key: str, instance: str, *, lock: bool = False
) -> VizAgentWorker:
    if lock and db.get_bind().dialect.name == "sqlite":
        lock_project(db, project_id)
    worker = find(db, project_id, lock=lock)
    if not worker or worker.key != key or not worker.registered_at:
        raise PerformanceError("worker_not_found", 404, "Worker not found")
    if worker.instance_id != instance:
        raise refusal("instance_mismatch")
    return worker


def heartbeat(db: Session, worker: VizAgentWorker, body: Any, now: datetime) -> None:
    worker.last_heartbeat_at = now
    worker.reported_state = body.state
    worker.current_run_id = body.run_id
    worker.models = [
        {**model.model_dump(), "checked_at": to_api_timestamp(model.checked_at)}
        for model in body.models
    ]
    worker.settings_version = body.settings_version
    if body.run_id and body.state in ("working", "waiting"):
        # Retain the last matching receipt even after another process registers.
        db.execute(
            update(VizAgentRun).where(
                VizAgentRun.id == body.run_id, VizAgentRun.worker_id == worker.id,
                VizAgentRun.claim_instance_id == worker.instance_id, VizAgentRun.status.in_(ACTIVE),
            ).values(last_report_at=now)
        )


def card(db: Session, project_id: str, access: Access, now: datetime) -> dict:
    worker = find(db, project_id)
    keys = db.scalars(
        select(ApiKey).where(
            ApiKey.project_id == project_id, ApiKey.kind == "user", ApiKey.revoked_at.is_(None)
        ).order_by(ApiKey.name, ApiKey.id)
    )
    available = [{"id": k.id, "name": k.name, "hint": k.prefix} for k in keys]
    selected = next((k for k in available if worker and k["id"] == worker.worker_key_id), None)
    info = worker.info if worker else {}
    last = worker.last_heartbeat_at if worker else None
    state, doing = "none", "Not registered"
    if worker and worker.registered_at:
        if last and now - last <= timedelta(seconds=PlatformSettings().viz_agent_worker_fresh_seconds):
            state = "connected"
            doing = {"working": "Working", "waiting": "Waiting"}.get(worker.reported_state, "Ready")
        else:
            state, doing = "offline", "The worker is not connected"
    return {
        "state": state, "doing": doing, "last_contact_at": to_api_timestamp(last),
        "name": worker.name if worker and worker.registered_at else None,
        "worker_version": info.get("worker_version"),
        "chart_package_version": info.get("chart_package_version"),
        "theme_package_version": info.get("theme_package_version"),
        "recorded_questions": info.get("recorded_questions", 0),
        "settings_version": worker.settings_version if worker else None,
        "models": worker.models if worker else [], "key": selected,
        "key_mismatch": bool(selected and worker.registered_at
                             and info.get("registered_key_id") != selected["id"]),
        "api_keys": available if access.can_manage else [],
        "can_change_key": access.can_manage and not active_run(db, project_id),
    }


def control(
    db: Session, worker: VizAgentWorker, principal: Principal, config: PlatformSettings
) -> tuple[dict, str]:
    """Keep the gateway and settings pinned together until the active run ends."""
    run = active_run(db, worker.project_id)
    pinned = _pinned(db, worker.project_id, run)
    run_body = None
    if run:
        versions = {}
        if config.performance_enabled and run.target_id:
            versions = performance_control.token_versions(db, run.target_id)
        run_body = {
            "id": run.id, "number": run.number, "status": run.status,
            "stop_requested": bool(run.stop_requested_at),
            "token_version": versions.get(run.token_needed or "refresh_token"),
        }
    gateway = None
    if pinned and chosen(db, worker, principal):
        row = settings.connection(db, worker.project_id, pinned["values"])
        if row and row.llm_api_key_encrypted:
            try:
                key = secret_storage.decrypt_llm_api_key(row.llm_api_key_encrypted)
            except (InvalidToken, RuntimeError, ValueError, TypeError):
                raise refusal("secret_cannot_be_decrypted") from None
            gateway = {"base_url": row.llm_base_url, "api_key": key}
    body = {"settings": pinned, "gateway": gateway, "run": run_body}
    # Include the encrypted credential in the validator, never the cleartext key.
    signal = json.dumps(
        [pinned, run_body, [row.llm_base_url, row.llm_api_key_encrypted] if gateway else None],
        sort_keys=True, separators=(",", ":"),
    )
    digest = hashlib.sha256(signal.encode()).hexdigest()
    return body, f'W/"{digest}"'
