"""Job-local configuration. Never mutate process environment for a project."""

import os
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from urllib.parse import urlsplit, urlunsplit

import requests
from qym_platform.investigations.configuration import Config, connections
from qym_platform.llm_endpoint_security import _resolve_public_address
from qym_platform.secrets import decrypt_llm_api_key
from qym_platform.settings import PlatformSettings


@dataclass
class Scope:
    config: Config
    models: dict
    tokens: dict = field(repr=False)
    version: int = 0
    private: bool = False


active = ContextVar("rca_scope", default=None)
role = ContextVar("rca_role", default="investigator")
# The claimed investigation row. Built-in Qym tools act only inside one.
task = ContextVar("rca_task", default=None)


@contextmanager
def bound(scope, agent="investigator"):
    saved = active.set(scope)
    old = role.set(agent)
    try:
        yield
    finally:
        role.reset(old)
        active.reset(saved)


def resolve(db, row):
    cfg = Config.model_validate(row.config)
    models = {}
    keys = {k: decrypt_llm_api_key(v) for k, v in row.credentials.items()}
    for name, conn in connections(db, row.project_id, cfg).items():
        models[name] = (conn.llm_model, conn.llm_base_url.rstrip("/"))
        keys[name] = (
            decrypt_llm_api_key(conn.llm_api_key_encrypted)
            if conn.llm_api_key_encrypted
            else ""
        )
    return Scope(
        cfg, models, keys, row.version, PlatformSettings().allow_private_llm_base_urls
    )


def setting(key, default=""):
    ctx = active.get()
    if not ctx:
        return os.getenv(key, default)
    c = ctx.config
    name = role.get()
    model, base = ctx.models.get(name, ("", ""))
    values = {
        "RCA_MODEL": model,
        "RCA_BASE_URL": base,
        "RCA_MODEL_KEY": ctx.tokens.get(name, ""),
        "RCA_REASONING": getattr(c, name).reasoning,
        "RCA_TIMEOUT": c.timeout,
        "RCA_CONTEXT": c.context,
        "RCA_OUTPUT": c.output,
        "RCA_TURNS": c.turns,
        "RCA_REVIEW_GROUP": c.review_group,
        "RCA_ENABLE_CODE": int(c.code),
        "RCA_REQUIRE_PRODUCT": int(c.require_product),
        "RCA_REQUIRE_PROBE": int(c.require_probe),
        "RCA_RETRIEVAL_STAGE": c.retrieval_stage,
        "RCA_GENERATION_STAGE": c.generation_stage,
        "RCA_RULES_FIELD": c.rules_field,
        "LANGFUSE_HOST": c.langfuse.url if c.langfuse.enabled else "",
        "LANGFUSE_LINK_HOST": c.langfuse.link if c.langfuse.enabled else "",
        "LANGFUSE_PROJECT_ID": c.langfuse.project,
        "LANGFUSE_PUBLIC_KEY": ctx.tokens.get("lf_public", ""),
        "LANGFUSE_SECRET_KEY": ctx.tokens.get("lf_secret", ""),
        "DATAIKU_HOST": c.dataiku.url if c.dataiku.enabled else "",
        "DATAIKU_DATABASE": c.dataiku.database,
        "DATAIKU_API_KEY": ctx.tokens.get("dss", ""),
        "RCA_VIEWS": c.dataiku.views if c.dataiku.enabled else "",
    }
    return str(values.get(key, default))


class PinnedHTTPS(requests.adapters.HTTPAdapter):
    """Connect only to the address checked here. Keep the original TLS SNI and Host."""

    def __init__(self, url, private):
        target = urlsplit(url)
        self.host = target.hostname
        self.netloc = target.netloc
        self.address = _resolve_public_address(
            self.host, target.port or 443, allow_private=private
        )
        super().__init__(max_retries=0)

    def init_poolmanager(self, connections, maxsize, block=False, **kw):
        super().init_poolmanager(
            connections,
            maxsize,
            block,
            assert_hostname=self.host,
            server_hostname=self.host,
            **kw
        )

    def send(self, request, **kw):
        target = urlsplit(request.url)
        if (
            target.scheme != "https"
            or target.netloc.casefold() != self.netloc.casefold()
        ):
            raise ValueError("Unexpected endpoint")
        host = ("[" + self.address + "]") if ":" in self.address else self.address
        request.headers["Host"] = target.netloc
        request.url = urlunsplit(
            target._replace(
                netloc=host + (":" + str(target.port) if target.port else "")
            )
        )
        return super().send(request, **kw)


def secure(session, url):
    session.trust_env = False
    session.verify = os.getenv("RCA_CA_FILE") or True
    ctx = active.get()
    if ctx:
        if urlsplit(url).scheme != "https":
            raise ValueError("HTTPS required")
        session.mount("https://", PinnedHTTPS(url, ctx.private))
    return session
