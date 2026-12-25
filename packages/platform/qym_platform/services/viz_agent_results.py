"""Read saved charts by question for the run and comparison pages."""

from __future__ import annotations

import csv
import hashlib
import io
import json
import unicodedata
from collections import Counter, defaultdict
from dataclasses import dataclass, field, replace
from datetime import datetime
from functools import lru_cache
from itertools import groupby
from threading import Lock
from typing import Any, Iterable, Iterator, Optional, Sequence
from weakref import ref

from sqlalchemy import case, delete, func, select
from sqlalchemy.dialects.postgresql import insert as pg_insert
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.orm import Session
from sqlalchemy.sql import ColumnElement

from qym_platform.datetime_utils import to_api_timestamp, utc_now_naive
from qym_platform.db.models import (
    User,
    VizAgentChart as Chart,
    VizAgentPage as Page,
    VizAgentPicture as Picture,
    VizAgentReview as Review,
    VizAgentRun as Run,
    VizAgentWorker as Worker,
)
from qym_platform.services import viz_agent_verdicts as rules
from qym_platform.services.performance_runs import PerformanceError
from qym_platform.services.performance_views import Access, csv_safe
from qym_platform.services.viz_agent_runs import run_summary
from qym_platform.services.viz_agent_settings import pinned_values
from qym_platform.services.viz_agent_workers import ACTIVE

_THEME_LABELS = {
    "account": "Same as the Insightor account", "default": "Insightor default",
    "gold": "Gold", "executive": "Executive",
}

_LABELS = {
    "bar": "Bars",
    "horizontal_bar": "Horizontal bars",
    "grouped_bar": "Grouped bars",
    "stacked_bar": "Stacked bars",
    "indicator": "Single number",
    "map_regions": "Map",
    "map_points": "Map",
    "map_density": "Map",
}


def _label(key: str, labels: dict[str, str]) -> str:
    text = key.replace("_", " ").strip()
    return labels.get(key) or _LABELS.get(key) or text[:1].upper() + text[1:]


def _labels(db: Session, project_id: str) -> dict[str, str]:
    types = db.scalar(select(Worker.defaults["chart_types"]).where(Worker.project_id == project_id))
    return {
        t["key"]: t["label"] for t in types or []
        if t.get("key") and t.get("label")
    }


def _tools(run: Run) -> list[dict]:
    tools = []
    for t in run.tools:
        name, version = t["name"], t.get("version")
        tools.append({
            "key": t["key"], "name": name, "version": version,
            "label": f"{name} {version}" if version else name,
        })
    # A worker can save the new chart first. Keep old on the left in either order.
    if [t["key"] for t in tools] == ["new", "old"]:
        tools.reverse()
    return tools


def _margin(run: Run) -> float:
    return run.settings.get("scoring", {}).get("better_by", 9)


def _result(tools: list[dict], counts: Counter) -> Optional[dict]:
    if not tools:
        return None
    if len(tools) == 1:
        keys = rules.STATES
        result = {"kind": "single", "tool": tools[0]}
    else:
        keys = rules.VERDICTS
        result = {"kind": "pair", "a": tools[0], "b": tools[1]}
    return dict(result, counts={k: counts[k] for k in keys}, total=sum(counts.values()))


_SCORE_FIELDS = (
    Chart.ask, Chart.state, Chart.delivered, Chart.score, Chart.passed, Chart.numbers_unknown,
    Chart.groups["numbers"]["status"].as_string().label("numbers_status"),
    Chart.score_without_numbers, Chart.passed_without_numbers,
)


def _unanswered(row: Any) -> bool:
    return row.state == "not_judged" and not row.delivered


def _ask(row: Any, *, with_type: bool = False) -> rules.Ask:
    if _unanswered(row):
        return rules.Ask(row.ask, row.state, None, None, unanswered=True)
    return rules.Ask(
        row.ask, row.state, row.score, row.passed, row.numbers_unknown,
        row.numbers_status == "fail", row.score_without_numbers, row.passed_without_numbers,
        type_key=rules.chart_type(row.delivered, row.chart_type, row.chart_type_raw) if with_type else "",
    )


def _pending(run: Run, reports: int) -> bool:
    # Ingest saves one row per ask and tool, including unanswered asks.
    return run.status in ACTIVE and reports < run.asks * len(run.tools)


def _balances(ids: Sequence[str]):
    return (
        select(
            Review.run_id, Review.question_key,
            func.sum(case((Review.agree, 1), else_=-1)).label("balance"),
        )
        .where(Review.run_id.in_(ids))
        .group_by(Review.run_id, Review.question_key)
    )


def run_results(db: Session, runs: Sequence[Run]) -> dict[str, tuple]:
    """One query for the history page. Stream narrow rows in question groups."""
    if not runs:
        return {}
    by_id = {r.id: r for r in runs}
    tools = {r.id: _tools(r) for r in runs}
    margins = {r.id: _margin(r) for r in runs}
    counts = defaultdict(Counter)
    people = {r.id: {"reviewed": 0, "agree": 0} for r in runs}
    ids = list(tools)
    votes = _balances(ids).subquery()
    query = (
        select(
            Chart.run_id, Chart.question_key, Chart.tool_key, *_SCORE_FIELDS,
            votes.c.balance,
        )
        .outerjoin(votes, (votes.c.run_id == Chart.run_id) & (votes.c.question_key == Chart.question_key))
        .where(Chart.run_id.in_(ids))
        .order_by(Chart.run_id, Chart.question_key)
        .execution_options(yield_per=1000)
    )
    rows = db.execute(query)
    for (run_id, _), group in groupby(rows, lambda c: (c.run_id, c.question_key)):
        sides = defaultdict(list)
        for row in group:
            sides[row.tool_key].append(_ask(row))
        asks = [sides[t["key"]] for t in tools[run_id]]
        if _pending(by_id[run_id], sum(map(len, asks))):
            continue
        if row.balance is not None:
            people[run_id]["reviewed"] += 1
            people[run_id]["agree"] += int(row.balance > 0)
        if len(asks) == 2:
            outcome = rules.verdict(*asks, margins[run_id])["verdict"]
        elif asks:
            outcome = rules.question_state(asks[0])
        else:
            continue
        counts[run_id][outcome] += 1
    return {k: (_result(tools[k], counts[k]), people[k]) for k in ids}


@lru_cache(maxsize=256)
def _finished_score(bind: ref, run_id: str, finished_at: Optional[datetime]) -> dict:
    # A terminal run accepts no more charts. Cache its counts, never its reviews.
    return {}


def history_results(db: Session, runs: Sequence[Run]) -> dict[str, tuple]:
    slots = {
        run.id: _finished_score(ref(db.get_bind()), run.id, run.finished_at)
        for run in runs if run.status not in ACTIVE
    }
    cached = [key for key, slot in slots.items() if "result" in slot]
    results = run_results(db, [run for run in runs if run.id not in cached])
    for run_id, (result, _) in results.items():
        if run_id in slots:
            slots[run_id]["result"] = result
    if cached:
        votes = _balances(cached).subquery()
        totals = select(
            votes.c.run_id, func.count(), func.sum(case((votes.c.balance > 0, 1), else_=0))
        ).group_by(votes.c.run_id)
        people = {key: {"reviewed": count, "agree": agree} for key, count, agree in db.execute(totals)}
        for key in cached:
            results[key] = slots[key]["result"], people.get(key, {"reviewed": 0, "agree": 0})
    return results


def run_result(db: Session, run: Run) -> tuple[Optional[dict], dict]:
    """Return (result, people) for one RunSummary. Use run_results for a page."""
    return run_results(db, [run])[run.id]


def _votes(db: Session, run: Run, user_id: str) -> dict[str, dict]:
    query = (
        select(
            Review.question_key, func.count().label("total"),
            func.sum(case((Review.agree, 1), else_=0)).label("yes"),
            func.max(case((Review.user_id == user_id, case((Review.agree, 1), else_=0)))).label("mine"),
        )
        .where(Review.run_id == run.id)
        .group_by(Review.question_key)
    )
    return {
        r.question_key: {
            "agree": r.yes, "disagree": r.total - r.yes,
            "mine": None if r.mine is None else bool(r.mine),
        }
        for r in db.execute(query)
    }


def people(db: Session, run: Run, key: str, user_id: str) -> dict:
    query = (
        select(Review, User.display_name, User.email)
        .join(User, User.id == Review.user_id)
        .where(Review.run_id == run.id, Review.question_key == key)
        .order_by(Review.updated_at.desc(), Review.id)
    )
    reviews = [
        {
            "user": {"id": r.user_id, "name": name or email},
            "agree": r.agree, "reason": r.reason, "updated_at": to_api_timestamp(r.updated_at),
        }
        for r, name, email in db.execute(query)
    ]
    agree = sum(r["agree"] for r in reviews)
    mine = next((r for r in reviews if r["user"]["id"] == user_id), None)
    return {"agree": agree, "disagree": len(reviews) - agree, "mine": mine, "all": reviews}


def _revision(run: Run, charts: Iterable[tuple[str, datetime]]) -> str:
    tools = [tool["key"] for tool in run.tools]
    stamps = sorted((chart_id, updated.isoformat()) for chart_id, updated in charts)
    snapshot = [tools, stamps, _pending(run, len(stamps))]
    return hashlib.sha256(json.dumps(snapshot).encode()).hexdigest()


def review(
    db: Session, run: Run, key: str, user_id: str, agree: Optional[bool], reason: str = "",
    *, revision: Optional[str] = None,
) -> dict:
    """Check the result under the run lock before saving the caller's review."""
    charts = db.execute(select(Chart.id, Chart.updated_at).where(
        Chart.run_id == run.id, Chart.question_key == key
    )).tuples().all()
    if not charts:
        raise QuestionNotFound
    if agree is not None and revision != _revision(run, charts):
        raise PerformanceError(
            "question_changed", 409, "The result changed. Look at it again before you review it."
        )
    if agree is not None and _pending(run, len(charts)):
        raise PerformanceError(
            "question_incomplete", 409, "Wait for all charts or the end of the run before reviewing."
        )
    identity = {"run_id": run.id, "question_key": key, "user_id": user_id}
    if agree is None:
        db.execute(delete(Review).filter_by(**identity))
    else:
        insert = pg_insert if db.get_bind().dialect.name == "postgresql" else sqlite_insert
        changes = {"agree": agree, "reason": reason.strip(), "updated_at": utc_now_naive()}
        stmt = insert(Review).values(**identity, **changes)
        db.execute(stmt.on_conflict_do_update(index_elements=list(identity), set_=changes))
    return people(db, run, key, user_id)


class QuestionNotFound(PerformanceError):
    def __init__(self) -> None:
        super().__init__("question_not_found", 404, "Question not found")


class InvalidFilter(PerformanceError):
    def __init__(self, name: str) -> None:
        super().__init__("invalid_filter", 422, f"Unknown value for {name}.")


@dataclass
class Filters:
    types: tuple[str, ...] = ()
    steady: Optional[str] = None
    result: Optional[str] = None
    fault: Optional[str] = None
    reviewed: Optional[str] = None
    q: str = ""
    sort: str = "worst"
    page: int = 1
    page_size: int = 50


def _search(text: str) -> str:
    normalized = unicodedata.normalize("NFKC", text).casefold()
    return " ".join("".join(
        c for c in normalized if c != "ـ" and unicodedata.category(c) != "Mn"
    ).split())


def _type_counts(counts: Counter, labels: dict[str, str]) -> list[dict]:
    return [
        {"key": k, "label": _label(k, labels), "count": n}
        for k, n in sorted(counts.items(), key=lambda item: (-item[1], item[0]))
    ]


@dataclass
class Side:
    tool: dict
    asks: list[rules.Ask] = field(default_factory=list)
    faults: set[str] = field(default_factory=set)
    hashes: dict[int, str] = field(default_factory=dict)
    chart_revisions: list[tuple[str, datetime]] = field(default_factory=list)

    def payload(self, labels: dict) -> dict:
        types = rules.chart_types(self.asks)
        return {
            "tool": self.tool, "state": rules.question_state(self.asks),
            "score": rules.question_score(self.asks), "asks": sum(types.values()),
            "steady": rules.steady(self.asks),
            "types": _type_counts(types, labels),
            "says": rules.worst(self.asks),
        }


@dataclass
class Question:
    key: str
    seq: int
    question: str
    group: Optional[str]
    asked_type: Optional[str]
    sides: list[Side]
    pending: bool = False
    paired: bool = True
    chat_url: Optional[str] = None
    trace_url: Optional[str] = None
    result: dict = field(default_factory=dict)
    votes: dict = field(default_factory=lambda: {"agree": 0, "disagree": 0, "mine": None})

    @property
    def outcome(self) -> Optional[str]:
        if self.pending:
            return None
        return self.result.get("verdict") or self.result["state"]

    @property
    def types(self) -> set[str]:
        return {key for side in self.sides for key in rules.chart_types(side.asks)}

    @property
    def data_changed(self) -> bool:
        a, b = (s.hashes for s in self.sides)
        if not self.paired:
            return bool(a and b and set(a.values()) != set(b.values()))
        return any(a[k] != b[k] for k in a.keys() & b.keys())

    def metadata(self, labels: dict) -> dict:
        return {
            "key": self.key, "question": self.question, "result": self.result,
            "group_label": _label(self.group, labels) if self.group else None,
            "asked_type": (
                {"key": self.asked_type, "label": _label(self.asked_type, labels)}
                if self.asked_type else None
            ),
        }


@lru_cache(maxsize=4)
def _fault_cache(run_id: str) -> tuple:
    # Share derived fault names only. Never cache text, reviews or raw reports.
    return Lock(), {}


def _load_faults(db: Session, run: Run, charts: dict) -> None:
    """The two active page polls need the same faults. Read JSON only for new revisions."""
    lock, cache = _fault_cache(run.id)
    with lock:
        missing = []
        for chart_id, (revision, side) in charts.items():
            entry = cache.get(chart_id)
            if entry and entry[0] == revision:
                side.faults.update(entry[1])
            else:
                missing.append(chart_id)
        if not missing:
            return
        query = select(
            Chart.id, Chart.updated_at, Chart.delivered, Chart.no_chart_expected,
            Chart.groups, Chart.judge["items"].label("items"), Chart.marks,
        ).where(Chart.run_id == run.id)
        if len(missing) != len(charts):
            query = query.where(Chart.id.in_(missing))
        else:
            query = query.where(Chart.tool_key.in_({side.tool["key"] for _, side in charts.values()}))
        for row in db.execute(query.execution_options(yield_per=500)):
            if row.id not in charts:
                continue
            faults = rules.faults(
                row.delivered, row.no_chart_expected, row.items or {}, row.groups, row.marks
            )
            cache[row.id] = row.updated_at, tuple(faults)
            charts[row.id][1].faults.update(faults)


def _load(
    db: Session, run: Run, tools: list[dict], user_id: Optional[str] = None, *, header: bool = False,
) -> dict[str, Question]:
    """Load only the list fields. The readings and picture metadata are detail-only."""
    votes = _votes(db, run, user_id) if user_id is not None else {}
    indices = {t["key"]: i for i, t in enumerate(tools)}
    text = () if header else (Chart.question, Chart.group, Chart.asked_type, Chart.rows_hash)
    query = (
        select(
            Chart.id, Chart.updated_at, Chart.question_key, Chart.seq, Chart.tool_key,
            Chart.chart_type, Chart.chart_type_raw, *_SCORE_FIELDS, *text,
        )
        .where(Chart.run_id == run.id, Chart.tool_key.in_(indices))
        .order_by(Chart.seq, Chart.ask)
        .execution_options(yield_per=500)
    )
    questions = {}
    charts = {}
    for row in db.execute(query):
        key = row.question_key
        if key not in questions:
            questions[key] = Question(
                key, row.seq, "" if header else row.question, None if header else row.group,
                None if header else row.asked_type, [Side(t) for t in tools]
            )
            if key in votes:
                questions[key].votes = votes[key]
        side = questions[key].sides[indices[row.tool_key]]
        ask = _ask(row, with_type=True)
        side.asks.append(ask)
        if not header:
            side.chart_revisions.append((row.id, row.updated_at))
        if ask.unanswered:
            continue
        if not header and row.rows_hash:
            side.hashes[row.ask] = row.rows_hash
        charts[row.id] = row.updated_at, side
    _load_faults(db, run, charts)
    for q in questions.values():
        q.pending = _pending(run, sum(len(side.asks) for side in q.sides))
    return questions


def _short_name(tool: dict) -> str:
    name = tool["name"]
    for suffix in (" charts", " chart"):
        if name.lower().endswith(suffix):
            return name[:-len(suffix)]
    return name


def _worst_first(q: Question) -> tuple:
    last = q.sides[-1]
    score = rules.question_score(last.asks)
    return (
        q.outcome not in ("wrong", "a_better"),
        score if score is not None else 101, q.seq,
    )


def _not_steady(q: Question) -> bool:
    return any(rules.steady(s.asks) in ("changed", "different") for s in q.sides)


def _matches(q: Question, filters: Filters, search: str) -> bool:
    if search and search not in _search(q.question):
        return False
    if filters.result and filters.result != q.outcome:
        return False
    if filters.fault and not any(filters.fault in s.faults for s in q.sides):
        return False
    if filters.reviewed:
        reviewed = q.votes["agree"] + q.votes["disagree"] > 0
        if reviewed != (filters.reviewed == "yes"):
            return False
    if filters.steady:
        if filters.steady == "not":
            return _not_steady(q)
        return any(rules.steady(s.asks) == filters.steady for s in q.sides)
    return True


@dataclass
class Questions:
    """All filtered rows, in the order used by both the list and its neighbours."""

    rows: list[Question]
    tools: list[dict]
    labels: dict[str, str]
    types: list[dict]
    total_all: int
    compare: bool
    margin: float
    names: list[str]

    def _explain(self, db: Session, page: list[Question]) -> None:
        """Load explanations only after filtering, sorting and pagination."""
        by_id = {
            chart_id: (q, side, i)
            for q in page for side in q.sides
            for i, (chart_id, _) in enumerate(side.chart_revisions)
        }
        if not by_id:
            return
        wrong = Chart.state == "wrong"
        query = select(
            Chart.id, Chart.says, Chart.delivered, Chart.no_chart_expected, Chart.failure,
            Chart.chat_url, Chart.trace_url,
            case((wrong, Chart.groups)).label("failed_groups"),
            case((wrong, Chart.judge["items"])).label("failed_items"),
        ).where(Chart.id.in_(by_id))
        for row in db.execute(query.execution_options(yield_per=100)):
            question, side, i = by_id[row.id]
            ask = side.asks[i]
            if ask.ask == 1:
                question.chat_url = question.chat_url or row.chat_url
                question.trace_url = question.trace_url or row.trace_url
            failure = None
            if ask.state == "wrong":
                failure = rules.failure_cause(
                    row.delivered, row.no_chart_expected, row.failure,
                    row.failed_groups or {}, row.failed_items or {},
                )
            says = row.failure if ask.unanswered and row.failure else row.says
            side.asks[i] = replace(ask, says=says, failure=failure)
        for q in page:
            q.result = _decision(q, self.margin, self.names)

    def page(self, db: Session, filters: Filters) -> list[Question]:
        start = (filters.page - 1) * filters.page_size
        page = self.rows[start:start + filters.page_size]
        self._explain(db, page)
        return page

    def question(self, db: Session, key: str) -> tuple[Question, dict]:
        for i, row in enumerate(self.rows):
            if row.key == key:
                self._explain(db, [row])
                return row, {
                    "position": i + 1, "total": len(self.rows),
                    "previous": self.rows[i - 1].key if i else None,
                    "next": self.rows[i + 1].key if i + 1 < len(self.rows) else None,
                }
        raise QuestionNotFound

    def counts(self) -> Counter:
        return Counter(q.outcome for q in self.rows if not q.pending)

    def totals(self, *, steady: bool) -> dict:
        keys = ["a", "b"] if self.compare else [t["key"] for t in self.tools]
        counts = [Counter() for _ in keys]
        steadiness = [Counter() for _ in keys]
        for q in self.rows:
            if q.pending:
                continue
            for i, side in enumerate(q.sides):
                counts[i].update(side.faults)
                state = rules.steady(side.asks)
                if state:
                    steadiness[i][state] += 1
        faults = [
            {"key": k, "label": label, "counts": {t: c[k] for t, c in zip(keys, counts)}}
            for k, label in rules.FAULTS.items() if any(c[k] for c in counts)
        ]
        faults.sort(key=lambda f: -sum(f["counts"].values()))
        payload = {
            "types": self.types, "faults": faults,
            "not_steady": sum(_not_steady(q) for q in self.rows if not q.pending),
        }
        if steady:
            payload["steady"] = [
                {"tool": k, "same": c["same"], "total": sum(c.values())}
                for k, c in zip(keys, steadiness)
            ]
        return payload


def _decision(q: Question, margin: float, names: list[str]) -> dict:
    pair = len(q.sides) == 2
    if q.pending:
        reason = "Not all charts are in yet."
        if pair:
            return {"kind": "pair", "verdict": "not_comparable", "difference": None, "reason": reason}
        return {"kind": "single", "state": "not_judged", "reason": reason}
    if pair:
        return rules.verdict(q.sides[0].asks, q.sides[1].asks, margin, *names, paired=q.paired)
    return rules.single(q.sides[0].asks)


def _filter(
    rows: Sequence[Question], tools: list[dict], labels: dict[str, str],
    filters: Filters, margin: float, *, compare: bool = False, current: Optional[str] = None,
) -> Questions:
    pair = len(tools) == 2
    if filters.result is not None and filters.result not in (rules.VERDICTS if pair else rules.STATES):
        raise InvalidFilter("result")
    if filters.fault is not None and filters.fault not in rules.FAULTS:
        raise InvalidFilter("fault")
    if filters.reviewed and compare:
        raise InvalidFilter("reviewed")
    selected = filters.types
    if any("," in value for value in selected):
        # An exact type key takes precedence over the comma-separated shorthand.
        keys = {key for q in rows for key in q.types}
        selected = tuple(
            key for value in selected for key in ([value] if value in keys else value.split(","))
        )
    available = set()
    filtered = []
    counts = Counter()
    search = _search(filters.q)
    names = ["Before", "After"] if compare else [_short_name(t) for t in tools]
    for q in rows:
        q.result = _decision(q, margin, names)
        types = q.types
        available.update(types)
        matches = _matches(q, filters, search)
        if matches and not q.pending:
            counts.update(types)
        # Saving a review can remove the open question from the unreviewed list.
        # Keep it open and apply the filters to its neighbours.
        matches_type = not selected or not types.isdisjoint(selected)
        if q.key == current or (matches and matches_type):
            filtered.append(q)
    if not available.issuperset(selected):
        raise InvalidFilter("type")
    filtered.sort(key=_worst_first if filters.sort == "worst" else lambda q: q.seq)
    return Questions(
        filtered, tools, labels, _type_counts(counts, labels), len(rows), compare, margin, names
    )


def run_questions(
    db: Session, run: Run, user_id: str, filters: Filters, current: Optional[str] = None,
) -> Questions:
    tools = _tools(run)
    rows = _load(db, run, tools, user_id)
    return _filter(
        list(rows.values()), tools, _labels(db, run.project_id), filters, _margin(run),
        current=current,
    )


def question_page(db: Session, run: Run, user_id: str, filters: Filters) -> dict:
    questions = run_questions(db, run, user_id, filters)
    return {
        "items": [
            {
                **q.metadata(questions.labels), "seq": q.seq, "group": q.group,
                "chat_url": q.chat_url, "trace_url": q.trace_url,
                "sides": [s.payload(questions.labels) for s in q.sides], "people": q.votes,
            }
            for q in questions.page(db, filters)
        ],
        "total": len(questions.rows), "total_all": questions.total_all,
        "result": _result(questions.tools, questions.counts()),
        **questions.totals(steady=False),
    }


def _compare_with(db: Session, run: Run, scope: ColumnElement[bool]) -> Optional[dict]:
    if not run.tools:
        return None
    current = (
        select(Chart.question_key, Chart.tool_key).where(Chart.run_id == run.id)
        .distinct().subquery()
    )
    shared = func.count(Chart.question_key.distinct())
    preferred = _tools(run)[-1]["key"]
    query = (
        select(Run.id, Run.number, Chart.tool_key.label("a"), current.c.tool_key.label("b"))
        .join(Chart, Chart.run_id == Run.id)
        .join(current, current.c.question_key == Chart.question_key)
        .where(scope, Run.status == "finished", Run.number < run.number)
        .group_by(Run.id, Run.number, Chart.tool_key, current.c.tool_key)
        .order_by(
            shared.desc(), Run.number.desc(), (current.c.tool_key == preferred).desc(),
            (Chart.tool_key == preferred).desc(), Chart.tool_key, current.c.tool_key,
        )
        .limit(1)
    )
    match = db.execute(query).first()
    if match is None:
        return None
    return {"run_id": match.id, "number": match.number, "a": match.a, "b": match.b}


def run_detail(
    db: Session, run: Run, access: Access, user_id: str, scope: Optional[ColumnElement[bool]],
    *, questions: Optional[Questions] = None,
) -> dict:
    """The report already has the unfiltered questions and needs no comparison suggestion."""
    if questions is None:
        tools = _tools(run)
        rows = _load(db, run, tools, user_id, header=True)
        questions = _filter(
            [q for q in rows.values() if not q.pending], tools, _labels(db, run.project_id),
            Filters(sort="seq"), _margin(run),
        )
    votes = [
        q.votes for q in questions.rows
        if not q.pending and (q.votes["agree"] or q.votes["disagree"])
    ]
    people = {"reviewed": len(votes), "agree": sum(v["agree"] > v["disagree"] for v in votes)}
    outcome = _result(questions.tools, questions.counts()), people
    summary = run_summary(db, run, access, outcome=outcome)
    suggestion = None if scope is None or run.status in ACTIVE else _compare_with(db, run, scope)
    versions = db.scalars(
        select(Chart.drawn_with).where(Chart.run_id == run.id, Chart.drawn_with.is_not(None)).distinct()
    )
    return {
        **summary, **questions.totals(steady=True), "compare_with": suggestion,
        "drawn_with": sorted((v for v in versions if v), key=lambda v: (v["renderer"], v["theme"], v["colours"])),
        "chart_theme": pinned_values(run.settings)["drawing"]["theme"],
    }


def _judge(chart: Chart) -> Optional[dict]:
    judge = chart.judge
    if not judge:
        return None
    states = {"good": "good", "weak": "problems", "bad": "wrong"}
    readings = judge.get("readings") or []
    return {
        "model": judge.get("model") or "",
        # The judge's own word. A failed code check can still make the chart wrong.
        "state": states.get(judge.get("overall"), "not_judged"),
        "unsure": bool(judge.get("unsure")),
        "agree": {
            "same": sum(r["overall"] == judge.get("overall") for r in readings),
            "total": len(readings),
        },
        "items": [
            {"key": k, "score": rules.points(item["score"]), "reason": item.get("reason", "")}
            for k, item in (judge.get("items") or {}).items() if k in rules.JUDGE_ITEMS
        ],
        "readings": [
            {
                "n": r["n"], "overall": states.get(r["overall"], "not_judged"),
                **{k: rules.points(r[k]) for k in rules.JUDGE_ITEMS},
            }
            for r in readings
        ],
        "faults": judge.get("faults") or [], "shows": judge.get("shows") or "",
        "asked": judge.get("asked") or "", "error": judge.get("error"),
    }


def _chart(
    chart: Chart, width: Optional[int], height: Optional[int], digest: Optional[str],
    page_width: Optional[int], page_height: Optional[int], page_received: Optional[datetime],
    slug: str, labels: dict,
) -> dict:
    unanswered = _unanswered(chart)
    kind = rules.chart_type(chart.delivered, chart.chart_type, chart.chart_type_raw)
    picture = None
    if chart.delivered and width and height:
        picture = {
            "url": f"/api/projects/{slug}/viz-agent/charts/{chart.id}/picture?v={digest}",
            "width": width, "height": height,
        }
    return {
        "id": chart.id, "ask": chart.ask, "state": chart.state,
        "chat_url": chart.chat_url, "trace_url": chart.trace_url,
        "site_shows": chart.site_shows, "site_note": chart.site_note, "drawn_with": chart.drawn_with,
        "has_page": page_width is not None,
        "page": {"width": page_width, "height": page_height} if page_width else None,
        "page_version": to_api_timestamp(page_received),
        "score": None if unanswered else rules.points(chart.score),
        "delivered": chart.delivered, "no_chart_expected": chart.no_chart_expected,
        "failure": chart.failure, "title": chart.title, "says": chart.says,
        "type": {"key": kind, "label": _label(kind, labels)} if chart.delivered else None,
        "marks": [] if unanswered else chart.marks,
        "judge": None if unanswered else _judge(chart), "picture": picture,
        "checks": [] if unanswered else [
            {"key": key, "ok": check["status"] == "pass", "text": " ".join(check.get("reasons", []))}
            for key, check in chart.groups.items()
            if key in ("numbers", "drawing", "text", "type") and check["status"] != "skipped"
            and not (key == "type" and "type" in (chart.judge or {}).get("items", {}))
        ],
    }


def question_sides(db: Session, slug: str, runs: Sequence[Run], q: Question, labels: dict) -> list[dict]:
    charts = defaultdict(list)
    query = (
        select(Chart, Picture.width, Picture.height, Picture.sha256, Page.width, Page.height, Page.received_at)
        .outerjoin(Picture, Picture.chart_id == Chart.id)
        .outerjoin(Page, Page.chart_id == Chart.id)
        .where(Chart.run_id.in_([r.id for r in runs]), Chart.question_key == q.key)
        .order_by(Chart.ask)
    )
    for chart, *media in db.execute(query):
        charts[chart.run_id, chart.tool_key].append(_chart(chart, *media, slug, labels))
    return [
        {
            **s.payload(labels), "charts": charts[r.id, s.tool["key"]],
            "scores": [rules.points(a.score) for a in s.asks],
        }
        for r, s in zip(runs, q.sides)
    ]


def question_detail(
    db: Session, run: Run, summary: dict, slug: str, user_id: str, key: str, filters: Filters,
) -> dict:
    questions = run_questions(db, run, user_id, filters, current=key)
    q, neighbours = questions.question(db, key)
    return {
        **q.metadata(questions.labels), "run": summary, "neighbours": neighbours,
        "sides": question_sides(db, slug, [run] * len(q.sides), q, questions.labels),
        "revision": _revision(run, (pair for side in q.sides for pair in side.chart_revisions)),
        "complete": not q.pending, "people": people(db, run, key, user_id),
    }


def _times(n: int) -> str:
    return f"{n} time" if n == 1 else f"{n} times"


def settings_differ(a: Run, b: Run) -> list[str]:
    """Describe the frozen inputs without echoing prompts, contracts or connection ids."""
    differences = []
    if a.judge_enabled != b.judge_enabled:
        which = "first" if a.judge_enabled else "second"
        differences.append(f"Only the {which} run used a judge.")
    if a.judge_model != b.judge_model and a.judge_enabled and b.judge_enabled:
        differences.append("The judge model changed.")
    if a.readings != b.readings and a.judge_enabled and b.judge_enabled:
        differences.append(
            f"The judge read each chart {_times(a.readings)} before and {_times(b.readings)} after."
        )
    before, after = pinned_values(a.settings), pinned_values(b.settings)
    for section, message in (
        ("judge", "The judge settings changed."),
        ("instructions", "The judge received different instructions."),
        ("scoring", "The scoring rules changed."),
        ("drawing", "The rules for drawing and checking charts changed."),
        ("chart_types", "The chart type rules changed."),
        ("answers", "The rules for reading answers changed."),
        ("links", "Langfuse address changed."),
    ):
        if section in ("judge", "instructions") and not (a.judge_enabled and b.judge_enabled):
            continue
        old, new = dict(before.get(section, {})), dict(after.get(section, {}))
        if section == "judge":
            # The actual model and readings are recorded on the runs. Scheduling,
            # retries and the connection do not change how a chart is scored.
            keys = {"sample_rows", "max_tokens"}
            if not (a.judge_model and b.judge_model):
                keys.add("models")
            old, new = ({k: cfg.get(k) for k in keys} for cfg in (old, new))
        elif section == "drawing":
            old_theme, new_theme = old.pop("theme"), new.pop("theme")
            if old_theme != new_theme:
                differences.append(
                    f"Chart colours changed from {_THEME_LABELS[old_theme]} to {_THEME_LABELS[new_theme]}."
                )
        if old != new:
            differences.append(message)
    return differences


def compare_options(db: Session, scope: ColumnElement[bool]) -> list[dict]:
    conditions = (scope, Run.status.in_(("finished", "stopped")))
    counts = (
        select(Chart.run_id, Chart.tool_key, func.count(Chart.question_key.distinct()))
        .join(Run, Run.id == Chart.run_id)
        .where(*conditions)
        .group_by(Chart.run_id, Chart.tool_key)
    )
    sizes = {(r, t): n for r, t, n in db.execute(counts)}
    query = (
        select(Run.id, Run.number, Run.tools, Run.environment, Run.finished_at)
        .where(*conditions)
        .order_by(Run.number.desc())
    )
    return [
        {
            "value": f"{r.id}:{t['key']}", "run_id": r.id, "number": r.number,
            "tool": t, "environment": r.environment.get("name", ""),
            "questions": sizes.get((r.id, t["key"]), 0),
            "finished_at": to_api_timestamp(r.finished_at),
        }
        for r in db.execute(query) for t in _tools(r)
    ]


def compare_side(run: Run, tool_key: str, summary: dict) -> dict:
    tool = next((t for t in _tools(run) if t["key"] == tool_key), None)
    if not tool or run.status not in ("finished", "stopped", "failed"):
        raise InvalidFilter("tool")
    return {"value": f"{run.id}:{tool_key}", "run": summary, "tool": tool}


def compare(
    db: Session, runs: tuple[Run, Run], a: dict, b: dict, filters: Filters,
    slug: str, key: Optional[str] = None,
) -> dict:
    """Match the two selected tools by question key, even across datasets."""
    if a["value"] == b["value"]:
        raise InvalidFilter("b")
    left, right = runs
    before = _load(db, left, [a["tool"]])
    after = _load(db, right, [b["tool"]])
    shared = []
    for k, row in after.items():
        if k in before:
            row.paired = left.id == right.id
            row.sides.insert(0, before[k].sides[0])
            shared.append(row)
    labels = _labels(db, left.project_id)
    questions = _filter(
        shared, [a["tool"], b["tool"]], labels, filters,
        _margin(max(runs, key=lambda run: run.number)), compare=True, current=key,
    )
    if key is not None:
        q, neighbours = questions.question(db, key)
        return {
            "a": a, "b": b, "key": key, "question": q.question,
            "group_label": _label(q.group, labels) if q.group else None,
            "sides": question_sides(db, slug, runs, q, labels),
            "result": q.result, "data_changed": q.data_changed, "neighbours": neighbours,
        }
    counts = questions.counts()
    return {
        "a": a, "b": b, "in_both": len(shared),
        "only_a": len(before) - len(shared), "only_b": len(after) - len(shared),
        "counts": {k: counts[k] for k in rules.VERDICTS},
        **questions.totals(steady=True),
        "items": [
            {
                "key": q.key, "question": q.question, "a": q.sides[0].payload(labels),
                "b": q.sides[1].payload(labels), "result": q.result, "data_changed": q.data_changed,
            }
            for q in questions.page(db, filters)
        ],
        "total": len(questions.rows), "settings_differ": settings_differ(left, right),
    }


def export_csv(db: Session, run: Run) -> Iterator[str]:
    """Stream one row per saved chart. Scores use the same units as the page."""
    fields = (
        Chart.question_key, Chart.seq, Chart.item_id, Chart.question, Chart.group,
        Chart.asked_type, Chart.ask, Chart.tool_key, Chart.tool_version, Chart.delivered,
        Chart.no_chart_expected, Chart.failure, Chart.chart_type, Chart.chart_type_raw,
        Chart.title, Chart.state, Chart.score, Chart.passed, Chart.numbers_unknown,
        Chart.says, Chart.asked_seconds,
    )
    query = (
        select(*fields).where(Chart.run_id == run.id)
        .order_by(Chart.seq, Chart.ask, Chart.tool_key)
        .execution_options(yield_per=500)
    )
    yield "\ufeff"
    with io.StringIO(newline="") as buffer:
        writer = csv.writer(buffer)
        writer.writerow([field.key for field in fields])
        yield buffer.getvalue()
        for row in db.execute(query):
            buffer.seek(0)
            buffer.truncate(0)
            values = row._asdict()
            if _unanswered(row):
                # Keep the environment's reason, with no chart type or judgment.
                values.update(chart_type=None, chart_type_raw=None, score=None, passed=None)
            else:
                values["score"] = rules.points(row.score)
            writer.writerow([
                csv_safe("" if v is None else str(v)) for v in values.values()
            ])
            yield buffer.getvalue()
