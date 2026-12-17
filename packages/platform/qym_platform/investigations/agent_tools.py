"""Built-in tools a project manager can grant to RCA agents.

The agent never reaches the database. The worker calls these functions for it,
with the identity of the user who started the investigation, and every call is
checked against the live run and the live investigation.
"""

import hashlib
import json
import time
import uuid

from fastapi import HTTPException
from qym_platform.api import runs
from qym_platform.db.models import (
    Run,
    RunItem,
    RunItemPassScore,
    RunItemScore,
    RunMetricSpec,
)
from qym_platform.log import redact_mapping
from qym_platform.services.repeat_passes import has_repeat_pass_context
from sqlalchemy import func, select

from .api import is_failure, requester
from .store import ACTIVE, AgentSettings, jobs, results

SECTIONS = ("summary", "items", "item")
PAGE = 25
TEXT_FIELDS = ("where", "why", "findings", "reasoning", "fix")


def clip(value, limit):
    text = (
        value
        if isinstance(value, str)
        else json.dumps(value, ensure_ascii=False, default=str)
    )
    return text if len(text) <= limit else text[:limit] + " [truncated]"


def chosen(mapping, keys):
    """Only the top-level keys a manager listed, masked like a log line."""
    return redact_mapping({k: v for k, v in (mapping or {}).items() if k in keys})


def run_details(db, job, args, wide=False, keys=()):
    """Read one section of a run as the investigation's requester.

    ``wide`` opens the other runs of the same project; without it only the run
    under investigation is readable. Run config, versioning and item metadata
    are withheld except for the top-level ``keys``.
    """
    section = args.get("section", "summary")
    if section not in SECTIONS:
        raise ValueError("section must be one of " + ", ".join(SECTIONS))
    run_id = args.get("run_id") or job["run_id"]
    if not isinstance(run_id, str) or len(run_id) > 64:
        raise ValueError("Invalid run_id")
    if run_id != job["run_id"] and not wide:
        raise ValueError("Only the investigated run is available")
    try:
        principal = requester(db, job)
        run = runs._detail_run(db, principal, run_id)
    except HTTPException:
        raise ValueError("Run not available") from None
    if run.project_id != job["project"]:
        raise ValueError("Run not available")
    repeat = has_repeat_pass_context(run)
    cls = RunItemPassScore if repeat else RunItemScore
    if section == "summary":
        specs = {
            spec.metric_name: spec
            for spec in db.query(RunMetricSpec).filter_by(run_id=run.id)
        }
        metrics = {}
        for name, count, mean in db.execute(
            select(cls.metric_name, func.count(), func.avg(cls.score_numeric))
            .where(cls.run_id == run.id)
            .group_by(cls.metric_name)
        ):
            spec = specs.get(name)
            metrics[name] = dict(
                scores=count,
                mean=None if mean is None else round(float(mean), 4),
                pass_threshold=spec.pass_threshold if spec else None,
                direction=spec.direction if spec else None,
            )
        return dict(
            run_id=run.id,
            investigated=run.id == job["run_id"],
            task=run.task,
            dataset=run.dataset,
            model=run.model,
            status=str(getattr(run.status, "value", run.status)),
            origin=str(getattr(run.origin, "value", run.origin)),
            samples=run.samples or 1,
            items=db.scalar(
                select(func.count())
                .select_from(RunItem)
                .where(RunItem.run_id == run.id)
            ),
            started_at=run.started_at,
            ended_at=run.ended_at,
            metrics=metrics,
            # Run configs sometimes carry secrets under any name. Only the keys
            # a manager listed reach a model.
            versioning=clip(chosen(run.versioning_details, keys), 1500),
            config=clip(chosen(run.run_config, keys), 1500),
        )
    if not runs.can_view_run_items(db, principal, run):
        raise ValueError("Item contents of this run are restricted")
    if section == "items":
        offset = args.get("offset", 0)
        if type(offset) is not int or offset < 0:
            raise ValueError("offset must be a non-negative integer")
        rows = (
            db.query(
                RunItem.item_id,
                RunItem.index,
                RunItem.error.is_not(None).label("failed"),
            )
            .filter_by(run_id=run.id)
            .order_by(RunItem.index, RunItem.id)
            .offset(offset)
            .limit(PAGE + 1)
            .all()
        )
        page = rows[:PAGE]
        scores = {}
        if page:
            for score in db.query(cls).filter(
                cls.run_id == run.id, cls.item_id.in_([r.item_id for r in page])
            ):
                number = getattr(score, "pass_number", 1)
                scores.setdefault(score.item_id, {}).setdefault(score.metric_name, {})[
                    str(number)
                ] = score.score_numeric
        return dict(
            run_id=run.id,
            offset=offset,
            more=len(rows) > PAGE,
            scores="metric -> pass number -> score",
            items=[
                dict(
                    item_id=r.item_id,
                    index=r.index,
                    error=bool(r.failed),
                    scores=scores.get(r.item_id, {}),
                )
                for r in page
            ],
        )
    item_id = args.get("item_id")
    if not isinstance(item_id, str) or not item_id:
        raise ValueError("item_id is required for the item section")
    item = db.query(RunItem).filter_by(run_id=run.id, item_id=item_id).first()
    if not item:
        raise ValueError("Item not found in this run")
    metadata = dict(item.item_metadata or {})
    # Earlier diagnoses must not steer a fresh investigation.
    metadata.pop("metric_analyses", None)
    metadata = chosen(metadata, keys)
    return dict(
        run_id=run.id,
        item_id=item.item_id,
        index=item.index,
        input=clip(item.input, 3000),
        expected=clip(item.expected, 3000),
        output=clip(item.output, 3000),
        error=clip(item.error or "", 800),
        metadata=clip(metadata, 1200),
        scores=[
            dict(
                metric=s.metric_name,
                pass_number=getattr(s, "pass_number", 1),
                score=s.score_numeric,
                explanation=clip(s.explanation or "", 600),
            )
            for s in db.query(cls)
            .filter_by(run_id=run.id, item_id=item.item_id)
            .order_by(cls.metric_name, cls.id)
            .limit(60)
        ],
    )


def checked(record, index, case, vocab, handles):
    """One record in the shape stored, or ValueError naming what to correct."""
    label = "Record " + str(index + 1) + ": "
    if not isinstance(record, dict):
        raise ValueError(label + "an object is required")
    allowed = {
        "category",
        "sub_category",
        "summary",
        "affected_passes",
        "evidence",
        "domain",
        *TEXT_FIELDS,
    }
    unknown = sorted(set(record) - allowed)
    if unknown:
        raise ValueError(label + "unknown field " + unknown[0])
    for key in ("category", "sub_category", "summary", *TEXT_FIELDS):
        value = record.get(key)
        if not isinstance(value, str) or not value.strip():
            raise ValueError(label + "missing text field " + key)
        if len(value) > 4000:
            raise ValueError(label + key + " exceeds 4000 characters")
    category, sub = record["category"].strip(), record["sub_category"].strip()
    if sub not in vocab.get(category, set()):
        raise ValueError(
            label + "use a category and sub_category from the configured taxonomy"
        )
    if len(record["summary"].split()) > 40:
        raise ValueError(label + "summary must have at most 40 words")
    passes = record.get("affected_passes")
    failed = set(case["failed"])
    if (
        not isinstance(passes, list)
        or not passes
        or any(type(n) is not int or n not in failed for n in passes)
        or len(set(passes)) != len(passes)
    ):
        raise ValueError(
            label + "affected_passes must list failing passes " + str(sorted(failed))
        )
    refs = record.get("evidence", [])
    if (
        not isinstance(refs, list)
        or len(refs) > 40
        or any(not isinstance(r, str) or r not in handles for r in refs)
    ):
        raise ValueError(
            label + "evidence must use real handles " + str(sorted(handles))[:300]
        )
    if category != "Unclassified":
        missing = [
            n
            for n in passes
            if not any(prefix + str(n) in refs for prefix in ("P", "D", "N"))
        ]
        if missing:
            raise ValueError(
                label
                + "cite a trace handle for passes "
                + str(missing)
                + " or use Unclassified > Indeterminate"
            )
    domain = record.get("domain")
    if domain is not None and (not isinstance(domain, str) or len(domain) > 200):
        raise ValueError(label + "domain must be null or a short string")
    return dict(
        category=category,
        subcategory=sub,
        summary=record["summary"].strip(),
        passes=sorted(passes),
        evidence=sorted(set(refs)),
        details=dict({key: record[key].strip() for key in TEXT_FIELDS}, domain=domain),
    )


def commit_results(db, job, case, records, *, vocab, handles, limit):
    """Verify every record, then write all of them or none.

    ``vocab`` is the project's taxonomy, ``handles`` the evidence handles that
    exist in this session (traces with observations and tool results), ``limit``
    the records one investigation may hold per item. The caller owns the
    transaction.
    """
    if not isinstance(records, list) or not records:
        raise ValueError("records must be a nonempty array")
    if len(records) > limit:
        raise ValueError("At most " + str(limit) + " records per call")
    clean = [checked(r, i, case, vocab, handles) for i, r in enumerate(records)]
    # The investigation must still be this worker's, on unchanged settings.
    row = (
        db.execute(
            select(jobs.c.lease, jobs.c.status, jobs.c.project, jobs.c.run_id)
            .where(jobs.c.id == job["id"])
            .with_for_update()
        )
        .mappings()
        .first()
    )
    if (
        not row
        or row["lease"] != job["lease"]
        or row["status"] not in ACTIVE
        or row["run_id"] != case["run_id"]
    ):
        raise ValueError("The investigation is no longer active")
    version = db.scalar(
        select(AgentSettings.version).where(AgentSettings.project_id == row["project"])
    )
    if (version or 0) != job["params"].get("settings_version", 0):
        raise ValueError("RCA settings changed during the investigation")
    run = Run.active(db).filter_by(id=row["run_id"], project_id=row["project"]).first()
    if not run:
        raise ValueError("Run not available")
    item_id = case["item_id"]
    if not db.query(RunItem.id).filter_by(run_id=run.id, item_id=item_id).first():
        raise ValueError("Item not found in the run")
    metric = job["params"]["metric"]
    repeat = has_repeat_pass_context(run)
    cls = RunItemPassScore if repeat else RunItemScore
    failing = set()
    for score in db.query(cls).filter_by(
        run_id=run.id, item_id=item_id, metric_name=metric
    ):
        if is_failure(score, job["params"]["threshold"], job["params"]["direction"]):
            failing.add(getattr(score, "pass_number", 1))
    scope = (results.c.investigation == job["id"]) & (results.c.item_id == item_id)
    known = set(db.scalars(select(results.c.digest).where(scope)))
    now = time.time()
    rows = []
    duplicates = 0
    for index, record in enumerate(clean):
        stale = [n for n in record["passes"] if n not in failing]
        if stale:
            raise ValueError(
                "Record "
                + str(index + 1)
                + ": passes "
                + str(stale)
                + " no longer fail "
                + metric
            )
        digest = hashlib.sha256(
            json.dumps(record, sort_keys=True, ensure_ascii=False).encode()
        ).hexdigest()
        if digest in known:
            duplicates += 1
            continue
        known.add(digest)
        rows.append(
            dict(
                record,
                id=uuid.uuid4().hex,
                project=row["project"],
                run_id=run.id,
                item_id=item_id,
                metric=metric,
                investigation=job["id"],
                status="committed",
                digest=digest,
                settings_version=version or 0,
                created=now,
            )
        )
    if len(known) > limit:
        raise ValueError(
            "This item already holds "
            + str(len(known) - len(rows))
            + " records. The limit is "
            + str(limit)
        )
    if rows:
        db.execute(results.insert(), rows)
    return dict(
        committed=len(rows),
        duplicates=duplicates,
        ids=[r["id"] for r in rows],
        status="committed",
    )
