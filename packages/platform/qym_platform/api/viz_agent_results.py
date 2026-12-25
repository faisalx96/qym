"""Project-scoped chart results, question reviews and run comparisons."""

from __future__ import annotations

from typing import Literal, Optional

from fastapi import APIRouter, Depends, Query
from fastapi.responses import StreamingResponse
from pydantic import Field, StrictBool
from sqlalchemy.orm import Session

from qym_platform.api.performance_ingest import answers_refusals
from qym_platform.api.viz_agent import BASE, Context, _member, _reader
from qym_platform.deps import get_db
from qym_platform.services import viz_agent_report
from qym_platform.services import viz_agent_results as results
from qym_platform.services import viz_agent_runs as runs
from qym_platform.services import viz_agent_workers as workers
from qym_platform.services.viz_agent_settings import Values

viz_agent_results_router = APIRouter(prefix=BASE, tags=["viz-agent"])


class ReviewBody(Values):
    revision: str = Field(min_length=1, max_length=128)
    agree: StrictBool
    reason: str = Field(default="", max_length=2000)


def _filters(
    types: Optional[list[str]] = Query(None, alias="type"),
    steady: Optional[Literal["not", "same", "changed", "different"]] = None,
    result: Optional[str] = None,
    fault: Optional[str] = None,
    reviewed: Optional[Literal["yes", "no"]] = None,
    q: str = Query("", max_length=2000),
    sort: Literal["worst", "seq"] = "worst",
    page: int = Query(1, ge=1, le=2147483647),
    page_size: int = Query(50, ge=1, le=200),
) -> results.Filters:
    return results.Filters(
        types=tuple(types or ()),
        steady=steady, result=result, fault=fault, reviewed=reviewed, q=q,
        sort=sort, page=page, page_size=page_size,
    )


@viz_agent_results_router.get("/runs/{run_id}")
@answers_refusals
def run_detail(
    run_id: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
) -> dict:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope)
    return results.run_detail(db, run, context.access, context.principal.user.id, scope)


@viz_agent_results_router.get("/runs/{run_id}/questions")
@answers_refusals
def questions(
    run_id: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
    filters: results.Filters = Depends(_filters),
) -> dict:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope)
    return results.question_page(db, run, context.principal.user.id, filters)


@viz_agent_results_router.get("/runs/{run_id}/questions/{key}")
@answers_refusals
def question(
    run_id: str, key: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
    filters: results.Filters = Depends(_filters),
) -> dict:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope)
    return results.question_detail(
        db, run, runs.run_summary(db, run, context.access), context.project.slug,
        context.principal.user.id, key, filters,
    )


@viz_agent_results_router.put("/runs/{run_id}/questions/{key}/review")
@answers_refusals
def save_review(
    run_id: str, key: str, body: ReviewBody,
    context: Context = Depends(_member), db: Session = Depends(get_db),
) -> dict:
    if db.get_bind().dialect.name == "sqlite":
        workers.lock_project(db, context.project.id)
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope, lock=True)
    payload = results.review(
        db, run, key, context.principal.user.id, body.agree, body.reason, revision=body.revision
    )
    db.commit()
    return payload


@viz_agent_results_router.delete("/runs/{run_id}/questions/{key}/review")
@answers_refusals
def delete_review(
    run_id: str, key: str, context: Context = Depends(_member), db: Session = Depends(get_db),
) -> dict:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope, lock=True)
    payload = results.review(db, run, key, context.principal.user.id, None)
    db.commit()
    return payload


@viz_agent_results_router.get("/runs/{run_id}/export.csv")
@answers_refusals
def export_csv(
    run_id: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
) -> StreamingResponse:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope)
    return StreamingResponse(
        results.export_csv(db, run), media_type="text/csv; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="viz-agent-run-{run.number}.csv"',
            "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
        },
    )


@viz_agent_results_router.get("/runs/{run_id}/report")
@answers_refusals
def report(
    run_id: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
) -> StreamingResponse:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    run = runs.get_run(db, context.project.id, run_id, scope=scope)
    return StreamingResponse(
        viz_agent_report.export_report(db, run), media_type="text/html; charset=utf-8",
        headers={
            "Content-Disposition": f'attachment; filename="viz-agent-run-{run.number}-report.html"',
            "X-Content-Type-Options": "nosniff", "Cache-Control": "private, no-store",
            "Content-Security-Policy": "sandbox allow-scripts allow-modals",
        },
    )


@viz_agent_results_router.get("/compare/options")
def compare_options(context: Context = Depends(_reader), db: Session = Depends(get_db)) -> list[dict]:
    return results.compare_options(db, runs.visible_runs(db, context.project.id, context.principal))


def _comparison(
    db: Session, context: Context, a: str, b: str, filters: results.Filters,
    key: Optional[str] = None,
) -> dict:
    scope = runs.visible_runs(db, context.project.id, context.principal)
    selected = []
    tools = []
    for name, value in (("a", a), ("b", b)):
        run_id, _, tool = value.partition(":")
        if not run_id or not tool or ":" in tool:
            raise results.InvalidFilter(name)
        selected.append(runs.get_run(db, context.project.id, run_id, scope=scope))
        tools.append(tool)
    summaries = {}
    outcomes = results.run_results(db, selected)
    sides = []
    for run, tool in zip(selected, tools):
        if run.id not in summaries:
            summaries[run.id] = runs.run_summary(db, run, context.access, outcome=outcomes[run.id])
        sides.append(results.compare_side(run, tool, summaries[run.id]))
    return results.compare(
        db, (selected[0], selected[1]), sides[0], sides[1], filters, context.project.slug, key,
    )


@viz_agent_results_router.get("/compare")
@answers_refusals
def compare(
    a: str, b: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
    filters: results.Filters = Depends(_filters),
) -> dict:
    return _comparison(db, context, a, b, filters)


@viz_agent_results_router.get("/compare/questions/{key}")
@answers_refusals
def compare_question(
    key: str, a: str, b: str, context: Context = Depends(_reader), db: Session = Depends(get_db),
    filters: results.Filters = Depends(_filters),
) -> dict:
    return _comparison(db, context, a, b, filters, key)
