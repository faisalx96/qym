"""Question and pair rules shared by run history, run pages and comparisons."""

from __future__ import annotations

from collections import Counter
from dataclasses import dataclass, replace
from math import fsum, isclose
from typing import Any, Iterable, NamedTuple, Optional, Sequence

STATES = ("wrong", "problems", "good", "not_judged")
VERDICTS = ("a_better", "b_better", "both_good", "both_bad", "not_comparable")
JUDGE_ITEMS = ("answers", "type", "clear", "title")
FAULTS = {
    "answers": "Does not fully answer the question",
    "type": "Chart type not ideal",
    "clear": "Not easy to read",
    "title": "Title not fully right",
    "numbers": "Numbers do not match the data",
    "no_chart": "No chart",
    "cut": "Labels cut off",
    "overlap": "Labels on top of each other",
    "too_small_text": "Text too small",
    "shortened": "Labels shortened",
    "map": "Map hard to read",
}


class Failure(NamedTuple):
    priority: int
    text: str


def failure_cause(
    delivered: bool, no_chart_expected: bool, failure: Optional[str],
    groups: dict[str, Any], items: dict[str, Any],
) -> Optional[Failure]:
    """Prefer the check that failed over a general remark about a wrong chart."""
    def reason(key: str) -> str:
        return next((s.strip() for s in groups.get(key, {}).get("reasons", []) if s.strip()), "")

    if not delivered and not no_chart_expected:
        return Failure(0, failure or reason("delivered") or "No chart was delivered.")
    if groups.get("numbers", {}).get("status") == "fail":
        return Failure(1, reason("numbers") or "The numbers do not match the data.")
    for key in JUDGE_ITEMS:
        item = items.get(key, {})
        if item.get("score") == 0:
            return Failure(2, item.get("reason", "").strip() or FAULTS[key] + ".")
    if groups.get("drawing", {}).get("status") == "fail":
        return Failure(3, reason("drawing") or "The drawing check failed.")
    return None


@dataclass(frozen=True)
class Ask:
    """The small part of a chart needed to decide a result. Scores are fractions."""

    ask: int
    state: str
    score: Optional[float]
    passed: Optional[bool]
    numbers_unknown: bool = False
    numbers_failed: bool = False
    score_without_numbers: Optional[float] = None
    passed_without_numbers: Optional[bool] = None
    says: str = ""
    type_key: str = ""
    failure: Optional[Failure] = None
    unanswered: bool = False


def question_state(charts: Sequence[Ask]) -> str:
    ordered = sorted(
        STATES.index(c.state) for c in charts if c.state != "not_judged"
    )
    return STATES[ordered[(len(ordered) - 1) // 2]] if ordered else "not_judged"


def points(score: Optional[float]) -> Optional[float]:
    return None if score is None else round(100 * score, 1)


def mean(scores: Iterable[Optional[float]]) -> Optional[float]:
    values = [s for s in scores if s is not None]
    return fsum(values) / len(values) if values else None


def question_score(charts: Sequence[Ask]) -> Optional[float]:
    return points(mean(c.score for c in charts))


def spread(scores: Iterable[Optional[float]]) -> float:
    values = [s for s in scores if s is not None]
    return max(values) - min(values) if values else 0.0


def chart_type(delivered: bool, key: Optional[str], raw: Optional[str]) -> str:
    return (key or raw or "unknown") if delivered else "no_chart"


def chart_types(charts: Sequence[Ask]) -> Counter:
    return Counter(c.type_key for c in charts if not c.unanswered)


def steady(charts: Sequence[Ask]) -> Optional[str]:
    counts = chart_types(charts)
    total = sum(counts.values())
    if total < 2:
        return None
    if len(counts) == 1:
        return "same"
    return "changed" if max(counts.values()) * 2 > total else "different"


def worst(charts: Sequence[Ask]) -> str:
    if not charts:
        return "No result was saved."
    chart = min(charts, key=lambda c: (
        STATES.index(c.state), c.failure.priority if c.failure else 4,
        c.score if c.score is not None else 0, c.ask,
    ))
    return chart.failure.text if chart.failure else chart.says


def _answer_failure(charts: Sequence[Ask]) -> str:
    return next((c.says for c in charts if c.unanswered and c.says), "")


def single(charts: Sequence[Ask]) -> dict[str, str]:
    state = question_state(charts)
    cause = _answer_failure(charts) if state == "not_judged" else ""
    return {"kind": "single", "state": state, "reason": f"Not judged. {cause}" if cause else worst(charts)}


def _adjust(chart: Ask, drop_numbers: bool) -> Ask:
    if not drop_numbers or chart.numbers_failed:
        return chart
    return replace(chart, score=chart.score_without_numbers, passed=chart.passed_without_numbers)


def _passed(charts: Sequence[Ask]) -> bool:
    return sum(c.passed is True for c in charts) * 2 > len(charts)


def verdict(
    a: Sequence[Ask],
    b: Sequence[Ask],
    better_by: float,
    name_a: str = "Old",
    name_b: str = "New",
    *,
    paired: bool = True,
) -> dict[str, Any]:
    """Ask numbers identify a shared answer only within one run."""
    result: dict[str, Any] = {"kind": "pair", "difference": None}
    left = [c for c in a if c.state != "not_judged"]
    right = [c for c in b if c.state != "not_judged"]
    if paired:
        shared = {c.ask for c in left} & {c.ask for c in right}
        left = [c for c in left if c.ask in shared]
        right = [c for c in right if c.ask in shared]
    if not left or not right:
        cause = (_answer_failure(a) if not left else "") or (_answer_failure(b) if not right else "")
        if cause:
            reason = f"Not compared. {cause}"
        elif not a or not b:
            reason = f"No result was saved for {name_a if not a else name_b}."
        elif paired:
            reason = "No ask was judged on both sides."
        else:
            reason = f"No ask was judged for {name_a if not left else name_b}."
        return dict(result, verdict="not_comparable", reason=reason)

    if any(c.passed is None for c in left + right):
        return dict(result, verdict="not_comparable", reason="A pass or fail result is missing.")
    unknown = {c.ask for c in left + right if c.numbers_unknown}
    if unknown:
        # Independent runs need the same scoring basis across all their asks.
        left = [_adjust(c, not paired or c.ask in unknown) for c in left]
        right = [_adjust(c, not paired or c.ask in unknown) for c in right]
        if any(
            not c.numbers_failed and (not paired or c.ask in unknown)
            and (c.passed is None or c.score is None) for c in left + right
        ):
            return dict(result, verdict="not_comparable", reason="A result without numbers is missing.")

    result = _compare(left, right, better_by, name_a, name_b)
    if unknown:
        names = [name for name, side in ((name_a, left), (name_b, right))
                 if any(c.numbers_unknown for c in side)]
        whose = "Both sides'" if len(names) == 2 else f"{names[0]}'s"
        note = f"{whose} numbers could not be checked."
        if not any(c.numbers_failed and (not paired or c.ask in unknown) for c in left + right):
            note = f"Compared without the numbers check because {note if len(names) == 1 else note.lower()}"
        result["reason"] = f"{result['reason']} {note}".strip()
    return result


def _compare(
    left_asks: list[Ask], right_asks: list[Ask], better_by: float, name_a: str, name_b: str,
) -> dict[str, Any]:
    result: dict[str, Any] = {"kind": "pair", "difference": None}
    scores_a = [c.score for c in left_asks]
    scores_b = [c.score for c in right_asks]
    score_a, score_b = mean(scores_a), mean(scores_b)
    if score_a is not None and score_b is not None:
        result["difference"] = points(score_b - score_a)

    pass_a, pass_b = _passed(left_asks), _passed(right_asks)
    if not pass_a and not pass_b:
        reason = f"{name_a}: {worst(left_asks)} {name_b}: {worst(right_asks)}"
        return dict(result, verdict="both_bad", reason=reason)
    if pass_a != pass_b:
        winner, other, lost = (name_a, name_b, right_asks) if pass_a else (name_b, name_a, left_asks)
        reason = f"{winner} is better. {other}: {worst(lost)}"
        return dict(result, verdict="a_better" if pass_a else "b_better", reason=reason)

    problems = "problems" in (question_state(left_asks), question_state(right_asks))
    passed = "Both are usable, with some problems" if problems else "Both passed"
    if score_a is None or score_b is None:
        return dict(result, verdict="both_good", reason=f"{passed}. A score is missing.")
    gap = abs(score_b - score_a)
    left, right = f"{points(score_a):g}", f"{points(score_b):g}"
    if gap <= better_by / 100 or isclose(gap, better_by / 100, rel_tol=0, abs_tol=1e-12):
        reason = f"{passed}{',' if problems else ''} and scored about the same ({left} and {right})."
        return dict(result, verdict="both_good", reason=reason)

    name, scores = max(((name_a, scores_a), (name_b, scores_b)), key=lambda side: spread(side[1]))
    width = spread(scores)
    if gap <= width or isclose(gap, width, rel_tol=0, abs_tol=1e-12):
        values = [s for s in scores if s is not None]
        low, high = points(min(values)), points(max(values))
        comparison = "matches" if points(gap) == points(width) else "is smaller than"
        usable = passed if problems else "Both are usable"
        reason = (
            f"{usable}. The {points(gap):g}-point difference {comparison} the spread of "
            f"{name}'s own answers ({low:g} to {high:g})."
        )
        return dict(result, verdict="both_good", reason=reason)
    if score_a > score_b:
        reason = f"{name_a} scored clearly higher ({left} against {right})."
        return dict(result, verdict="a_better", reason=reason)
    reason = f"{name_b} scored clearly higher ({right} against {left})."
    return dict(result, verdict="b_better", reason=reason)


def faults(
    delivered: bool,
    no_chart_expected: bool,
    items: dict[str, Any],
    groups: dict[str, Any],
    marks: Sequence[dict[str, Any]],
) -> set[str]:
    """A fault counts once per question and tool, even across repeated asks."""
    found = set()
    if not delivered and not no_chart_expected:
        found.add("no_chart")
    for key in (*JUDGE_ITEMS, "numbers"):
        check = items.get(key) or groups.get(key) or {}
        score = check.get("score")
        if check.get("status") != "skipped" and (
            check.get("status") == "fail" or (score is not None and score < 1)
        ):
            found.add(key)
    for mark in marks:
        kind = mark["kind"]
        if "map" in kind.split("_"):
            found.add("map")
        elif kind in ("outside", "cut"):
            found.add("cut")
        elif kind in ("overlap", "too_small_text", "shortened"):
            found.add(kind)
    return found
