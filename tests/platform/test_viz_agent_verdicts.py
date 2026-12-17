"""The same rules score a saved run and a comparison."""

from dataclasses import replace

import pytest

from qym_platform.services import viz_agent_verdicts as rules
from qym_platform.services.viz_agent_verdicts import Ask, verdict


def chart(n, score=0.9, **changes):
    ask = Ask(n, "good", score, True, says="No problem found.", type_key="line")
    return replace(ask, **changes)


@pytest.mark.parametrize(
    "states, expected",
    [
        (["good"], "good"),
        (["wrong", "good", "good"], "good"),
        (["good", "wrong", "problems", "good", "wrong"], "problems"),
        (["not_judged", "good", "problems"], "problems"),
        (["wrong", "not_judged", "good"], "wrong"),
        (["not_judged"] * 3, "not_judged"),
        ([], "not_judged"),
    ],
)
def test_question_state(states, expected):
    assert rules.question_state([chart(i, state=s) for i, s in enumerate(states)]) == expected


def test_single_tool_and_points_exclude_null_scores_but_keep_zero():
    asks = [
        chart(1, None, state="not_judged", passed=None),
        chart(2, 0.8234),
        chart(3, 0, state="wrong", passed=False, says="No chart arrived."),
    ]
    assert rules.single(asks) == {
        "kind": "single", "state": "wrong", "reason": "No chart arrived."
    }
    assert rules.question_score(asks) == 41.2
    assert rules.question_score(asks[:1]) is None
    assert rules.spread([None, 0, 0.8234]) == 0.8234
    assert rules.spread([None]) == 0


def test_steadiness_includes_failed_and_unknown_types_without_a_penalty():
    a, b = chart(1), chart(2)
    raw = rules.chart_type(True, None, "newLine")
    missing = rules.chart_type(False, "line", None)
    assert raw == "newLine"
    assert missing == "no_chart"
    assert rules.steady([]) is rules.steady([a]) is None
    assert rules.steady([a, b]) == "same"
    changed = [a, b, chart(3, type_key=raw)]
    assert rules.steady(changed) == "changed"
    assert rules.question_score(changed) == 90
    assert rules.steady([a, b, chart(3, type_key=missing)]) == "changed"
    assert rules.steady([a, chart(2, type_key=raw), chart(3, type_key=missing)]) == "different"
    assert rules.steady(changed + [chart(4, type_key=raw), chart(5, type_key="bar")]) == "different"


@pytest.mark.parametrize(
    "a,b,margin,expected",
    [
        ([0.8], [0.8], 0, "both_good"),
        ([0.7], [0.79], 9, "both_good"),
        ([0.7], [0.7901], 9, "b_better"),
        ([0.95], [0.7], 9, "a_better"),
        ([0.5, 0.7, 0.6], [0.8] * 3, 9, "both_good"),
        ([0.8] * 3, [0.5, 0.7, 0.6], 9, "both_good"),
        ([0.8] * 5, [0.5, 0.6, 0.6, 0.6, 0.6], 9, "a_better"),
    ],
)
def test_margin_is_inclusive_and_uses_both_spreads(a, b, margin, expected):
    left = [chart(i, s) for i, s in enumerate(a)]
    right = [chart(i, s) for i, s in enumerate(b)]
    assert verdict(left, right, margin)["verdict"] == expected


def test_unanswered_ask_only_explains_a_comparison_when_nothing_is_left():
    missing = chart(1, None, state="not_judged", passed=None, unanswered=True, says="Timed out.")
    assert verdict([chart(1)], [missing], 9)["reason"] == "Not compared. Timed out."
    assert verdict([missing], [chart(2)], 9, paired=False)["reason"] == "Not compared. Timed out."
    a = [missing, chart(2)]
    assert rules.steady(a) is None
    assert verdict(a, [chart(2)], 9) == verdict(a[1:], [chart(2)], 9)
    assert rules.single(a) == rules.single(a[1:])


def test_reason_and_signed_change_use_only_matching_judged_asks():
    a = [chart(1, 0.95), chart(2, 0), chart(3, None, state="not_judged")]
    b = [chart(3), chart(1, 0.7), chart(2, None, state="not_judged")]
    assert verdict(a, b, 9) == {
        "kind": "pair", "verdict": "a_better", "difference": -25,
        "reason": "Old scored clearly higher (95 against 70).",
    }
    assert verdict(a, b[:1], 9)["verdict"] == "not_comparable"
    assert verdict([], b, 9)["reason"] == "No result was saved for Old."
    assert verdict(a, [], 9)["difference"] is None
    assert verdict([chart(1)], [chart(2)], 9)["verdict"] == "not_comparable"
    assert verdict([chart(1, 0.85)], [chart(1)], 9)["reason"] == (
        "Both passed and scored about the same (85 and 90)."
    )


def test_unmatched_asks_count_only_for_independent_runs():
    before = [chart(1, 0.65), chart(2, 0.75, state="problems"), chart(3, 0.75, state="problems")]
    after = [chart(1, 0.65)]
    assert verdict(before, after, 5)["reason"] == "Both passed and scored about the same (65 and 65)."
    independent = verdict(before, after, 5, paired=False)
    assert independent["difference"] == -6.7 and independent["verdict"] == "both_good"
    assert "spread" in independent["reason"] and "problems" in independent["reason"]
    before[1:] = [chart(n, 0.4, passed=False, state="wrong") for n in (2, 3)]
    assert verdict(before, after, 5, paired=False)["verdict"] == "b_better"
    assert verdict(before, [chart(4, passed=None)], 5, paired=False)["verdict"] == "not_comparable"
    assert verdict([chart(1, passed=None)], [chart(1, passed=None)], 5)["verdict"] == "not_comparable"


def test_both_good_reason_acknowledges_problems():
    result = verdict([chart(1, 0.875)], [chart(1, 0.85, state="problems")], 9)
    assert result["verdict"] == "both_good"
    assert result["reason"] == "Both are usable, with some problems, and scored about the same (87.5 and 85)."


def test_spread_explanation_names_the_tool_and_uses_only_paired_scores():
    high = [chart(n, 0.9) for n in (1, 2, 3)]
    varied = [chart(1, 0.55), chart(2, 0.85), chart(3, 0.85), chart(4, 0)]
    verdict_ab = verdict(high, varied, 9)
    assert verdict_ab["verdict"] == "both_good"
    assert verdict_ab["reason"] == (
        "Both are usable. The 15-point difference is smaller than the spread of New's own answers (55 to 85)."
    )
    assert "Before's own answers (55 to 85)" in verdict(varied, high, 9, "Before", "After")["reason"]
    assert "scored about the same" in verdict(varied, high, 15)["reason"]
    varied[0] = chart(1, 0.7, state="problems")
    varied[1] = chart(2, 0.7, state="problems")
    equal = verdict(high, varied, 9)
    assert equal["verdict"] == "both_good"
    assert "with some problems" in equal["reason"] and "matches the spread" in equal["reason"]


def test_wrong_chart_uses_the_failed_check_in_priority_order():
    groups = {
        "numbers": {"status": "fail", "reasons": ["No points match."]},
        "drawing": {"status": "fail", "reasons": ["The chart is cut off."]},
    }
    items = {"answers": {"score": 0, "reason": "The answer is missing."}}
    assert rules.failure_cause(False, False, "No chart.", groups, items).text == "No chart."
    assert rules.failure_cause(True, False, None, groups, items).text == "No points match."
    groups["numbers"]["status"] = "partial"
    assert rules.failure_cause(True, False, None, groups, items).text == "The answer is missing."
    items["answers"]["score"] = 0.5
    assert rules.failure_cause(True, False, None, groups, items).text == "The chart is cut off."
    groups["drawing"]["status"] = "pass"
    assert rules.failure_cause(False, True, None, groups, items) is None


def test_majority_beats_score_and_tie_does_not_pass():
    bad = chart(1, 0.8, state="wrong", passed=False, says="Wrong axis.")
    a = [bad, chart(2), chart(3, 0.3)]
    b = [bad, chart(2), replace(bad, ask=3, score=0, says="No chart.")]
    assert verdict(a, b, 9)["reason"] == "Old is better. New: No chart."
    assert verdict(b, a, 9)["verdict"] == "b_better"
    assert verdict(a[:2], b, 9)["verdict"] == "both_bad"
    assert verdict(b, b, 9)["reason"] == "Old: No chart. New: No chart."


def test_unknown_numbers_adjust_both_sides_only_on_that_ask_and_never_hide_a_failure():
    a = chart(1, 0.2, numbers_unknown=True, score_without_numbers=0.9, passed_without_numbers=True)
    b = chart(1, 0.4, passed=False, score_without_numbers=0.9, passed_without_numbers=True)
    assert verdict([a], [b], 9)["verdict"] == "both_good"
    assert verdict([b], [a], 9)["difference"] == 0
    assert "without the numbers check because New's numbers could not be checked" in verdict([b], [a], 9)["reason"]
    extra = chart(2, 0.5, score_without_numbers=0.7, passed_without_numbers=True)
    adjusted = verdict([a, extra], [b], 9, paired=False)
    assert adjusted["difference"] == 10 and "Old's numbers" in adjusted["reason"]
    for incomplete in (
        replace(a, passed=None), replace(a, passed_without_numbers=None), replace(a, score_without_numbers=None),
    ):
        unavailable = verdict([a], [incomplete], 9)
        assert unavailable["verdict"] == "not_comparable" and unavailable["difference"] is None
    assert verdict([a], [chart(1)], 9)["verdict"] == "not_comparable"
    assert verdict([a], [replace(b, numbers_failed=True)], 9)["verdict"] == "a_better"
    assert verdict([a, chart(2, 0.5)], [b, chart(2)], 9)["difference"] == 20


def test_faults_group_marks_and_ignore_skipped_checks_and_expected_absences():
    items = {key: {"score": 0.5} for key in rules.JUDGE_ITEMS}
    marks = [
        {"kind": kind} for kind in (
            "cut", "outside", "overlap", "too_small_text", "shortened", "empty_map", "map_tiny"
        )
    ]
    groups = {"numbers": {"status": "fail", "score": 0}}
    assert rules.faults(True, False, items, groups, marks) == set(rules.FAULTS) - {"no_chart"}
    assert rules.faults(False, False, {}, {}, []) == {"no_chart"}
    assert not rules.faults(False, True, {"clear": {"score": 1}}, {
        "numbers": {"score": None, "status": "skipped"}
    }, [])
