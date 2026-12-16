from __future__ import annotations

import time

import threading

import hashlib

import hmac

from dataclasses import dataclass
from typing import Optional

from fastapi import Depends, Header, HTTPException, Request
from sqlalchemy import and_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from qym_platform.db.models import ApiKey, Project, ProjectMembership, User, UserIdentity, UserRole
from qym_platform.auth_oidc import get_session_user_and_provider, session_auth_enabled
from qym_platform.deps import get_db
from qym_platform.security import api_key_prefix, verify_api_key
from qym_platform.log import get_logger
from qym_platform.settings import (
    PROXY_SECRET_HEADER,
    PlatformSettings,
    is_dev_environment,
)

logger = get_logger(__name__)


@dataclass(frozen=True)
class Principal:
    user: User
    auth_type: str  # api_key|proxy_headers|oidc|local_password|none
    scopes: tuple[str, ...] = ()
    provider: Optional[str] = None
    project_id: Optional[str] = None
    key_kind: Optional[str] = None  # api_key only: 'user' | 'experiment'
    api_key_id: Optional[str] = None


def _default_display_name(email: str) -> str:
    local = (email or "").split("@", 1)[0].strip()
    if not local:
        return email
    parts = [part for part in local.replace(".", " ").replace("_", " ").replace("-", " ").split() if part]
    if not parts:
        return email
    return " ".join(part.capitalize() for part in parts)


def _provision_proxy_header_user(db: Session, email: str) -> User:
    user = User(
        email=email,
        display_name=_default_display_name(email),
        role=UserRole.MEMBER,
    )
    db.add(user)
    db.flush()
    db.add(
        UserIdentity(
            user_id=user.id,
            provider="proxy_headers",
            subject=email,
            email=email,
            raw_claims={"email": email},
        )
    )
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        existing = db.query(User).filter(User.email == email).first()
        if existing and existing.is_active:
            logger.debug("proxy-header user provisioned concurrently; reusing user %s", existing.id)
            return existing
        logger.exception("could not provision proxy-header user")
        raise
    db.refresh(user)
    logger.info("provisioned proxy-header user %s", user.id)
    return user


def _session_auth_type(provider: Optional[str]) -> str:
    if provider == "local_password":
        return "local_password"
    return "oidc"


def _bearer_token(authorization: Optional[str]) -> Optional[str]:
    if not authorization:
        return None
    parts = authorization.split(" ", 1)
    if len(parts) != 2:
        return None
    scheme, token = parts
    if scheme.lower() != "bearer":
        return None
    return token.strip() or None


# PBKDF2 verification costs ~100 ms of CPU; SDK clients send several batches per
# second, so remember a successful verification for a short while. The cache key
# is a digest of the token, never the token; revocation is still checked on every
# request through the ``revoked_at IS NULL`` lookup above.
_API_KEY_CACHE_TTL_SECONDS = 300.0
_API_KEY_CACHE_MAX = 1024
_api_key_cache: "dict[str, tuple[str, float]]" = {}
_api_key_cache_lock = threading.Lock()


def _verify_api_key_cached(token: str, key_id: str, key_hash: bytes) -> bool:
    digest = hashlib.sha256(token.encode("utf-8")).hexdigest()
    now = time.monotonic()
    with _api_key_cache_lock:
        hit = _api_key_cache.get(digest)
        if hit and hit[0] == key_id and hit[1] > now:
            return True
    if not verify_api_key(token, key_hash):
        return False
    with _api_key_cache_lock:
        if len(_api_key_cache) >= _API_KEY_CACHE_MAX:
            _api_key_cache.clear()
        _api_key_cache[digest] = (key_id, now + _API_KEY_CACHE_TTL_SECONDS)
    return True


def clear_api_key_cache() -> None:
    with _api_key_cache_lock:
        _api_key_cache.clear()


def _require_api_key_project_access(db: Session, row: ApiKey, user: User) -> None:
    """A key acts for its owner inside its project, so it works only while the
    owner can still use that project: the project is active and the owner is a
    member (or an admin). Checked on every request, so removing a member or
    archiving a project cuts key access immediately."""
    if not row.project_id:
        return
    found = (
        db.query(Project.is_active, ProjectMembership.id)
        .outerjoin(
            ProjectMembership,
            and_(
                ProjectMembership.project_id == Project.id,
                ProjectMembership.user_id == user.id,
            ),
        )
        .filter(Project.id == row.project_id)
        .first()
    )
    # X-Qym-Key-State tells SDKs the key itself is refused, so a run stops
    # uploading instead of resending every event on its own.
    if found is None:
        raise HTTPException(
            status_code=403,
            detail="API key project not found",
            headers={"X-Qym-Key-State": "project_missing"},
        )
    project_active, membership_id = found
    if not project_active:
        raise HTTPException(
            status_code=409,
            detail="Project is archived; its API keys stop working until an admin unarchives it",
            headers={"X-Qym-Key-State": "project_archived"},
        )
    if membership_id is None and user.role != UserRole.ADMIN:
        raise HTTPException(
            status_code=403,
            detail="API key owner is no longer a member of this project",
            headers={"X-Qym-Key-State": "owner_removed"},
        )


# Keys of these kinds work only on their own routes: an RCA runner key reads the
# runs its project's runner analyzes and writes its findings, nothing else.
RUNNER_KEY_KINDS = ("rca_runner",)


def resolve_api_key_principal(
    db: Session, token: str, *, runner_kind: Optional[str] = None
) -> Principal:
    """Authenticate a bearer API key and return the principal it acts as.

    A runner key (``RUNNER_KEY_KINDS``) is refused unless ``runner_kind`` names
    its kind, and a ``runner_kind`` route refuses every other key.
    """
    prefix = api_key_prefix(token)
    row = (
        db.query(ApiKey)
        .filter(ApiKey.prefix == prefix)
        .filter(ApiKey.revoked_at.is_(None))
        .first()
    )
    if not row:
        logger.info("API key rejected: unknown or revoked key (prefix=%s)", prefix)
        raise HTTPException(
            status_code=401,
            detail="Invalid API key",
            headers={"X-Qym-Key-State": "invalid"},
        )
    if not _verify_api_key_cached(token, row.id, row.key_hash):
        logger.info("API key rejected: hash mismatch (key=%s)", row.id)
        raise HTTPException(
            status_code=401,
            detail="Invalid API key",
            headers={"X-Qym-Key-State": "invalid"},
        )

    user = db.query(User).filter(User.id == row.user_id).first()
    if not user or not user.is_active:
        logger.info("API key rejected: owner disabled (key=%s)", row.id)
        raise HTTPException(
            status_code=403,
            detail="User disabled",
            headers={"X-Qym-Key-State": "owner_disabled"},
        )
    _require_api_key_project_access(db, row, user)
    if (row.kind in RUNNER_KEY_KINDS or runner_kind is not None) and row.kind != runner_kind:
        logger.info("API key rejected: kind %s on the wrong routes (key=%s)", row.kind, row.id)
        raise HTTPException(
            status_code=403,
            detail=(
                "This key works only for its runner"
                if row.kind in RUNNER_KEY_KINDS
                else "This route needs the project's runner key"
            ),
            headers={"X-Qym-Key-State": "scope_denied"},
        )
    scopes = tuple(str(scope).strip() for scope in (row.scopes or []) if str(scope).strip())
    return Principal(
        user=user,
        auth_type="api_key",
        scopes=scopes,
        project_id=row.project_id,
        key_kind=row.kind,
        api_key_id=row.id,
    )


def require_api_key_principal(
    db: Session = Depends(get_db),
    authorization: Optional[str] = Header(default=None),
) -> Principal:
    token = _bearer_token(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Missing Bearer API key")
    principal = resolve_api_key_principal(db, token)
    db.info[PRINCIPAL_INFO_KEY] = principal
    return principal


def require_rca_runner_principal(
    db: Session = Depends(get_db),
    authorization: Optional[str] = Header(default=None),
) -> Principal:
    """A project's RCA runner key (kind ``rca_runner``), and no other key."""
    token = _bearer_token(authorization)
    if not token:
        raise HTTPException(status_code=401, detail="Missing Bearer API key")
    principal = resolve_api_key_principal(db, token, runner_kind="rca_runner")
    db.info[PRINCIPAL_INFO_KEY] = principal
    return principal


def require_api_key_scope(principal: Principal, required_scope: str) -> None:
    # Only the keys the platform mints for Evaluation Service experiments are scoped
    # (``eval_submitter_keys.SUBMITTER_KEY_SCOPES``): a leaked one can upload runs and
    # read dataset items, nothing else. Keys users create stay unscoped on purpose:
    # they were issued before scopes were enforced, carry whatever the client sent,
    # and SDK and CI jobs rely on them acting with their owner's project access.
    # Authentication, the owner's membership and an active project still gate every
    # key (see resolve_api_key_principal).
    if principal.key_kind != "experiment":
        return
    if required_scope in principal.scopes:
        return
    raise HTTPException(
        status_code=403,
        detail=(
            "This Evaluation Service key may only upload runs and read dataset items "
            f"(scope '{required_scope}' required)"
        ),
        headers={"X-Qym-Key-State": "scope_denied"},
    )


def secret_matches(sent: Optional[str], expected: str) -> bool:
    """Constant-time check of a shared secret or token; an unset ``expected`` never matches."""
    if not expected:
        return False
    return hmac.compare_digest((sent or "").encode("utf-8"), expected.encode("utf-8"))


def proxy_headers_trusted(request: Request, settings: PlatformSettings) -> bool:
    """True when this request's identity headers come from the authentication proxy.

    With ``QYM_PROXY_SHARED_SECRET`` set, the request must carry the same value in
    ``X-Qym-Proxy-Secret``. Without it, only dev, test and local trust the headers
    (elsewhere the platform does not start: ``auth_config_error``).
    """
    if not settings.proxy_shared_secret:
        return is_dev_environment(settings)
    return secret_matches(
        request.headers.get(PROXY_SECRET_HEADER), settings.proxy_shared_secret
    )


# The request's principal, kept on its database session: write helpers that
# take only the session (permissions.require_project_writable) read the
# caller's project role from it (C033).
PRINCIPAL_INFO_KEY = "qym_principal"


def require_ui_principal(
    request: Request,
    db: Session = Depends(get_db),
    x_user_email: Optional[str] = Header(default=None, alias="X-User-Email"),
    x_email: Optional[str] = Header(default=None, alias="X-Email"),
    x_admin_bootstrap: Optional[str] = Header(default=None, alias="X-Admin-Bootstrap"),
) -> Principal:
    """UI auth; the principal is also kept on ``db.info`` for the write checks."""
    principal = _ui_principal(request, db, x_user_email, x_email, x_admin_bootstrap)
    db.info[PRINCIPAL_INFO_KEY] = principal
    return principal


def _ui_principal(
    request: Request,
    db: Session,
    x_user_email: Optional[str],
    x_email: Optional[str],
    x_admin_bootstrap: Optional[str],
) -> Principal:
    """UI auth for internal deployments.

    - Prefer a session (OIDC or password sign-in) when session auth is on.
    - In ``proxy_headers`` mode only: reverse-proxy headers (X-User-Email / X-Email),
      read only when the request proves it came through the proxy
      (``proxy_headers_trusted``).
    - Support first-admin bootstrap via X-Admin-Bootstrap == QYM_ADMIN_BOOTSTRAP_TOKEN
    """
    settings = PlatformSettings()
    auth_mode = settings.auth_mode

    # Local dev mode: no auth headers required. Create or reuse a stable dev user.
    if auth_mode == "none":
        email = "dev@local"
        user = db.query(User).filter(User.email == email).first()
        if not user:
            user = User(email=email, display_name="Dev User", role=UserRole.ADMIN)
            db.add(user)
            try:
                db.commit()
            except IntegrityError:
                # Concurrent first requests all try to create the dev user; the loser reuses the winner's row.
                db.rollback()
                user = db.query(User).filter(User.email == email).one()
            else:
                db.refresh(user)
        return Principal(user=user, auth_type="none")

    if session_auth_enabled(settings):
        resolved = get_session_user_and_provider(db, request)
        if resolved:
            user, provider = resolved
            return Principal(user=user, auth_type=_session_auth_type(provider), provider=provider)
        if auth_mode == "oidc":
            raise HTTPException(status_code=401, detail="Not authenticated")

    email = ""
    if auth_mode == "proxy_headers":
        if proxy_headers_trusted(request, settings):
            email = (x_user_email or x_email or "").strip().lower()
        elif x_user_email or x_email:
            logger.info(
                "identity headers ignored: %s is missing or wrong", PROXY_SECRET_HEADER
            )

    if email:
        user = db.query(User).filter(User.email == email).first()
        if user and user.is_active:
            return Principal(user=user, auth_type="proxy_headers", provider="proxy_headers")
        if auth_mode == "proxy_headers" and settings.auto_provision_users:
            user = _provision_proxy_header_user(db, email)
            return Principal(user=user, auth_type="proxy_headers", provider="proxy_headers")

    # Bootstrap if allowed and no users exist
    has_any = db.query(User.id).limit(1).first() is not None
    if not has_any and secret_matches(
        x_admin_bootstrap, settings.admin_bootstrap_token
    ):
        if not email:
            raise HTTPException(status_code=400, detail="Bootstrap requires X-User-Email")
        user = User(email=email, display_name=email, role=UserRole.ADMIN)
        db.add(user)
        db.commit()
        db.refresh(user)
        return Principal(user=user, auth_type="proxy_headers", provider="proxy_headers")

    raise HTTPException(status_code=401, detail="Missing user identity headers")
