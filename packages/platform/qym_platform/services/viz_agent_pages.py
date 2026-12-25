"""Store one chart-code template per project and rebuild sandboxed live charts."""

from __future__ import annotations

import hashlib
import re
import zlib
from datetime import datetime
from typing import Any

from sqlalchemy import select
from sqlalchemy.orm import Session

from qym_platform.auth import Principal
from qym_platform.db.models import (
    VizAgentChart, VizAgentPage, VizAgentPageTemplate, VizAgentRun,
)
from qym_platform.services import viz_agent_runs as runs, viz_agent_workers as workers
from qym_platform.services.performance_runs import PerformanceError

POLICY = (
    "default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; "
    "img-src data: blob:; font-src data:; worker-src blob:; child-src blob:; "
    "connect-src data: blob:; base-uri 'none'; form-action 'none'"
)
_META = f'<meta http-equiv="Content-Security-Policy" content="{POLICY}">'
_PART = re.compile(r"\{\{qym-part:([a-z0-9-]{1,40})\}\}")
# Only look for head in the document prefix. A string inside a script or a
# comment must never cause policy enforcement to start after that script.
_ATTRIBUTES = r"""(?:[^<>"']|"[^"<>]*"|'[^'<>]*')*"""
_HTML = re.compile(r"<html(?=[ \t\n\r\f>])" + _ATTRIBUTES + ">", re.I | re.ASCII)
_HEAD = re.compile(r"<head(?=[ \t\n\r\f>])" + _ATTRIBUTES + ">", re.I | re.ASCII)
_PROLOG = re.compile(r"[ \t\n\r\f]+|<!doctype\s+html[^<>]*>|<!--[^>]*-->", re.I | re.ASCII)


def _with_policy(html: str) -> str:
    pos = int(html.startswith("\ufeff"))
    while match := _PROLOG.match(html, pos) or _HTML.match(html, pos):
        pos = match.end()
    head = _HEAD.match(html, pos)
    if head:
        return html[:head.end()] + _META + html[head.end():]
    return html[:pos] + "<head>" + _META + "</head>" + html[pos:]


def _part_ids(template: str) -> set[str]:
    ids: set[str] = set()
    for token in re.finditer(r"\{\{qym-part", template):
        match = _PART.match(template, token.start())
        if not match or match[1] in ids or len(ids) >= 8:
            raise PerformanceError("invalid_template", 422, "Check the chart page tokens.")
        ids.add(match[1])
    if not ids:
        raise PerformanceError("invalid_template", 422, "The chart page needs a part.")
    return ids


def save_template(
    db: Session, project_id: str, digest: str, data: bytes, now: datetime, *, bearer: str,
) -> None:
    if hashlib.sha256(data).hexdigest() != digest:
        raise PerformanceError("invalid_template", 422, "The template hash does not match.")
    # The chosen worker is locked for the duration of the upload.
    if db.get(VizAgentPageTemplate, (project_id, digest)):
        return
    try:
        template = data.decode("utf-8")
    except UnicodeDecodeError:
        raise PerformanceError("invalid_template", 422, "Send the template as UTF-8.") from None
    _part_ids(template)
    workers.check_public_data(db, project_id, template, bearer=bearer)
    db.add(VizAgentPageTemplate(
        project_id=project_id, sha256=digest, body=zlib.compress(data),
        byte_size=len(data), created_at=now,
    ))


def save_page(
    db: Session, run: VizAgentRun, key: str, ask: int, tool: str, body: Any, size: int, now: datetime,
) -> None:
    chart = runs.delivered_chart(db, run, key, ask, tool)
    template = db.get(VizAgentPageTemplate, (run.project_id, body.template))
    if not template:
        raise PerformanceError("template_missing", 409, "Upload the chart page template first.")
    if _part_ids(zlib.decompress(template.body).decode("utf-8")) != body.parts.keys():
        raise PerformanceError("invalid_parts", 422, "Send exactly the parts in the template.")
    page = db.get(VizAgentPage, chart.id)
    if not page:
        page = VizAgentPage(chart_id=chart.id)
        db.add(page)
    page.template_sha256, page.parts = body.template, body.parts
    page.width, page.height = body.width, body.height
    page.byte_size = size
    page.received_at = run.last_report_at = now


def read_page(db: Session, project_id: str, chart_id: str, principal: Principal) -> str:
    row = db.execute(
        select(VizAgentPage.parts, VizAgentPageTemplate.body)
        .select_from(VizAgentPage).join(VizAgentChart).join(VizAgentRun)
        .join(VizAgentPageTemplate, (
            (VizAgentPageTemplate.project_id == VizAgentRun.project_id)
            & (VizAgentPageTemplate.sha256 == VizAgentPage.template_sha256)
        ))
        .where(runs.visible_runs(db, project_id, principal), VizAgentPage.chart_id == chart_id,
               VizAgentChart.delivered.is_(True))
    ).one_or_none()
    if not row:
        raise PerformanceError("page_not_found", 404, "Chart page not found")
    template = zlib.decompress(row.body).decode("utf-8")
    # A part can itself contain a token or backslashes. Substitute only once.
    return _with_policy(_PART.sub(lambda match: row.parts[match[1]], template))
