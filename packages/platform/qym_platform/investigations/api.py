"""Authenticated project investigations for individual items and batches."""

import json
import os
import time
import uuid
from collections import defaultdict

from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from qym_platform.api import runs
from qym_platform.api.analysis import _can_operate_analyzer
from qym_platform.auth import PRINCIPAL_INFO_KEY, Principal, require_ui_principal
from qym_platform.db.models import (
    Project,
    ReviewCorrection,
    Run,
    RunItem,
    RunItemAttempt,
    RunItemPassScore,
    RunItemScore,
    RunMetricSpec,
    RunWorkflowStatus,
    User,
)
from qym_platform.deps import get_db
from qym_platform.permissions import (
    VIEWER_DETAIL,
    is_project_manager,
    is_project_viewer,
)
from qym_platform.services.repeat_passes import has_repeat_pass_context, pass_revision
from sqlalchemy import func, select, update
from sqlalchemy.orm import Session

from .store import ACTIVE, AgentSettings, jobs, limit, project, results

router = APIRouter(prefix="/api/investigations")


class Start(BaseModel):
    run_id: str
    item_id: str = ""
    metric: str
    focus: str = Field(default="", max_length=600)
    minimum: int = Field(default=1, ge=1, le=10000)
    parallel: int = Field(default=1, ge=1, le=10)


class Retry(BaseModel):
    """A manager's re-run of a finished investigation."""

    instructions: str = Field(default="", max_length=2000)
    # A batch re-runs only the items that failed, when there are any.
    failed_only: bool = True


def owner(p):
    return str(p.user.id) if p.auth_type != "none" else "local"


def option(db, pid, key, fallback):
    # Polling endpoints should never load credentials or large prompts.
    value = db.scalar(
        select(AgentSettings.config[key].as_json()).where(
            AgentSettings.project_id == pid
        )
    )
    return fallback if value is None else value


def access(db, p, run_id, write=False):
    run = runs._detail_run(db, p, run_id)
    if (
        not option(
            db,
            run.project_id,
            "enabled",
            bool(project()) and run.project_id == project(),
        )
        or not runs.can_view_run_items(db, p, run)
        or not _can_operate_analyzer(db, p, run)
    ):
        raise HTTPException(403, "Investigations unavailable for this project or user")
    if is_project_viewer(db, p, run.project_id):
        raise HTTPException(403, VIEWER_DETAIL)
    if write:
        runs.require_project_writable(db, run.project_id)
        if run.status in (
            RunWorkflowStatus.RUNNING,
            RunWorkflowStatus.PENDING,
            RunWorkflowStatus.APPROVED,
            RunWorkflowStatus.SUBMITTED,
        ):
            raise HTTPException(409, "Run is in progress, locked or under review")
    return run


def metrics(db, run):
    found = {
        m.metric_name: (m.pass_threshold, m.direction)
        for m in db.query(RunMetricSpec).filter_by(run_id=run.id)
        if m.pass_threshold is not None and m.direction in ("maximize", "minimize")
    }
    # The original kit defines binary accuracy for legacy runs without a spec.
    if (
        "accuracy" in (run.metrics or [])
        and "accuracy" not in found
        and option(
            db,
            run.project_id,
            "legacy_binary",
            os.getenv("QYM_RCA_LEGACY_BINARY") == "1",
        )
    ):
        found["accuracy"] = (1.0, "maximize")
    return found


def snapshot(db, run, req, only=(), instructions=""):
    spec = metrics(db, run).get(req.metric)
    if spec is None:
        raise HTTPException(422, "Metric needs a pass threshold and direction")
    threshold, direction = spec
    repeat = has_repeat_pass_context(run)
    cls = RunItemPassScore if repeat else RunItemScore
    stmt = db.query(cls).filter_by(run_id=run.id, metric_name=req.metric)
    if req.item_id:
        stmt = stmt.filter(cls.item_id == req.item_id)
    verdicts = defaultdict(dict)
    for row in stmt.yield_per(300):
        n = getattr(row, "pass_number", 1)
        num = row.score_numeric
        if num is None or runs._is_metric_execution_error(row.meta or {}):
            state = "unjudged"
        else:
            passed = num >= threshold if direction == "maximize" else num <= threshold
            state = "passed" if passed else "failed"
        verdicts[row.item_id][n] = state
    selected = [
        k
        for k, v in verdicts.items()
        if list(v.values()).count("failed") >= (1 if req.item_id else req.minimum)
    ]
    if only:
        selected = [k for k in selected if k in set(only)]
    if not selected:
        raise HTTPException(422, "No judged failures match this scope")
    if len(selected) > option(
        db, run.project_id, "max_items", int(os.getenv("QYM_RCA_MAX_ITEMS", "100"))
    ):
        raise HTTPException(
            422, "Scope exceeds worker limit. Increase the minimum or select one item."
        )
    cases = []
    size = 0
    for item in (
        db.query(RunItem)
        .filter_by(run_id=run.id)
        .filter(RunItem.item_id.in_(selected))
        .order_by(RunItem.index)
    ):
        key = dict(run_id=run.id, item_id=item.item_id)
        scores = defaultdict(dict)
        for s in db.query(cls).filter_by(**key):
            meta = dict(s.meta or {})
            meta.pop("root_cause_analysis", None)
            scores[getattr(s, "pass_number", 1)][s.metric_name] = {
                "score": s.score_numeric,
                "explanation": s.explanation,
                "meta": meta,
            }
        attempts = defaultdict(list)
        for a in (
            db.query(RunItemAttempt)
            .filter_by(**key)
            .order_by(RunItemAttempt.attempt_number)
        ):
            attempts[a.pass_number].append(
                dict(
                    number=a.attempt_number,
                    final=a.is_last_attempt,
                    status=a.status,
                    error=a.error,
                    output=a.output,
                    trace_id=a.trace_id,
                    trace_url=a.trace_url,
                    latency_ms=a.latency_ms,
                )
            )
        passes = []
        for n in range(1, (run.samples or 1) + 1):
            rows = attempts[n]
            last = [a for a in rows if a["final"]]
            if len(last) > 1:
                raise HTTPException(409, "Ambiguous final attempt")
            chosen = (last or rows or [{}])[-1]
            native = chosen.get("trace_id") or (item.trace_id if not repeat else None)
            output = chosen.get("output")
            passes.append(
                dict(
                    n=n,
                    status=verdicts[item.item_id].get(n, "unjudged"),
                    metrics=scores[n],
                    attempts=rows,
                    output=item.output if output is None and not repeat else output,
                    native_id=native,
                )
            )
        data = dict(
            **key,
            input=item.input,
            expected=item.expected,
            metadata=item.item_metadata or {},
            trace_url=item.trace_url if not repeat else None,
            passes=passes,
            metric=req.metric,
            threshold=threshold,
            direction=direction,
            focus=req.focus,
            instructions=instructions,
            failed=[p["n"] for p in passes if p["status"] == "failed"],
        )
        size += len(json.dumps(data, default=str).encode())
        if size > 64_000_000:
            raise HTTPException(413, "Evidence exceeds 64 MB. Narrow the scope.")
        cases.append(data)
    if len(cases) != len(selected):
        raise HTTPException(409, "Run items changed")
    return cases


def view(row, db):
    result = dict(row)
    result["params"] = {
        k: val
        for k, val in row["params"].items()
        if k in Start.model_fields or k in ("instructions", "retry_of")
    }
    result.pop("lease", None)
    result.pop("owner", None)
    result.pop("project", None)
    if row["status"] == "Queued":
        lane = jobs.c.scope != "" if row["scope"] else jobs.c.scope == ""
        result["position"] = 1 + db.scalar(
            select(func.count())
            .select_from(jobs)
            .where(
                lane,
                jobs.c.project == row["project"],
                jobs.c.status == "Queued",
                jobs.c.created < row["created"],
            )
        )
    return result


public = select(*[c for c in jobs.c if c.name not in ("inputs", "report")])


def get(db, p, jid, write=False):
    row = (
        db.execute(public.where(jobs.c.id == jid, jobs.c.owner == owner(p)))
        .mappings()
        .first()
    )
    if not row:
        raise HTTPException(404, "Investigation not found")
    run = access(db, p, row["run_id"], write)
    if run.project_id != row["project"]:
        raise HTTPException(403)
    return row, run


@router.get("")
def current(
    run_id: str,
    item_id: str = "",
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    try:
        run = access(db, p, run_id)
    except HTTPException:
        return {"enabled": False}
    row = (
        db.execute(
            public.where(
                jobs.c.run_id == run_id,
                jobs.c.scope == item_id,
                jobs.c.owner == owner(p),
                jobs.c.project == run.project_id,
            )
            .order_by(jobs.c.created.desc())
            .limit(1)
        )
        .mappings()
        .first()
    )
    options = metrics(db, run)
    failed = {}
    if item_id:
        cls = RunItemPassScore if has_repeat_pass_context(run) else RunItemScore
        for score in db.query(cls).filter_by(run_id=run_id, item_id=item_id):
            if score.metric_name in options and is_failure(
                score, *options[score.metric_name]
            ):
                failed.setdefault(score.metric_name, []).append(
                    getattr(score, "pass_number", 1)
                )
        # Surface the newest relevant batch result in the very same item editor.
        batch = (
            db.execute(
                public.where(
                    jobs.c.run_id == run_id,
                    jobs.c.scope == "",
                    jobs.c.owner == owner(p),
                    jobs.c.project == run.project_id,
                    jobs.c.progress["items"][item_id].as_string().is_not(None),
                    jobs.c.created > (row["created"] if row else 0),
                )
                .order_by(jobs.c.created.desc())
                .limit(1)
            )
            .mappings()
            .first()
        )
        if batch and (not row or row["status"] not in ACTIVE):
            row = dict(
                batch,
                progress={
                    **batch["progress"],
                    "items": {item_id: batch["progress"]["items"][item_id]},
                },
            )
    return dict(
        enabled=True,
        failed={k: sorted(v) for k, v in failed.items()},
        metrics=list(failed if item_id else options),
        parallel=option(db, run.project_id, "parallel", limit()),
        samples=run.samples or 1,
        # Managers and admins may re-run an investigation with instructions.
        manage=is_project_manager(db, p, run.project_id),
        job=view(row, db) if row else None,
    )


@router.post("", status_code=202)
def start(
    req: Start,
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    return admit(db, p, access(db, p, req.run_id, True), req)


def admit(db, p, run, req, only=(), **extra):
    # Short project lock serializes admission and enforces a total queue cap.
    db.query(Project).filter_by(id=run.project_id).with_for_update().one()
    cfg = db.get(AgentSettings, run.project_id)
    if cfg and not cfg.config["enabled"]:
        raise HTTPException(403, "Investigations disabled")
    if req.parallel > (cfg.config["parallel"] if cfg else limit()):
        raise HTTPException(422, "Worker concurrency exceeded")
    active = public.where(jobs.c.project == run.project_id, jobs.c.status.in_(ACTIVE))
    prior = (
        db.execute(
            active.where(
                jobs.c.run_id == run.id,
                jobs.c.scope == req.item_id,
                jobs.c.owner == owner(p),
            )
        )
        .mappings()
        .first()
    )
    if prior:
        if not extra and all(
            prior["params"].get(k) == v for k, v in req.model_dump().items()
        ):
            return view(prior, db)
        raise HTTPException(409, "An investigation is already active here")
    if db.scalar(select(func.count()).select_from(active.subquery())) >= 50:
        raise HTTPException(429, "Investigation queue full")
    inputs = snapshot(db, run, req, only, extra.get("instructions", ""))
    jid = uuid.uuid4().hex
    now = time.time()
    db.execute(
        jobs.insert().values(
            id=jid,
            created=now,
            heartbeat=now,
            status="Queued",
            attempt=0,
            owner=owner(p),
            scope=req.item_id,
            project=run.project_id,
            run_id=run.id,
            params=dict(
                req.model_dump(),
                **extra,
                revision=pass_revision(run),
                settings_version=cfg.version if cfg else 0,
                requester=p.user.id,
                threshold=inputs[0]["threshold"],
                direction=inputs[0]["direction"],
                auth_type=p.auth_type,
            ),
            inputs=inputs,
            progress=dict(
                items={
                    c["item_id"]: dict(status="Queued", failed=c["failed"], events=[])
                    for c in inputs
                }
            ),
        )
    )
    db.commit()
    return view(get(db, p, jid)[0], db)


@router.post("/{jid}/retry", status_code=202)
def retry(
    jid: str,
    req: Retry,
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    """Run a finished investigation again, optionally with instructions.

    For project managers and admins, on any member's investigation. The new
    investigation belongs to the caller and reads with the caller's access.
    """
    from qym_platform.api.projects import _require_project_manager

    row = db.execute(public.where(jobs.c.id == jid)).mappings().first()
    if not row:
        raise HTTPException(404, "Investigation not found")
    _require_project_manager(db, p, row["project"])
    runs.require_project_writable(db, row["project"])
    run = access(db, p, row["run_id"], True)
    if run.project_id != row["project"]:
        raise HTTPException(403)
    if row["status"] in ACTIVE:
        raise HTTPException(409, "Cancel the investigation or wait until it ends")
    params = row["params"]
    if "metric" not in params:
        raise HTTPException(409, "This investigation cannot be run again")
    failed = [
        key
        for key, item in (row["progress"].get("items") or {}).items()
        if item.get("status") == "Failed"
    ]
    again = Start(
        run_id=run.id,
        item_id=row["scope"],
        **{
            k: params[k]
            for k in ("metric", "focus", "minimum", "parallel")
            if k in params
        },
    )
    return admit(
        db,
        p,
        run,
        again,
        failed if req.failed_only and not row["scope"] else (),
        instructions=req.instructions.strip(),
        retry_of=jid,
    )


@router.get("/feed")
def feed(
    run_id: str,
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    """A cheap completion signal survives closing a drawer while its job runs."""
    try:
        run = access(db, p, run_id)
    except HTTPException:
        return {"enabled": False}
    scoped = (
        (jobs.c.project == run.project_id)
        & (jobs.c.owner == owner(p))
        & (jobs.c.run_id == run_id)
    )
    count = db.scalar(
        select(func.count()).select_from(jobs).where(scoped, jobs.c.status.in_(ACTIVE))
    )
    last = db.scalar(
        select(jobs.c.id)
        .where(scoped, jobs.c.status == "Ready")
        .order_by(jobs.c.heartbeat.desc(), jobs.c.id.desc())
        .limit(1)
    )
    return dict(enabled=True, running=count, latest=last)


@router.get("/results")
def committed(
    run_id: str,
    item_id: str = "",
    status: str = "reviewed",
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    """Findings the investigator committed with the commit_results tool.

    Only rows the independent review accepted, unless ``status`` names another
    state or ``all``. Open to everyone who may read the run's items, whether
    or not investigations are still enabled for the project.
    """
    if status not in ("reviewed", "committed", "superseded", "all"):
        raise HTTPException(
            422, "status must be reviewed, committed, superseded or all"
        )
    run = runs._detail_run(db, p, run_id)
    if not runs.can_view_run_items(db, p, run):
        raise HTTPException(403, "Item contents of this run are restricted")
    stmt = select(results).where(
        results.c.run_id == run.id, results.c.project == run.project_id
    )
    if status != "all":
        stmt = stmt.where(results.c.status == status)
    if item_id:
        stmt = stmt.where(results.c.item_id == item_id)
    rows = db.execute(
        stmt.order_by(results.c.created.desc(), results.c.id).limit(500)
    ).mappings()
    return {
        "results": [{k: v for k, v in row.items() if k != "digest"} for row in rows]
    }


@router.get("/{jid}")
def status(
    jid: str,
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    return view(get(db, p, jid)[0], db)


@router.post("/{jid}/cancel")
def cancel(
    jid: str,
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    # Apply the same role check as admission. Keep each job private to its requester.
    run_id = db.scalar(select(jobs.c.run_id).where(jobs.c.id == jid))
    if not run_id:
        raise HTTPException(404, "Investigation not found")
    access(db, p, run_id, True)
    get(db, p, jid, True)
    db.execute(
        update(jobs)
        .where(jobs.c.id == jid, jobs.c.status.in_(ACTIVE))
        .values(status="Cancelled", lease=None, inputs=[])
    )
    db.commit()
    return {"ok": True}


@router.get("/{jid}/report.xlsx")
def export(
    jid: str,
    db: Session = Depends(get_db),
    p: Principal = Depends(require_ui_principal),
):
    row, _ = get(db, p, jid)
    if row["status"] != "Ready":
        raise HTTPException(409, "Review pending")
    return Response(
        db.scalar(select(jobs.c.report).where(jobs.c.id == jid)),
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={
            "Content-Disposition": f'attachment; filename="qym-rca-{jid[:10]}.xlsx"'
        },
    )


def is_failure(score, threshold, direction):
    if score.score_numeric is None or runs._is_metric_execution_error(score.meta or {}):
        return False
    return (
        score.score_numeric < threshold
        if direction == "maximize"
        else score.score_numeric > threshold
    )


def requester(db, job):
    """Resolve the original UI actor afresh on the worker before writing anything."""
    params = job["params"]
    user = db.get(User, params.get("requester")) if params.get("requester") else None
    if not user or not user.is_active:
        raise HTTPException(403, "The requester is no longer active")
    principal = Principal(user=user, auth_type=params["auth_type"])
    if owner(principal) != job["owner"]:
        raise HTTPException(403, "The requester changed")
    db.info[PRINCIPAL_INFO_KEY] = principal
    return principal


def finish(db: Session, job: dict, progress: dict, report: bytes):
    """Commit accepted issues, audit events, report and completion as one transaction."""
    from qym_platform.datetime_utils import utc_now_naive
    from qym_platform.db.models import AuditLog
    from qym_platform.services.issue_reviews import sync_issue_candidates

    params = job["params"]
    principal = requester(db, job)
    run = access(db, principal, job["run_id"], True)
    db.refresh(run, with_for_update=True)
    access(db, principal, run.id, True)
    lease = db.scalar(
        select(jobs.c.lease).where(jobs.c.id == job["id"]).with_for_update()
    )
    metric = params["metric"]
    if not lease or lease != job["lease"] or job["project"] != run.project_id:
        raise HTTPException(409, "Investigation cancelled")
    cfg = db.get(AgentSettings, run.project_id, with_for_update=True)
    if (cfg.version if cfg else 0) != params.get("settings_version", 0):
        raise HTTPException(409, "RCA settings changed")
    if pass_revision(run) != params["revision"]:
        raise HTTPException(409, "Run passes changed")
    repeat = has_repeat_pass_context(run)
    actor = None if principal.auth_type == "none" else principal.user.id
    for key, entry in progress["items"].items():
        if entry.get("status") == "Failed":
            # Given up after its retries. The other items are still saved.
            continue
        if (
            entry.get("status") != "Reviewed"
            or entry["decision"]["decision"] != "accept"
        ):
            raise HTTPException(409, "Review incomplete")
        entry.update(saved=[], protected=[], unresolved=[])
        item = (
            db.query(RunItem)
            .filter_by(run_id=run.id, item_id=key)
            .with_for_update()
            .one()
        )
        for n in sorted(entry["failed"]):
            targets = [
                i for i in entry["result"]["issues"] if n in i["affected_passes"]
            ]
            if not targets or any(i["category"] == "Unclassified" for i in targets):
                entry["unresolved"].append(n)
                continue
            pn = n if repeat else None
            scope = dict(run_id=run.id, item_id=key, metric_name=metric)
            if repeat:
                scope["pass_number"] = n
            score = (
                db.query(RunItemPassScore if repeat else RunItemScore)
                .filter_by(**scope)
                .with_for_update()
                .one_or_none()
            )
            if not score or not is_failure(
                score, params["threshold"], params["direction"]
            ):
                entry["protected"].append(n)
                continue
            meta = dict((score.meta if repeat else item.item_metadata) or {})
            previous = (
                meta.get(runs.PASS_ANALYSIS_META_KEY)
                if repeat
                else (meta.get("metric_analyses") or {}).get(metric)
            )
            prior = (
                db.query(ReviewCorrection.id)
                .filter_by(
                    run_id=run.id,
                    item_id=key,
                    metric_name=metric,
                    pass_number=pn,
                    is_active=True,
                )
                .first()
            )
            if previous or prior:
                entry["protected"].append(n)
                continue
            issues = [
                dict(
                    category=i["category"],
                    subcategory=i["sub_category"],
                    source="ai",
                    finding=i["summary"].strip().rstrip(".") + ". " + i["why"].strip(),
                    solution=i["fix"],
                    review_status="pending",
                )
                for i in targets
            ]
            result = runs._apply_metric_analysis_patch(
                {}, {"root_cause_issues": issues}
            )
            result.update(
                investigation_id=job["id"],
                root_cause_source="ai",
                review_status="pending",
            )
            sync_issue_candidates(
                db,
                run=run,
                item=item,
                metric_name=metric,
                analysis=result,
                actor_user_id=actor,
                actor_source="ai",
                pass_number=pn,
            )
            if repeat:
                score.meta = {**meta, runs.PASS_ANALYSIS_META_KEY: result}
            else:
                item.item_metadata = {
                    **meta,
                    "metric_analyses": {
                        **(meta.get("metric_analyses") or {}),
                        metric: result,
                    },
                }
            db.add(
                AuditLog(
                    actor_user_id=actor,
                    action="investigation:submit",
                    entity_type=(
                        "run_item_pass_metric_analysis"
                        if repeat
                        else "run_item_metric_analysis"
                    ),
                    entity_id=f"{run.id}:{key}:{pn}:{metric}"[:200],
                    before={},
                    after=result,
                    created_at=utc_now_naive(),
                )
            )
            entry["saved"].append(n)
    # Records the agent committed itself: the ones the accepted result kept are
    # reviewed, the ones a rework replaced are superseded.
    for key, entry in progress["items"].items():
        if entry.get("status") == "Failed":
            continue
        final = {
            (i["category"], i["sub_category"], tuple(sorted(i["affected_passes"]))): i
            for i in entry["result"]["issues"]
        }
        scope = (results.c.investigation == job["id"]) & (results.c.item_id == key)
        for row in db.execute(
            select(
                results.c.id,
                results.c.category,
                results.c.subcategory,
                results.c.passes,
            ).where(scope)
        ).all():
            issue = final.get((row.category, row.subcategory, tuple(row.passes)))
            values = dict(status="superseded")
            if issue:
                # A reviewed row carries the text the review accepted, not the
                # wording of an earlier attempt.
                values = dict(
                    status="reviewed",
                    summary=issue["summary"].strip(),
                    evidence=sorted(set(issue.get("evidence") or [])),
                    details={
                        name: (issue.get(name) or "")
                        for name in ("where", "why", "findings", "reasoning", "fix")
                    }
                    | {"domain": issue.get("domain")},
                )
            db.execute(update(results).where(results.c.id == row.id).values(**values))
    db.execute(
        update(jobs)
        .where(jobs.c.id == job["id"])
        .values(
            status="Ready",
            lease=None,
            inputs=[],
            progress=progress,
            report=report,
            heartbeat=time.time(),
        )
    )
