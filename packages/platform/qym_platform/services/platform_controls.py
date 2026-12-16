"""Platform-wide switches an admin flips at run time, stored in ``platform_controls``.

The drain switch pauses new work before a deploy: while it is on, RCA runners
take no new task, the experiments dispatcher submits no new job to the
Evaluation Service (jobs already submitted are still followed to their end)
and the workers service starts no new background job. Work already running
finishes. An admin turns it on, waits for Admin -> Work to empty, deploys, and
turns it off.
"""

from __future__ import annotations

from datetime import datetime
from typing import Any, Optional

from sqlalchemy.orm import Session

from qym_platform.db.models import PlatformControl
from qym_platform.log import get_logger
from qym_platform.datetime_utils import to_api_timestamp

logger = get_logger(__name__)

DRAIN_KEY = "drain"


def drain_state(db: Session) -> dict[str, Any]:
    """``{"on": bool, "since": iso or None, "by": user id or None}``."""
    row = db.get(PlatformControl, DRAIN_KEY)
    on = bool(row is not None and isinstance(row.value, dict) and row.value.get("on"))
    return {
        "on": on,
        "since": to_api_timestamp(row.updated_at) if row is not None and on else None,
        "by": row.updated_by_user_id if row is not None and on else None,
    }


def is_draining(db: Session) -> bool:
    return drain_state(db)["on"]


def is_draining_safe(session_factory: Any) -> bool:
    """For the background loops: a failed read counts as not draining, so a database hiccup never stops work."""
    try:
        with session_factory() as db:
            return is_draining(db)
    except Exception:  # noqa: BLE001
        logger.warning("could not read the drain switch; carrying on")
        return False


def set_drain(db: Session, on: bool, *, user_id: Optional[str], now: datetime) -> None:
    row = db.get(PlatformControl, DRAIN_KEY)
    if row is None:
        row = PlatformControl(key=DRAIN_KEY, value={"on": on}, updated_at=now, updated_by_user_id=user_id)
        db.add(row)
    else:
        row.value = {"on": on}
        row.updated_at = now
        row.updated_by_user_id = user_id
