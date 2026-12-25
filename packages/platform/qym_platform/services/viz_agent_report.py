"""Stream an offline, printable Viz agent report for an already visible run."""

from __future__ import annotations

import base64
import hashlib
import html
from collections import Counter, defaultdict
from datetime import datetime
from typing import Iterable, Iterator, Optional, Sequence

from sqlalchemy import select
from sqlalchemy.orm import Session

from qym_platform.datetime_utils import ensure_utc, utc_now
from qym_platform.db.models import (
    Project,
    VizAgentChart as Chart,
    VizAgentPicture as Picture,
    VizAgentRun as Run,
)
from qym_platform.log import redact_text
from qym_platform.services import performance_redaction, performance_targets
from qym_platform.services import viz_agent_results as results
from qym_platform.services import viz_agent_verdicts as rules
from qym_platform.services.performance_views import Access
from qym_platform.services.viz_agent_settings import http_url

MAX_PICTURE_BYTES = 40 * 1024 * 1024
_SCRIPT = """
document.getElementById("print").addEventListener("click", () => window.print());
window.addEventListener("beforeprint", () => {
  const main = document.querySelector("main");
  main.classList.add("measuring");
  const pageHeight = main.clientHeight;
  function markFits(selector) {
    const blocks = Array.from(main.querySelectorAll(selector));
    const fits = blocks.map(block => block.offsetHeight <= pageHeight);
    blocks.forEach((block, i) => block.classList.toggle("fits", fits[i]));
  }
  markFits(".summary, article");
  // Oversized questions print with stacked tools. Measure their lists at that width.
  main.classList.add("stacked");
  markFits(".tool, .list");
  main.classList.remove("measuring", "stacked");
});

const localTime = new Intl.DateTimeFormat("en-GB", {
  day: "numeric", month: "short", year: "numeric",
  hour: "2-digit", minute: "2-digit", timeZoneName: "short"
});
for (const time of document.querySelectorAll("time[datetime]")) {
  const date = new Date(time.dateTime);
  if (Number.isFinite(date.getTime())) time.textContent = localTime.format(date);
}
"""
_SCRIPT_HASH = base64.b64encode(hashlib.sha256(_SCRIPT.encode()).digest()).decode("ascii")

# Literal light-theme tokens keep the downloaded copy independent of the app.
_CSS = """
* { box-sizing: border-box }
body { margin: 0; color: #474759; background: #fff; overflow-wrap: anywhere;
  font: 450 12px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-variant-numeric: tabular-nums }
main, nav { max-width: 960px; margin: auto; padding: 20px }
header { position: sticky; top: 0; background: #f9fafc; border-bottom: 1px solid #e2e4eb }
nav, .row { display: flex; align-items: center; gap: 8px 14px; flex-wrap: wrap }
nav { padding-block: 8px; justify-content: space-between; font-size: 14px }
button { font: inherit; font-size: 12px; font-weight: 600; cursor: pointer; border: 0;
  padding: 4px 14px; border-radius: 5px; color: #101018; background: #00d4aa }
button:hover { background: #00e6b8 }
h1, h2, h3, h4, strong, dd { color: #1b1b26 }
h1, h2, h3, h4 { font-weight: 650; line-height: 1.4; margin: 0 0 8px }
h1 { font-size: 18px; margin: 0 }
h1 span { display: none }
h2 { font-size: 16px }
h3 { display: flex; align-items: baseline; gap: 8px; font-size: 15px }
h3 span { flex: none }
h4 { font-size: 14px; font-weight: 600 }
p { margin: 4px 0 }
[dir=auto] { white-space: pre-wrap; line-height: 1.7 }
section { margin-top: 32px; border-top: 1px solid #e2e4eb; padding-top: 14px }
dl { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px 20px; margin: 14px 0 0 }
dt, th, .meta { color: #5c5c70; font-size: 11px }
dt, th, strong { font-weight: 600 }
dd { margin: 0 }
table { width: 100%; border-collapse: collapse; table-layout: fixed; margin-top: 8px }
th, td { padding: 4px 8px; text-align: center; vertical-align: top }
th { background: #f1f3f7 }
tr > :first-child { width: 44%; text-align: start }
tbody tr:nth-child(even) { background: #f9fafc }
.num { font-family: ui-monospace, Menlo, Consolas, monospace; color: #1b1b26 }
.good, .finished, .b_better { --fill: #10b981 }
.problems, .a_better, .stopped, .stopping, .waiting_for_token { --fill: #f59e0b }
.wrong, .failed, .both_bad { --fill: #ef4444 }
.both_good { --fill: #9aa3af }
.bar { display: flex; height: 8px; border-radius: 2px; overflow: hidden; margin: 14px 0 8px }
.bar span { background: var(--fill, #d0d3dd) }
.tag { display: inline-block; max-width: 100%; border-radius: 5px; padding: 2px 8px;
  color: #1b1b26; font-weight: 600; font-size: 11px; background: #ebedf1;
  background: color-mix(in srgb, var(--fill, #9aa3af) 14%, white) }
.notice { background: #fef3c7; padding: 4px 8px; border-radius: 5px; color: #1b1b26 }
article { padding: 14px 0 20px; border-bottom: 1px solid #e2e4eb }
.tools { display: grid; grid-auto-columns: minmax(0, 1fr); grid-auto-flow: column; gap: 14px; margin: 14px 0 }
.tool { min-width: 0; padding: 14px; border: 1px solid #e2e4eb; border-radius: 8px }
.tool ul { margin: 4px 0; padding-inline-start: 20px }
img { display: block; width: 100%; height: auto; max-height: 480px; object-fit: contain; margin: 8px 0 }
@media screen and (max-width: 640px) {
  main, nav { padding-inline: 14px }
  dl { grid-template-columns: repeat(2, minmax(0, 1fr)) }
  main:not(.measuring) .tools { grid-auto-flow: row; grid-template-columns: minmax(0, 1fr) }
  main:not(.measuring) th, main:not(.measuring) td { padding-inline: 4px }
}
@page { size: A4; margin: 14mm }
/* Measure the two-column layout in the A4 content area before printing. */
main.measuring { width: 182mm; height: 269mm; padding: 0 }
main.measuring img { max-height: 110mm }
main.measuring.stacked article:not(.fits) .tools { display: block }
@media print {
  body { -webkit-print-color-adjust: exact; print-color-adjust: exact }
  header, button { display: none }
  h1 span { display: inline }
  main { max-width: none; padding: 0 }
  h1, h2, h3, h4, thead, article > .row, .list > p:first-child {
    page-break-after: avoid; break-after: avoid }
  thead { display: table-header-group }
  .fits, .fits > table, .fits > ul, thead, tr, li, .list > p, img {
    page-break-inside: avoid; break-inside: avoid }
  main:not(.measuring) article:not(.fits) .tools { display: block }
  main:not(.measuring) article:not(.fits) .tool + .tool { margin-top: 14px }
  section { margin-top: 20px }
  img { max-height: 110mm }
}
"""

_STATES = {"good": "Good", "problems": "Has problems", "wrong": "Wrong", "not_judged": "Not judged"}
_JUDGE_ITEMS = {
    "answers": "Does it answer the question?",
    "type": "Is the chart type right?",
    "clear": "Is it easy to read?",
    "title": "Is the title right?",
}
_STATUS = {
    "queued": "Queued", "running": "Running", "waiting_for_token": "Waiting for a new sign-in",
    "stopping": "Stopping", "stopped": "Stopped", "failed": "Failed", "finished": "Finished",
}


def _headline(result: dict, names: list[str]) -> str:
    """The sentences from the run page (frontend/src/features/viz-agent/results.ts)."""
    counts, total = result["counts"], result["total"]
    questions = f"{total} question" + ("" if total == 1 else "s")
    if result["kind"] == "pair":
        if counts["not_comparable"] == total:
            return "None of these questions could be compared."
        return (
            f"{names[0]} did better on {counts['a_better']} of {questions}. "
            f"{names[1]} did better on {counts['b_better']}."
        )
    problems, wrong, missing = counts["problems"], counts["wrong"], counts["not_judged"]
    text = (
        f"{result['tool']['label']} gave good charts for {counts['good']} of {questions}. "
        f"{problems} {'has' if problems == 1 else 'have'} problems, "
        f"{wrong} {'is' if wrong == 1 else 'are'} wrong."
    )
    if missing:
        text += f" {missing} {'was' if missing == 1 else 'were'} not judged."
    return text


def _duration(run: Run) -> str:
    if not run.started_at or not run.finished_at:
        return "—"
    seconds = max(0, int((run.finished_at - run.started_at).total_seconds()))
    minutes, seconds = divmod(seconds, 60)
    hours, minutes = divmod(minutes, 60)
    if hours:
        return f"{hours}h" + (f" {minutes}m" if minutes else "")
    if minutes:
        return f"{minutes}m" + (f" {seconds}s" if seconds else "")
    return f"{seconds}s"


def _score(value: Optional[float]) -> str:
    return "—" if value is None else f"{value:.1f}"


def _address(run: Run) -> str:
    try:
        return performance_targets.normalize_origin(run.environment.get("base_url"))
    except performance_targets.FieldError:
        return "—"


class _Report:
    def __init__(self, db: Session, run: Run) -> None:
        self.db = db
        self.run = run
        self.project = db.get(Project, run.project_id)
        self.mask = performance_redaction.masker(db, target_id=run.target_id)
        # A download has no personal selection, write actions or links to other runs.
        self.questions = results.run_questions(db, run, "", results.Filters())
        self.detail = results.run_detail(
            db, run, Access(writer=False, manager=False, archived=False), "", None,
            questions=self.questions,
        )
        names = self.questions.names
        self.labels = _STATES if len(names) != 2 else {
            "a_better": f"{names[0]} better", "b_better": f"{names[1]} better",
            "both_good": "Both good", "both_bad": "Both bad", "not_comparable": "Not compared",
        }
        self.errors: dict[str, list[tuple[int, str]]] = defaultdict(list)
        self.pictures: set[str] = set()
        self.limited = False
        self._index()

    def _index(self) -> None:
        """Count failures and reserve the first picture per side in report order, without blobs."""
        numbers = {q.key: n for n, q in enumerate(self.questions.rows, 1)}
        tools = {t["key"]: t["label"] for t in self.questions.tools}
        query = (
            select(
                Chart.id, Chart.question_key, Chart.tool_key, Chart.failure, Chart.delivered,
                Chart.no_chart_expected, Chart.judge["error"].as_string().label("judge_error"),
                Picture.byte_size,
            )
            .outerjoin(Picture, Picture.chart_id == Chart.id)
            .where(Chart.run_id == self.run.id)
            .order_by(Chart.ask)
            .execution_options(yield_per=500)
        )
        first = {}
        for row in self.db.execute(query):
            if row.question_key not in numbers or row.tool_key not in tools:
                continue
            n = numbers[row.question_key]
            if row.failure or (not row.delivered and not row.no_chart_expected):
                self.errors[row.failure or "No chart was delivered."].append((n, tools[row.tool_key]))
            if row.judge_error:
                self.errors[row.judge_error].append((n, "Judge"))
            if row.delivered and row.byte_size:
                first.setdefault((row.question_key, row.tool_key), (row.id, row.byte_size))

        remaining = MAX_PICTURE_BYTES
        for q in self.questions.rows:
            for side in q.sides:
                picture = first.get((q.key, side.tool["key"]))
                if picture:
                    chart_id, size = picture
                    if size > remaining:
                        self.limited = True
                        return
                    self.pictures.add(chart_id)
                    remaining -= size

    def text(self, value: object) -> str:
        return html.escape(redact_text(self.mask.text(str(value))), quote=True)

    def _fact_value(self, value: object) -> str:
        stamp = ensure_utc(value) if isinstance(value, datetime) else None
        if stamp is None:
            return self.text("—" if value is None else value)
        when = self.text(stamp.isoformat(timespec="milliseconds"))
        fallback = self.text(stamp.strftime("%Y-%m-%d %H:%M:%S UTC"))
        return f'<time datetime="{when}">{fallback}</time>'

    def _facts(self, pairs: Sequence[tuple[str, object]]) -> str:
        return "<dl>" + "".join(
            f'<div><dt>{self.text(key)}</dt><dd dir="auto">{self._fact_value(value)}</dd></div>'
            for key, value in pairs
        ) + "</dl>"

    def _table(self, headers: Sequence[str], rows: Iterable[Sequence[object]]) -> Iterator[str]:
        heads = "".join(f'<th scope="col" dir="auto">{self.text(h)}</th>' for h in headers)
        yield f"<table><thead><tr>{heads}</tr></thead><tbody>"
        for row in rows:
            cells = []
            for value in row:
                style = ' class="num"' if isinstance(value, int) else ""
                cells.append(f'<td dir="auto"{style}>{self.text(value)}</td>')
            yield f"<tr>{''.join(cells)}</tr>"
        yield "</tbody></table>"

    def _tag(self, key: str, label: str) -> str:
        return f'<span class="tag {self.text(key)}" dir="auto">{self.text(label)}</span>'

    def _title(self) -> str:
        d, run = self.detail, self.run
        title = f"Run {d['number']}"
        if d["name"] and d["name"] != title:
            title += " · " + d["name"]
        status = self._tag(d["status"], _STATUS[d["status"]])
        facts = self._facts([
            ("Project", self.project.name), ("Started by", (d["requested_by"] or {}).get("name", "—")),
            ("Report made", utc_now()), ("Started", run.started_at),
            ("Ended", run.finished_at), ("Duration", _duration(run)),
        ])
        notes = ""
        versions = dict.fromkeys(
            f"chart code {v['renderer']}, theme {v['theme']}" for v in d["drawn_with"]
        )
        if versions:
            notes += f'<p>Drawn with {self.text(" · ".join(versions))}</p>'
        if d["status_reason"]:
            notes += f'<p dir="auto">{self.text(d["status_reason"].replace("_", " "))}</p>'
        if d["error"]:
            notes += f'<p class="notice" dir="auto">{self.text(d["error"])}</p>'
        if self.limited:
            notes += '<p class="notice">Some pictures were left out to keep the file small.</p>'
        return (
            '<!doctype html><html lang="en"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width, initial-scale=1">'
            '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; '
            "img-src data:; style-src 'unsafe-inline'; "
            f"script-src 'sha256-{html.escape(_SCRIPT_HASH, quote=True)}'\">"
            f'<title>Viz agent report · {self.text(title)}</title><style>{_CSS}</style></head><body>'
            '<header><nav><strong>Viz agent report</strong><button id="print">Save as PDF</button>'
            '</nav></header><main><div class="row"><h1><span>Viz agent report · </span>'
            f'<bdi dir="auto">{self.text(title)}</bdi></h1>{status}</div>{notes}{facts}'
        )

    def _setup(self) -> str:
        d = self.detail
        judge, dataset = d["judge"], d["dataset"]
        version = dataset["version"]
        if not version.lower().startswith("v"):
            version = "v" + version
        tools = ", ".join(t["label"] for t in d["tools"]) or "None"
        model = "No judge"
        if judge["enabled"]:
            model = judge["model"] or ("Not reported" if d["tools"] else "Not used")
        pairs = [
            ("Environment", d["environment"]["name"]), ("Address", _address(self.run)),
            ("Dataset", f"{dataset['name']} · {version}"), ("Questions", d["questions_total"]),
            ("Asks per question", d["asks"]), ("Tools", tools), ("Judge model", model),
        ]
        if judge["enabled"]:
            pairs.append(("Readings per chart", judge["readings"]))
        pairs.append(("Settings version", f"v{d['settings_version']}"))
        return "<section><h2>Setup</h2>" + self._facts(pairs) + "</section>"

    def _results(self) -> Iterator[str]:
        result, tools = self.detail["result"], self.questions.tools
        counts = result["counts"]
        headline = _headline(result, self.questions.names)
        segments = "".join(
            f'<span class="{self.text(key)}" style="flex:{self.text(counts[key])}"></span>'
            for key in self.labels if counts[key]
        )
        tags = "".join(
            self._tag(key, f"{label} · {counts[key]}") for key, label in self.labels.items()
        )
        yield (
            f'<section class="summary"><h2>Result</h2><p dir="auto">{self.text(headline)}</p>'
            f'<div class="bar" aria-hidden="true">{segments}</div><div class="row">{tags}</div>'
        )

        totals = []
        types = []
        for i, tool in enumerate(tools):
            sides = [q.sides[i] for q in self.questions.rows if not q.pending]
            asks = [ask for side in sides for ask in side.asks]
            passes = [ask.passed for ask in asks if ask.passed is not None]
            passed = f"{sum(passes)} of {len(passes)}" if passes else "—"
            totals.append((tool["label"], passed, _score(rules.question_score(asks))))
            # The type filter counts questions, even if several asks returned the same type.
            types.append(Counter(key for side in sides for key in rules.chart_types(side.asks)))
        yield from self._table(["Tool", "Asks passed", "Average score per ask"], totals)
        yield '</section><section class="summary"><h2>What goes wrong most</h2>'
        labels = [tool["label"] for tool in tools]
        if self.detail["faults"]:
            yield from self._table(["Fault", *labels], (
                [fault["label"], *(fault["counts"][t["key"]] for t in tools)]
                for fault in self.detail["faults"]
            ))
        else:
            yield "<p>No faults found.</p>"
        yield '</section><section class="summary"><h2>Chart types found</h2>'
        if self.detail["types"]:
            yield from self._table(["Chart type", *labels], (
                [kind["label"], *(counter[kind["key"]] for counter in types)]
                for kind in self.detail["types"]
            ))
        else:
            yield "<p>No chart types found.</p>"
        yield "</section>"

    def _error_rows(self) -> Iterator[tuple]:
        for message, entries in sorted(self.errors.items(), key=lambda item: -len(item[1])):
            numbers = ", ".join(str(n) for n in sorted({n for n, _ in entries}))
            sources = ", ".join(sorted({source for _, source in entries}))
            yield message, sources, len(entries), numbers

    def _picture(self, chart: dict) -> str:
        if not chart["picture"]:
            return "<p>No picture available</p>" if chart["delivered"] else ""
        if chart["id"] not in self.pictures:
            return '<p class="notice">Picture left out to keep the file small</p>'
        row = self.db.execute(select(Picture.content_type, Picture.image).where(
            Picture.chart_id == chart["id"]
        )).first()
        if not row or row.content_type not in ("image/png", "image/webp"):
            return "<p>No picture available</p>"
        encoded = base64.b64encode(row.image).decode("ascii")
        if self.mask.contains(encoded):
            return "<p>No picture available</p>"
        uri = html.escape(f"data:{row.content_type};base64,{encoded}", quote=True)
        title = chart["title"] or f"Chart for ask {chart['ask']}"
        return f'<img alt="{self.text(title)}" dir="auto" src="{uri}">'

    def _ask(self, chart: dict, passed: Optional[bool], tool_state: str) -> str:
        kind = chart["type"]["label"] if chart["type"] else (
            "No chart expected" if chart["no_chart_expected"] else "No chart"
        )
        parts = [f"Ask {chart['ask']}", kind, f"Score {_score(chart['score'])}"]
        if passed is not None:
            parts.append("Pass" if passed else "Fail")
        elif chart["state"] == "not_judged" and tool_state != "not_judged":
            parts.append(_STATES["not_judged"])
        return self.text(" · ".join(parts))

    def _notes(self, chart: dict, side: results.Side) -> str:
        notes = []
        if chart["says"] and chart["says"] != chart["failure"]:
            notes.append(("Main reason", chart["says"]))
        if side.faults:
            notes.append(("Faults", ", ".join(v for k, v in rules.FAULTS.items() if k in side.faults)))
        notes.append(("Found by measuring the picture", [
            mark["text"] for mark in chart["marks"] if mark.get("text")
        ]))
        notes.append(("Checked by code", [
            check["text"] for check in chart["checks"] if not check["ok"] and check["text"]
        ]))
        judge = chart["judge"]
        if judge:
            notes.extend([
                ("What was asked", judge["asked"]), ("What the chart shows", judge["shows"]),
            ])
            notes.extend((_JUDGE_ITEMS[item["key"]], item["reason"]) for item in judge["items"])
            notes.append(("Judge's notes", [fault for fault in judge["faults"] if fault]))

        lines = []
        for label, note in notes:
            if not note:
                continue
            title = f"<strong>{self.text(label)}</strong>"
            if isinstance(note, list):
                items = "".join(f'<li><bdi dir="auto">{self.text(item)}</bdi></li>' for item in note)
                lines.append(f'<div class="list"><p>{title}</p><ul>{items}</ul></div>')
            else:
                lines.append(f'<p>{title} <bdi dir="auto">{self.text(note)}</bdi></p>')
        return "".join(lines)

    def _tool(self, side: results.Side, detail: dict) -> Iterator[str]:
        charts = detail["charts"]
        label = self.text(side.tool["label"])
        yield f'<div class="tool"><h4 dir="auto">{label}</h4>'
        if not charts:
            yield f'<p>{self.text(detail["says"])}</p></div>'
            return
        main = next((c for c in charts if c["picture"]), charts[0])
        passed = {ask.ask: ask.passed for ask in side.asks}
        state = detail["state"]
        tag = self._tag(state, _STATES[state])
        summary = self._ask(main, passed.get(main["ask"]), state)
        if len(charts) > 1:
            summary_score = self.text(_score(detail["score"]))
            yield f'<p>{tag} Average score {summary_score}</p><p dir="auto">{summary}</p>'
            others = " &nbsp; ".join(
                self._ask(c, passed.get(c["ask"]), state) for c in charts if c is not main
            )
            yield f'<p class="meta" dir="auto">{others}</p>'
        else:
            yield f'<p>{tag} <bdi dir="auto">{summary}</bdi></p>'
        for chart in charts:
            if chart["site_shows"] or chart["site_note"]:
                ask = f"Ask {chart['ask']} · " if len(charts) > 1 else ""
                site = f"Site shows: {chart['site_shows']}" if chart["site_shows"] else ""
                note = " · ".join(filter(None, [site, chart["site_note"]]))
                yield f'<p class="meta" dir="auto">{ask}{self.text(note)}</p>'
        yield self._picture(main)
        yield self._notes(main, side)
        for chart in charts:
            for source, error in (
                ("Tool", chart["failure"]), ("Judge", (chart["judge"] or {}).get("error")),
            ):
                if error:
                    where = self.text(f"{source} · Ask {chart['ask']}")
                    yield (
                        f'<p class="notice"><strong>{where}</strong> '
                        f'<bdi dir="auto">{self.text(error)}</bdi></p>'
                    )
        yield "</div>"

    def _links(self, details: list[dict]) -> Iterator[str]:
        asks: dict[int, dict[str, str]] = defaultdict(dict)
        for detail in details:
            for chart in detail["charts"]:
                for key, label in (("chat_url", "Open in Insightor"), ("trace_url", "Open in Langfuse")):
                    if not chart[key]:
                        continue
                    try:
                        href = self.text(http_url(chart[key]))
                    except ValueError:
                        continue
                    asks[chart["ask"]][label] = (
                        f'<a href="{href}" target="_blank" rel="noopener noreferrer">{label}</a>'
                    )
        for ask, links in sorted(asks.items()):
            prefix = f"Ask {ask} · " if self.run.asks > 1 else ""
            yield f'<p>{prefix}{" · ".join(links.values())}</p>'

    def _question(self, n: int, q: results.Question) -> Iterator[str]:
        labels = self.questions.labels
        meta = q.metadata(labels)
        asked = (meta["asked_type"] or {}).get("label") or "not named"
        key = meta["result"].get("verdict") or meta["result"]["state"]
        yield (
            f'<article><h3><span dir="ltr">{self.text(n)}.</span>'
            f'<bdi dir="auto">{self.text(q.question)}</bdi></h3>'
            f'<div class="row"><span>Chart asked for: <bdi dir="auto">{self.text(asked)}</bdi></span>'
            f'{self._tag(key, self.labels[key])}</div>'
        )
        details = results.question_sides(
            self.db, self.project.slug, [self.run] * len(q.sides), q, labels,
        )
        yield from self._links(details)
        yield '<div class="tools">'
        for side, detail in zip(q.sides, details):
            yield from self._tool(side, detail)
        people = q.votes
        if people["agree"] or people["disagree"]:
            people = results.people(self.db, self.run, q.key, "")
        counts = self.text(f"{people['agree']} agree · {people['disagree']} disagree")
        yield f'</div><div class="list"><p><strong>Reviews</strong> · {counts}</p>'
        for review in people.get("all", []):
            name = self.text(review["user"]["name"])
            vote = "Agree" if review["agree"] else "Disagree"
            reason = self.text(review["reason"])
            yield (
                f'<p><strong dir="auto">{name}</strong> · {vote} '
                f'<bdi dir="auto">{reason}</bdi></p>'
            )
        yield "</div></article>"

    def stream(self) -> Iterator[str]:
        yield self._title()
        yield self._setup()
        if self.questions.rows:
            yield from self._results()
        yield '<section class="summary"><h2>Errors</h2>'
        if self.errors:
            yield from self._table(["Message", "Source", "Count", "Questions"], self._error_rows())
        else:
            yield "<p>No errors.</p>"
        yield "</section>"
        if self.questions.rows:
            yield "<section><h2>Questions</h2>"
            for n, q in enumerate(self.questions.rows, 1):
                yield from self._question(n, q)
            yield "</section>"
        yield f"</main><script>{_SCRIPT}</script></body></html>"


def export_report(db: Session, run: Run) -> Iterator[str]:
    """Yield a self-contained HTML document. Keep the session open while iterating."""
    yield from _Report(db, run).stream()
