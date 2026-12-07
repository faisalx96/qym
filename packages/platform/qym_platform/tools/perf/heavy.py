"""Heavy-run eval: seed absurdly large runs, time what the UI asks for, compare two builds.

The eval answers one question: how long does the platform take to answer the
requests a browser sends when a project holds very heavy runs (thousands of
items, dozens of metrics, deep nested JSON inputs and outputs, long judge
explanations, large spans), before and after a change.

Four subcommands::

    # 1. seed a running platform through the public ingest API (deterministic content)
    python -m qym_platform.tools.perf.heavy seed --base-url http://127.0.0.1:8810 --profile crazy --out m.json

    # 2. time the UI's requests against it (cold first call + warm iterations)
    python -m qym_platform.tools.perf.heavy measure --base-url http://127.0.0.1:8810 --manifest m.json --out r.json

    # 3. print a before/after table (speed-up per scenario, payload sizes, shape check)
    python -m qym_platform.tools.perf.heavy compare before.json after.json

    # 4. all of it for two source trees: fresh SQLite DB, seed, measure, compare
    python -m qym_platform.tools.perf.heavy ab --baseline ../qym-wt-perf-baseline --candidate . \
        --profile crazy --workdir /tmp/heavy

``ab`` boots ``uvicorn qym_platform.main:app`` from each tree with
``PYTHONPATH=<tree>/packages/sdk:<tree>/packages/platform``, so the baseline
can be any git worktree (for example one at ``origin/main``). Each side gets
its own database seeded with byte-identical content, so ingest time is part of
the comparison too.

Profiles (``--scale`` multiplies every item count):

- ``smoke``  a few small runs; checks the harness in seconds.
- ``heavy``  600-item run x 40 metrics, 40-run list, 40-span traces.
- ``crazy``  2,000-item run x 60 metrics with ~40 kB nested JSON per item,
  a 120-run x 60-metric list, a 6-pass repeat run, and traces of 60 spans
  with 10-200 kB attributes.
- ``wide``   a 5,000-item run x 30 metrics and a 600-run x 24-metric list.

Every response is fingerprinted (keys, list lengths, item counts) so a
"faster" build that silently returns less data shows up as a shape mismatch
in ``compare``. A value digest (every value, volatile keys left out) shows a
build that returns other data: run ``measure`` for both builds against copies
of one database (one manifest), and the ``values`` column must read
``same``. ``ab`` seeds each side its own database, with other ids and times,
so there the column reads ``-`` and only ``shape`` applies.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import json
import os
import random
import signal
import socket
import statistics
import subprocess
import sys
import time
import uuid
from dataclasses import asdict, dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Callable, Dict, List, Optional, Tuple

import httpx

# ──────────────────────────────────────────────────────────────────────────────
# Profiles
# ──────────────────────────────────────────────────────────────────────────────


@dataclass
class Profile:
    name: str
    # the one enormous classic run (the run page's worst case)
    huge_items: int
    huge_metrics: int
    item_json_kb: int  # target size of input + output + expected per item
    explanation_chars: int
    # a second big classic run (compare target)
    big_items: int
    # a repeat run
    repeat_items: int
    repeat_passes: int
    repeat_metrics: int
    # the traced run
    traced_items: int
    spans_per_item: int
    span_kb_min: int
    span_kb_max: int
    # the runs list
    list_runs: int
    list_metrics: int
    list_items: int


PROFILES: Dict[str, Profile] = {
    "smoke": Profile("smoke", 60, 8, 4, 200, 40, 20, 2, 4, 6, 8, 1, 8, 6, 8, 3),
    "heavy": Profile("heavy", 600, 40, 16, 600, 300, 150, 4, 16, 40, 40, 4, 60, 40, 40, 4),
    "crazy": Profile("crazy", 2000, 60, 40, 1200, 800, 300, 6, 30, 80, 60, 10, 200, 120, 60, 4),
    # Wide rather than deep: a 5,000-item run and a 600-run list with 24
    # metrics each (the UI stress set's shape).
    "wide": Profile("wide", 5000, 30, 8, 400, 200, 50, 3, 8, 20, 20, 4, 60, 600, 24, 4),
}


def scaled(profile: Profile, scale: float) -> Profile:
    p = Profile(**asdict(profile))
    if scale != 1.0:
        for name in ("huge_items", "big_items", "repeat_items", "traced_items", "list_runs"):
            setattr(p, name, max(2, int(round(getattr(p, name) * scale))))
    return p


# ──────────────────────────────────────────────────────────────────────────────
# Deterministic heavy content
# ──────────────────────────────────────────────────────────────────────────────

_WORDS = (
    "revenue quarterly forecast customer churn retention cohort analysis pipeline latency token "
    "embedding retrieval vector index shard replica schema migration rollback deploy canary "
    "approval compliance audit invoice ledger reconciliation discrepancy threshold anomaly"
).split()
_ARABIC = (
    "الإيرادات الربع السنوي توقعات العملاء الاحتفاظ تحليل المجموعة خط الأنابيب زمن الاستجابة "
    "الفهرس المتجه التدقيق الامتثال الفاتورة دفتر الأستاذ المطابقة الفروقات العتبة"
).split()


def _sentence(rng: random.Random, words: int) -> str:
    pool = _ARABIC if rng.random() < 0.25 else _WORDS
    return " ".join(rng.choice(pool) for _ in range(words))


def nested_json(rng: random.Random, budget_bytes: int, depth: int = 0) -> Any:
    """A nested dict/list tree of roughly ``budget_bytes`` serialized bytes."""
    if budget_bytes < 120 or depth >= 7:
        kind = rng.random()
        if kind < 0.6:
            return _sentence(rng, max(2, budget_bytes // 9))
        if kind < 0.8:
            return round(rng.uniform(-1e6, 1e6), 4)
        if kind < 0.9:
            return rng.random() < 0.5
        return None
    if rng.random() < 0.65:
        keys = rng.randint(3, 9)
        out: Dict[str, Any] = {}
        for k in range(keys):
            name = f"{rng.choice(_WORDS)}_{k}"
            out[name] = nested_json(rng, budget_bytes // keys, depth + 1)
        return out
    n = rng.randint(2, 12)
    return [nested_json(rng, budget_bytes // n, depth + 1) for _ in range(n)]


def chat_messages(rng: random.Random, budget_bytes: int) -> List[Dict[str, Any]]:
    """An LLM conversation (what agentic spans really carry)."""
    msgs: List[Dict[str, Any]] = [{"role": "system", "content": _sentence(rng, 60)}]
    used = 0
    turn = 0
    while used < budget_bytes:
        size = rng.randint(200, max(400, budget_bytes // 4))
        role = "user" if turn % 3 == 0 else ("assistant" if turn % 3 == 1 else "tool")
        msg: Dict[str, Any] = {"role": role, "content": _sentence(rng, size // 9)}
        if role == "assistant" and rng.random() < 0.5:
            msg["tool_calls"] = [{"id": f"call_{turn}", "type": "function", "function": {"name": rng.choice(_WORDS), "arguments": json.dumps(nested_json(rng, 600))}}]
        msgs.append(msg)
        used += size
        turn += 1
    return msgs


# ──────────────────────────────────────────────────────────────────────────────
# Seeding through the public API
# ──────────────────────────────────────────────────────────────────────────────

BASE_TIME = datetime(2026, 10, 1, 8, 0, tzinfo=timezone.utc)


def _iso(dt: datetime) -> str:
    return dt.isoformat().replace("+00:00", "Z")


class Seeder:
    def __init__(self, base_url: str, *, seed: int, slug: str, timeout: float = 600.0):
        self.base_url = base_url.rstrip("/")
        self.client = httpx.Client(base_url=self.base_url, timeout=timeout)
        self.seed = seed
        self.slug = slug
        self.token = ""
        self.project_id = ""
        self.events_sent = 0
        self.bytes_sent = 0
        self.ingest_seconds = 0.0

    def _call(self, method: str, path: str, **kw: Any) -> Any:
        # SQLite: a worker transaction can hold the write lock for many seconds
        # ("database is locked", a 500). Ingest is idempotent per event id.
        for attempt in range(8):
            resp = self.client.request(method, path, **kw)
            if resp.status_code in (500, 502, 503) and attempt < 7:
                time.sleep(min(0.5 * 2**attempt, 15.0))
                continue
            return resp
        return resp

    def project(self) -> None:
        resp = self._call("POST", "/v1/projects", json={"name": f"Heavy {self.slug}", "slug": self.slug})
        if resp.status_code == 409:
            resp = self._call("GET", f"/v1/projects/by-slug/{self.slug}")
        resp.raise_for_status()
        self.project_id = resp.json()["id"]
        resp = self._call("POST", f"/v1/projects/{self.project_id}/api-keys", json={"name": "heavy-eval"})
        resp.raise_for_status()
        self.token = resp.json()["token"]

    def create_run(self, body: Dict[str, Any]) -> str:
        resp = self._call("POST", "/v1/runs", json=body, headers={"Authorization": f"Bearer {self.token}"})
        resp.raise_for_status()
        return resp.json()["run_id"]

    def stream(self, run_id: str, seq_seed: int) -> "EventBatcher":
        return EventBatcher(self, run_id, random.Random(seq_seed))

    # ── run builders ─────────────────────────────────────────────────────────
    def metric_specs(self, metrics: List[str]) -> Dict[str, Any]:
        return {
            m: {
                "score_type": "percentage" if i % 4 else "boolean",
                "direction": "minimize" if i % 7 == 6 else "maximize",
                "pass_threshold": 0.7,
                "primary": i == 0,
                "schema_version": 2,
            }
            for i, m in enumerate(metrics)
        }

    def seed_run(
        self,
        *,
        name: str,
        task: str,
        model: str,
        items: int,
        metrics: int,
        passes: int,
        item_kb: int,
        explanation_chars: int,
        spans_per_item: int = 0,
        span_kb: Tuple[int, int] = (0, 0),
        started: datetime,
        rng_seed: int,
    ) -> str:
        rng = random.Random(rng_seed)
        metric_names = [f"{task}_{['faithfulness','relevance','correctness','toxicity','sql_exec','groundedness','coverage','latency_ok'][i % 8]}_{i:02d}" for i in range(metrics)]
        specs = self.metric_specs(metric_names)
        meta = {"run_name": name, "git_branch": "main", "git_commit": hashlib.sha1(name.encode()).hexdigest()[:7], "prompt_version": f"v{rng_seed % 9}", "notes": _sentence(rng, 40)}
        run_id = self.create_run(
            {
                "external_run_id": f"heavy-{self.slug}-{name}",
                "task": task,
                "dataset": f"{task}-set",
                "model": model,
                "metrics": metric_names,
                "metric_specs": specs,
                "run_metadata": meta,
                "run_config": {"samples": passes, "temperature": 0.2, "max_concurrency": 16, "nested": nested_json(rng, 2000)},
            }
        )
        s = self.stream(run_id, rng_seed)
        s.push(
            "run_started",
            {"task": task, "dataset": f"{task}-set", "model": model, "metrics": metric_names, "metric_specs": specs, "total_items": items, "started_at": _iso(started), "run_metadata": meta, "run_config": {"samples": passes}},
        )
        clock = started
        # item content is shared across passes (same dataset rows)
        for i in range(items):
            irng = random.Random(rng_seed * 100003 + i)
            item_id = f"item-{i:05d}"
            budget = item_kb * 1024
            inp = {"question": _sentence(irng, 30), "context": nested_json(irng, int(budget * 0.45)), "history": chat_messages(irng, int(budget * 0.1))}
            expected = {"answer": _sentence(irng, 40), "facts": nested_json(irng, int(budget * 0.1))}
            item_meta = {"domain": irng.choice(["finance", "support", "ops"]), "difficulty": irng.randint(1, 5), "tags": [irng.choice(_WORDS) for _ in range(5)], "source": nested_json(irng, 600)}
            for p in range(1, passes + 1):
                prng = random.Random(rng_seed * 7919 + i * 31 + p)
                trace_id = uuid.UUID(int=prng.getrandbits(128)).hex
                t0 = clock + timedelta(milliseconds=i * 37 + p * 1000)
                t0_ms = int(t0.timestamp() * 1000)
                base = {"item_id": item_id, "index": i, "pass_number": p}
                if p == 1 or passes > 1:
                    s.push("item_started", {**base, "input": inp, "expected": expected, "item_metadata": item_meta})
                s.push("item_attempt_started", {**base, "attempt_number": 1, "trace_id": trace_id, "task_started_at_ms": t0_ms})
                latency = prng.uniform(300, 30000)
                if spans_per_item:
                    self._spans(s, prng, trace_id=trace_id, t0=t0, count=spans_per_item, kb=span_kb, latency_ms=latency)
                output = {"answer": _sentence(prng, 60), "reasoning": _sentence(prng, 120), "structured": nested_json(prng, int(budget * 0.35))}
                failed = prng.random() < 0.03
                err = f"TimeoutError: upstream model did not answer in 30s ({_sentence(prng, 8)})" if failed else None
                s.push("item_attempt_finished", {**base, "attempt_number": 1, "status": "failed" if failed else "completed", "trace_id": trace_id, "latency_ms": latency, "task_started_at_ms": t0_ms, "output": None if failed else output, "error": err, "is_last_attempt": True})
                if not failed:
                    for mi, m in enumerate(metric_names):
                        score = prng.random()
                        if specs[m]["score_type"] == "boolean":
                            score = 1.0 if score > 0.3 else 0.0
                        s.push(
                            "metric_scored",
                            {
                                "item_id": item_id,
                                "pass_number": p,
                                "metric_name": m,
                                "score_numeric": score,
                                "score_raw": score,
                                "explanation": _sentence(prng, max(5, explanation_chars // 9)),
                                "meta": {"raw": score, "judge": {"model": "judge-xl", "tokens": prng.randint(100, 9000), "rubric": [_sentence(prng, 12) for _ in range(3)]}},
                            },
                        )
                    s.push("item_completed", {**base, "is_final_pass": p == passes, "output": output, "item_metadata": item_meta, "task_metadata": {"tokens_in": prng.randint(1000, 90000), "tokens_out": prng.randint(100, 4000)}, "latency_ms": latency, "trace_id": trace_id, "task_started_at_ms": t0_ms, "retry_count": 0})
                else:
                    s.push("item_failed", {**base, "error": err, "latency_ms": latency, "trace_id": trace_id, "task_started_at_ms": t0_ms, "retry_count": 0})
                s.maybe_flush()
        if passes > 1:
            for p in range(1, passes + 1):
                s.push("pass_completed", {"pass_number": p, "samples": passes, "metrics": {}})
        s.push("run_completed", {"ended_at": _iso(clock + timedelta(hours=2)), "summary": {}, "final_status": "COMPLETED"})
        s.flush()
        return run_id

    def _spans(self, s: "EventBatcher", rng: random.Random, *, trace_id: str, t0: datetime, count: int, kb: Tuple[int, int], latency_ms: float) -> None:
        start_ns = int(t0.timestamp() * 1e9)
        step = int(latency_ms * 1e6 / max(1, count))
        root = rng.getrandbits(64).to_bytes(8, "big").hex()
        parents = [root]
        for k in range(count):
            span_id = root if k == 0 else rng.getrandbits(64).to_bytes(8, "big").hex()
            parent = None if k == 0 else rng.choice(parents[-4:])
            kind = "agent" if k == 0 else rng.choice(["llm", "llm", "tool", "retriever", "chain"])
            size = rng.randint(kb[0], kb[1]) * 1024 if kb[1] else 0
            attrs: Dict[str, Any] = {"qym.span.kind": kind, "gen_ai.request.model": "gpt-big", "gen_ai.usage.input_tokens": rng.randint(100, 120000), "gen_ai.usage.output_tokens": rng.randint(10, 4000)}
            if kind == "llm":
                attrs["input.value"] = json.dumps(chat_messages(rng, int(size * 0.7)))
                attrs["output.value"] = json.dumps({"content": _sentence(rng, max(10, int(size * 0.3) // 9))})
            else:
                attrs["input.value"] = json.dumps(nested_json(rng, int(size * 0.5)))
                attrs["output.value"] = json.dumps(nested_json(rng, int(size * 0.5)))
            st = start_ns + k * step
            s.push(
                "span_completed",
                {"trace_id": trace_id, "span_id": span_id, "parent_span_id": parent, "name": f"{kind}.{rng.choice(_WORDS)}", "kind": kind, "start_time_ns": st, "end_time_ns": st + step, "duration_ms": step / 1e6, "status": "OK" if rng.random() > 0.05 else "ERROR", "attributes": attrs, "events": [], "links": []},
            )
            parents.append(span_id)


class EventBatcher:
    MAX_EVENTS = 200
    MAX_BYTES = 4 * 1024 * 1024

    def __init__(self, seeder: Seeder, run_id: str, rng: random.Random):
        self.seeder = seeder
        self.run_id = run_id
        self.rng = rng
        self.seq = 0
        self.lines: List[str] = []
        self.size = 0

    def push(self, type_: str, payload: Dict[str, Any]) -> None:
        self.seq += 1
        line = json.dumps(
            {
                "schema_version": 1,
                "event_id": str(uuid.UUID(int=self.rng.getrandbits(128))),
                "sequence": self.seq,
                "sent_at": _iso(BASE_TIME + timedelta(seconds=self.seq)),
                "type": type_,
                "run_id": self.run_id,
                "payload": payload,
            },
            separators=(",", ":"),
        )
        self.lines.append(line)
        self.size += len(line)
        if len(self.lines) >= self.MAX_EVENTS or self.size >= self.MAX_BYTES:
            self.flush()

    def maybe_flush(self) -> None:
        if self.size >= self.MAX_BYTES // 2:
            self.flush()

    def flush(self) -> None:
        if not self.lines:
            return
        body = ("\n".join(self.lines) + "\n").encode()
        started = time.perf_counter()
        resp = self.seeder._call(
            "POST",
            f"/v1/runs/{self.run_id}/events",
            content=body,
            headers={"Authorization": f"Bearer {self.seeder.token}", "Content-Type": "application/x-ndjson"},
        )
        self.seeder.ingest_seconds += time.perf_counter() - started
        if resp.status_code >= 400:
            raise RuntimeError(f"ingest {resp.status_code}: {resp.text[:500]}")
        data = resp.json()
        if data.get("rejected"):
            raise RuntimeError(f"events rejected: {json.dumps(data.get('rejected_events'))[:800]}")
        self.seeder.events_sent += len(self.lines)
        self.seeder.bytes_sent += len(body)
        self.lines = []
        self.size = 0


def seed(base_url: str, profile: Profile, *, seed_value: int = 7, slug: str = "heavy", log: Callable[[str], None] = print) -> Dict[str, Any]:
    sd = Seeder(base_url, seed=seed_value, slug=slug)
    sd.project()
    t_all = time.perf_counter()
    manifest: Dict[str, Any] = {"profile": asdict(profile), "slug": slug, "seed": seed_value, "runs": {}}

    def timed(label: str, fn: Callable[[], str]) -> str:
        before_ev, before_b, before_s = sd.events_sent, sd.bytes_sent, time.perf_counter()
        run_id = fn()
        secs = time.perf_counter() - before_s
        manifest["runs"][label] = {"run_id": run_id, "events": sd.events_sent - before_ev, "bytes": sd.bytes_sent - before_b, "seconds": round(secs, 2)}
        log(f"  seeded {label:<8} {run_id}  {sd.events_sent - before_ev:>8,} events  {(sd.bytes_sent - before_b) / 1e6:8.1f} MB  {secs:7.1f}s")
        return run_id

    p = profile
    # The runs list first, so the heavy runs are the newest rows (the list's first page).
    list_ids: List[str] = []
    t_list = time.perf_counter()
    b0, e0 = sd.bytes_sent, sd.events_sent
    for r in range(p.list_runs):
        list_ids.append(
            sd.seed_run(
                name=f"list-{r:04d}", task=["text2sql", "rag-qa", "summarize", "agentic"][r % 4], model=["gpt-big", "claude-xl", "qwen-max"][r % 3],
                items=p.list_items, metrics=p.list_metrics, passes=4 if r % 10 == 0 else 1, item_kb=2, explanation_chars=200,
                started=BASE_TIME - timedelta(days=60) + timedelta(hours=r * 6), rng_seed=seed_value * 1000 + r,
            )
        )
    manifest["runs"]["list"] = {"count": len(list_ids), "events": sd.events_sent - e0, "bytes": sd.bytes_sent - b0, "seconds": round(time.perf_counter() - t_list, 2), "first": list_ids[:3]}
    log(f"  seeded list     {len(list_ids)} runs  {sd.events_sent - e0:>8,} events  {(sd.bytes_sent - b0) / 1e6:8.1f} MB  {time.perf_counter() - t_list:7.1f}s")
    timed("repeat", lambda: sd.seed_run(name="repeat", task="rag-qa", model="claude-xl", items=p.repeat_items, metrics=p.repeat_metrics, passes=p.repeat_passes, item_kb=max(2, p.item_json_kb // 4), explanation_chars=p.explanation_chars // 2, started=BASE_TIME - timedelta(days=3), rng_seed=seed_value + 11))
    timed("traced", lambda: sd.seed_run(name="traced", task="agentic", model="gpt-big", items=p.traced_items, metrics=8, passes=1, item_kb=max(2, p.item_json_kb // 4), explanation_chars=400, spans_per_item=p.spans_per_item, span_kb=(p.span_kb_min, p.span_kb_max), started=BASE_TIME - timedelta(days=2), rng_seed=seed_value + 13))
    timed("big", lambda: sd.seed_run(name="big", task="text2sql", model="qwen-max", items=p.big_items, metrics=p.huge_metrics, passes=1, item_kb=p.item_json_kb, explanation_chars=p.explanation_chars, spans_per_item=2, span_kb=(1, 4), started=BASE_TIME - timedelta(days=1), rng_seed=seed_value + 17))
    timed("huge", lambda: sd.seed_run(name="huge", task="text2sql", model="gpt-big", items=p.huge_items, metrics=p.huge_metrics, passes=1, item_kb=p.item_json_kb, explanation_chars=p.explanation_chars, spans_per_item=2, span_kb=(1, 4), started=BASE_TIME, rng_seed=seed_value + 19))
    manifest["ingest"] = {
        "events": sd.events_sent,
        "bytes": sd.bytes_sent,
        "seconds_total": round(time.perf_counter() - t_all, 2),
        "seconds_in_ingest_posts": round(sd.ingest_seconds, 2),
        "mb_per_second": round(sd.bytes_sent / 1e6 / max(sd.ingest_seconds, 1e-9), 2),
        "events_per_second": round(sd.events_sent / max(sd.ingest_seconds, 1e-9), 1),
    }
    # item ids the scenarios use
    manifest["huge_item_ids"] = [f"item-{i:05d}" for i in range(0, min(p.huge_items, 50))]
    manifest["repeat_item_ids"] = [f"item-{i:05d}" for i in range(0, min(p.repeat_items, 50))]
    manifest["traced_item_id"] = "item-00000"
    manifest["huge_metric"] = "text2sql_faithfulness_00"
    manifest["repeat_metric"] = "rag-qa_faithfulness_00"
    return manifest


# ──────────────────────────────────────────────────────────────────────────────
# Measuring
# ──────────────────────────────────────────────────────────────────────────────


def fingerprint(value: Any, depth: int = 0) -> Any:
    """Keys and list lengths, two levels deep plus well-known collections: a shape, not the data."""
    if isinstance(value, dict):
        if depth >= 3 or (value and all(_ID_KEY.match(str(k)) for k in value)):
            # id-keyed maps (owners, items by id) differ in keys run to run: keep the count only
            return f"dict[{len(value)}]"
        return {k: fingerprint(v, depth + 1) for k, v in sorted(value.items()) if k not in _VOLATILE_KEYS}
    if isinstance(value, list):
        head = fingerprint(value[0], depth + 1) if value and depth < 3 else None
        return {"__len__": len(value), "__item__": head}
    return type(value).__name__


import re

_ID_KEY = re.compile(r"^(item-\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{16,})$")
_VOLATILE_KEYS = {"generated_at", "server_time", "last_updated", "live_revision", "etag", "elapsed_ms", "cache", "timing"}


def _without_volatile(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _without_volatile(v) for k, v in value.items() if k not in _VOLATILE_KEYS}
    if isinstance(value, list):
        return [_without_volatile(v) for v in value]
    return value


def value_digest(value: Any) -> str:
    """Every value of a parsed response, keys sorted, volatile keys left out.

    Byte digests differ for the same data (key order, number formatting);
    this one differs only when the data does.
    """
    canonical = json.dumps(_without_volatile(value), sort_keys=True, ensure_ascii=False)
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]


def _scenarios(m: Dict[str, Any]) -> List[Tuple[str, str, str, Optional[Dict[str, Any]]]]:
    r = m["runs"]
    huge, big, repeat, traced = r["huge"]["run_id"], r["big"]["run_id"], r["repeat"]["run_id"], r["traced"]["run_id"]
    slug = m["slug"]
    core = "scores,reasons,categories,traces,review"
    out: List[Tuple[str, str, str, Optional[Dict[str, Any]]]] = [
        # Runs page
        ("runs_list", "POST", "/api/dashboard/runs", {"project_slug": slug, "filters": {}, "sort": "time-desc", "limit": 50, "offset": 0, "ids": [], "include_overview": False}),
        ("runs_overview", "POST", "/api/dashboard/overview", {"project_slug": slug, "filters": {}}),
        ("runs_list_legacy", "GET", f"/api/runs?limit=100&offset=0&project_slug={slug}", None),
        # Run page of the huge run, in the order the UI asks
        ("huge_summary", "GET", f"/api/runs/{huge}?view=summary", None),
        ("huge_core_rows", "GET", f"/api/runs/{huge}?view=compact&fields={core}", None),
        ("huge_text_rows", "GET", f"/api/runs/{huge}?view=compact&fields=text", None),
        ("huge_compact_full", "GET", f"/api/runs/{huge}?view=compact", None),
        ("huge_step_latency", "GET", f"/api/runs/step-latency?run_ids={huge}&rollup=site", None),
        ("huge_items_details", "POST", f"/api/runs/{huge}/items/details", {"item_ids": m["huge_item_ids"]}),
        ("huge_items_reasons", "POST", f"/api/runs/{huge}/items/reasons", {"item_ids": m["huge_item_ids"], "metric": m["huge_metric"]}),
        ("huge_live_status", "GET", f"/api/runs/{huge}/live-status", None),
        # Repeat run
        ("repeat_summary", "GET", f"/api/runs/{repeat}?view=summary", None),
        ("repeat_core_rows", "GET", f"/api/runs/{repeat}?view=compact&fields={core}", None),
        ("repeat_passes", "GET", f"/api/runs/{repeat}/passes", None),
        ("repeat_group_metrics", "GET", f"/api/runs/{repeat}/group-metrics?metric={m['repeat_metric']}&threshold=0.8", None),
        ("repeat_items_details", "POST", f"/api/runs/{repeat}/items/details", {"item_ids": m["repeat_item_ids"]}),
        # Traces
        ("traced_spans_page", "GET", f"/api/runs/{traced}/spans", None),
        ("traced_item_trace", "GET", f"/api/runs/{traced}/items/{m['traced_item_id']}/trace", None),
        ("traced_core_rows", "GET", f"/api/runs/{traced}?view=compact&fields={core}", None),
        ("traced_step_latency", "GET", f"/api/runs/step-latency?run_ids={traced}&rollup=site", None),
        # Compare page
        ("compare_huge_big", "GET", f"/api/compare?files={huge}&files={big}&view=compact", None),
    ]
    return out


def _one(client: httpx.Client, method: str, path: str, body: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    started = time.perf_counter()
    first_byte: Optional[float] = None
    chunks: List[bytes] = []
    wire = 0
    with client.stream(method, path, json=body) as resp:
        for chunk in resp.iter_raw():
            if first_byte is None:
                first_byte = time.perf_counter()
            wire += len(chunk)
            chunks.append(chunk)
        status = resp.status_code
        encoding = resp.headers.get("content-encoding", "")
    total = time.perf_counter() - started
    raw = b"".join(chunks)
    if encoding == "gzip":
        raw = gzip.decompress(raw)
    return {
        "wall_ms": total * 1000.0,
        "ttfb_ms": ((first_byte or time.perf_counter()) - started) * 1000.0,
        "status": status,
        "bytes": len(raw),
        "wire_bytes": wire,
        "body": raw,
    }


def measure(base_url: str, manifest: Dict[str, Any], *, iterations: int = 5, only: Optional[List[str]] = None, timeout: float = 900.0, log: Callable[[str], None] = print) -> Dict[str, Any]:
    # Accept-Encoding: gzip like a browser, so payload compression counts.
    client = httpx.Client(base_url=base_url.rstrip("/"), timeout=timeout, headers={"Accept-Encoding": "gzip"})
    results: Dict[str, Any] = {}
    for name, method, path, body in _scenarios(manifest):
        if only and name not in only:
            continue
        try:
            cold = _one(client, method, path, body)
        except httpx.HTTPError as exc:
            results[name] = {"error": f"{type(exc).__name__}: {exc}"}
            log(f"  {name:<24} ERROR {exc}")
            continue
        shape: Any = None
        values: Optional[str] = None
        digest = hashlib.sha256(cold["body"]).hexdigest()[:16]
        try:
            parsed = json.loads(cold["body"])
            shape = fingerprint(parsed)
            values = value_digest(parsed)
        except ValueError:
            shape = "non-json"
        warm: List[Dict[str, Any]] = []
        # Slow scenarios get fewer warm runs so a baseline finishes in reasonable time.
        n = iterations if cold["wall_ms"] < 5000 else max(1, iterations // 3)
        for _ in range(n):
            warm.append(_one(client, method, path, body))
        walls = sorted(w["wall_ms"] for w in warm)
        results[name] = {
            "method": method,
            "path": path,
            "status": cold["status"],
            "cold_ms": round(cold["wall_ms"], 1),
            "cold_ttfb_ms": round(cold["ttfb_ms"], 1),
            "warm_p50_ms": round(statistics.median(walls), 1),
            "warm_min_ms": round(walls[0], 1),
            "warm_max_ms": round(walls[-1], 1),
            "bytes": cold["bytes"],
            "wire_bytes": cold["wire_bytes"],
            "sha": digest,
            "shape": shape,
            "values": values,
            "iterations": n,
        }
        log(f"  {name:<24} {cold['status']}  cold {cold['wall_ms']:9.1f} ms  warm p50 {statistics.median(walls):9.1f} ms  {cold['bytes'] / 1e6:8.2f} MB  (wire {cold['wire_bytes'] / 1e6:.2f} MB)")
    client.close()
    return results


# ──────────────────────────────────────────────────────────────────────────────
# Comparing
# ──────────────────────────────────────────────────────────────────────────────


def _fmt_ms(v: Optional[float]) -> str:
    if v is None:
        return "-"
    return f"{v / 1000:.2f} s" if v >= 1000 else f"{v:.0f} ms"


def _fmt_b(v: Optional[float]) -> str:
    if v is None:
        return "-"
    if v >= 1e6:
        return f"{v / 1e6:.1f} MB"
    return f"{v / 1e3:.0f} kB"


def _shape_diff(a: Any, b: Any, path: str = "") -> List[str]:
    if type(a) is not type(b):
        return [f"{path or '/'}: {str(a)[:40]} -> {str(b)[:40]}"]
    if isinstance(a, dict):
        out: List[str] = []
        for k in sorted(set(a) | set(b)):
            if k not in a:
                out.append(f"{path}/{k}: added")
            elif k not in b:
                out.append(f"{path}/{k}: removed")
            else:
                out.extend(_shape_diff(a[k], b[k], f"{path}/{k}"))
        return out
    return [] if a == b else [f"{path or '/'}: {a} -> {b}"]


def compare(before: Dict[str, Any], after: Dict[str, Any]) -> str:
    bm, am = before.get("measure", before), after.get("measure", after)
    lines = [
        "| scenario | before cold | after cold | before warm | after warm | speed-up (warm) | before size | after size | after wire | shape | values |",
        "|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---|",
    ]
    ratios: List[float] = []
    notes: List[str] = []
    value_diffs: List[str] = []
    # One manifest (the same run ids): both sides read one database.
    same_db = bool(before.get("manifest")) and before.get("manifest") == after.get("manifest")
    for name in bm:
        b, a = bm[name], am.get(name)
        if not a or "error" in b or "error" in a:
            lines.append(f"| {name} | {b.get('error', '')[:30]} | {(a or {}).get('error', 'missing')[:30]} | | | | | | | | |")
            continue
        ratio = b["warm_p50_ms"] / max(a["warm_p50_ms"], 0.1)
        ratios.append(ratio)
        diff = _shape_diff(b.get("shape"), a.get("shape"))
        shape = "same" if not diff else f"DIFF ({len(diff)})"
        if diff:
            notes.append(f"- {name}: " + "; ".join(diff[:6]))
        status = "" if a["status"] == b["status"] else f" status {b['status']}->{a['status']}"
        # Same data in both? Only meaningful when both sides served one database.
        if not (same_db and b.get("values") and a.get("values")):
            values = "-"
        else:
            values = "same" if b["values"] == a["values"] else "DIFF"
            if values == "DIFF":
                value_diffs.append(name)
        lines.append(
            f"| {name} | {_fmt_ms(b['cold_ms'])} | {_fmt_ms(a['cold_ms'])} | {_fmt_ms(b['warm_p50_ms'])} | {_fmt_ms(a['warm_p50_ms'])} | **{ratio:.1f}x** | {_fmt_b(b['bytes'])} | {_fmt_b(a['bytes'])} | {_fmt_b(a.get('wire_bytes'))} | {shape}{status} | {values} |"
        )
    if ratios:
        geo = statistics.geometric_mean(ratios)
        tb = sum(bm[n]["warm_p50_ms"] for n in bm if n in am and "error" not in bm[n] and "error" not in am[n])
        ta = sum(am[n]["warm_p50_ms"] for n in bm if n in am and "error" not in bm[n] and "error" not in am[n])
        lines.append("")
        lines.append(f"Geometric-mean speed-up: **{geo:.1f}x**. Sum of warm p50s: {_fmt_ms(tb)} -> {_fmt_ms(ta)} (**{tb / max(ta, 0.1):.1f}x**).")
    bi, ai = before.get("ingest"), after.get("ingest")
    if bi and ai:
        lines.append(f"Ingest: {bi['events_per_second']:,} -> {ai['events_per_second']:,} events/s; {bi['mb_per_second']} -> {ai['mb_per_second']} MB/s ({bi['seconds_in_ingest_posts']} s -> {ai['seconds_in_ingest_posts']} s in POSTs).")
    if value_diffs:
        lines.append("")
        lines.append(
            "Different data from one database (a change returned other values): "
            + ", ".join(value_diffs)
        )
    if notes:
        lines.append("")
        lines.append("Shape differences (check these are intended):")
        lines.extend(notes)
    return "\n".join(lines)


# ──────────────────────────────────────────────────────────────────────────────
# A/B driver
# ──────────────────────────────────────────────────────────────────────────────


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


class Server:
    def __init__(self, tree: Path, db_url: str, port: int, log_path: Path, extra_env: Optional[Dict[str, str]] = None):
        self.tree = tree
        self.db_url = db_url
        self.port = port
        self.log_path = log_path
        self.extra_env = extra_env or {}
        self.proc: Optional[subprocess.Popen] = None

    @property
    def env(self) -> Dict[str, str]:
        env = {k: v for k, v in os.environ.items() if not k.startswith("QYM_")}
        env.update(
            {
                "PYTHONPATH": f"{self.tree}/packages/sdk:{self.tree}/packages/platform",
                "QYM_DATABASE_URL": self.db_url,
                "QYM_AUTH_MODE": "none",
                "QYM_ENVIRONMENT": "test",
                "QYM_ROLE": "all",
                "QYM_LOG_LEVEL": "WARNING",
            }
        )
        env.update(self.extra_env)
        return env

    def create_schema(self) -> None:
        if self.db_url.startswith("sqlite"):
            subprocess.run([sys.executable, str(self.tree / "frontend/scripts/dev_db.py"), self.db_url], env=self.env, check=True, cwd=self.tree, stdout=subprocess.DEVNULL)
        else:
            subprocess.run([sys.executable, "-m", "alembic", "-c", "packages/platform/qym_platform/migrations/alembic.ini", "upgrade", "head"], env=self.env, check=True, cwd=self.tree)

    def start(self) -> None:
        self.log = open(self.log_path, "ab")
        self.proc = subprocess.Popen(
            [sys.executable, "-m", "uvicorn", "qym_platform.main:app", "--host", "127.0.0.1", "--port", str(self.port), "--log-level", "warning"],
            env=self.env, cwd=self.tree, stdout=self.log, stderr=subprocess.STDOUT, start_new_session=True,
        )
        deadline = time.time() + 120
        while time.time() < deadline:
            if self.proc.poll() is not None:
                raise RuntimeError(f"server exited, see {self.log_path}")
            try:
                if httpx.get(f"http://127.0.0.1:{self.port}/healthz", timeout=2).status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.5)
        raise RuntimeError(f"server did not start, see {self.log_path}")

    def rss_mb(self) -> Optional[float]:
        if not self.proc:
            return None
        try:
            out = subprocess.run(["ps", "-o", "rss=", "-p", str(self.proc.pid)], capture_output=True, text=True).stdout.strip()
            return round(int(out) / 1024, 1) if out else None
        except (OSError, ValueError):
            return None

    def stop(self) -> None:
        if self.proc and self.proc.poll() is None:
            os.killpg(self.proc.pid, signal.SIGTERM)
            try:
                self.proc.wait(20)
            except subprocess.TimeoutExpired:
                os.killpg(self.proc.pid, signal.SIGKILL)
        if getattr(self, "log", None):
            self.log.close()


def settle(base_url: str, slug: str, *, timeout: float = 900.0) -> float:
    """Wait until the background summary worker stops changing the runs list (a drained queue)."""
    started = time.perf_counter()
    last = None
    stable = 0
    while time.perf_counter() - started < timeout:
        try:
            resp = httpx.post(f"{base_url}/api/dashboard/runs", json={"project_slug": slug, "filters": {}, "sort": "time-desc", "limit": 500, "offset": 0, "ids": [], "include_overview": True}, timeout=600)
            sig = hashlib.sha256(resp.content).hexdigest()
        except httpx.HTTPError:
            sig = None
        stable = stable + 1 if sig is not None and sig == last else 0
        last = sig
        if stable >= 2:
            break
        time.sleep(3)
    return round(time.perf_counter() - started, 1)


def run_side(label: str, tree: Path, profile: Profile, workdir: Path, *, seed_value: int, iterations: int, only: Optional[List[str]], db_url: Optional[str], extra_env: Optional[Dict[str, str]] = None) -> Dict[str, Any]:
    workdir.mkdir(parents=True, exist_ok=True)
    port = _free_port()
    if db_url is None:
        db_file = workdir / f"{label}.db"
        for suffix in ("", "-wal", "-shm", "-journal"):
            Path(str(db_file) + suffix).unlink(missing_ok=True)
        db_url = f"sqlite:///{db_file}"
    srv = Server(tree, db_url, port, workdir / f"{label}.server.log", extra_env)
    print(f"[{label}] tree={tree} db={db_url} port={port}")
    srv.create_schema()
    srv.start()
    base = f"http://127.0.0.1:{port}"
    try:
        manifest = seed(base, profile, seed_value=seed_value, log=lambda s: print(f"[{label}]{s}"))
        print(f"[{label}] ingest {manifest['ingest']}")
        settle_s = settle(base, manifest["slug"])
        print(f"[{label}] background work settled in {settle_s}s; rss {srv.rss_mb()} MB")
        rss_before = srv.rss_mb()
        results = measure(base, manifest, iterations=iterations, only=only, log=lambda s: print(f"[{label}]{s}"))
        out = {
            "label": label,
            "tree": str(tree),
            "git": subprocess.run(["git", "-C", str(tree), "rev-parse", "--short", "HEAD"], capture_output=True, text=True).stdout.strip(),
            "dirty": bool(subprocess.run(["git", "-C", str(tree), "status", "--porcelain", "packages/platform"], capture_output=True, text=True).stdout.strip()),
            "profile": asdict(profile),
            "ingest": manifest["ingest"],
            "settle_seconds": settle_s,
            "rss_mb_before_measure": rss_before,
            "rss_mb_after_measure": srv.rss_mb(),
            "measure": results,
            "manifest": manifest,
        }
        if db_url.startswith("sqlite"):
            out["db_mb"] = round(Path(db_url.split("///", 1)[1]).stat().st_size / 1e6, 1)
        return out
    finally:
        srv.stop()


def main(argv: Optional[List[str]] = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = ap.add_subparsers(dest="cmd", required=True)

    def common(p: argparse.ArgumentParser) -> None:
        p.add_argument("--profile", default="heavy", choices=sorted(PROFILES))
        p.add_argument("--scale", type=float, default=1.0)
        p.add_argument("--seed", type=int, default=7)

    p_seed = sub.add_parser("seed", help="seed a running platform")
    p_seed.add_argument("--base-url", required=True)
    p_seed.add_argument("--slug", default="heavy")
    p_seed.add_argument("--out", required=True)
    common(p_seed)

    p_meas = sub.add_parser("measure", help="time the UI requests against a seeded platform")
    p_meas.add_argument("--base-url", required=True)
    p_meas.add_argument("--manifest", required=True)
    p_meas.add_argument("--out", required=True)
    p_meas.add_argument("--iterations", type=int, default=5)
    p_meas.add_argument("--only", default="", help="comma-separated scenario names")

    p_cmp = sub.add_parser("compare", help="before/after table")
    p_cmp.add_argument("before")
    p_cmp.add_argument("after")

    p_ab = sub.add_parser("ab", help="seed + measure two source trees and compare")
    p_ab.add_argument("--baseline", required=True, type=Path)
    p_ab.add_argument("--candidate", required=True, type=Path)
    p_ab.add_argument("--workdir", required=True, type=Path)
    p_ab.add_argument("--iterations", type=int, default=5)
    p_ab.add_argument("--only", default="")
    p_ab.add_argument("--skip-baseline", action="store_true", help="reuse <workdir>/baseline.json")
    p_ab.add_argument("--baseline-db-url", default=None, help="Postgres URL for the baseline side (default: fresh SQLite)")
    p_ab.add_argument("--candidate-db-url", default=None)
    common(p_ab)

    args = ap.parse_args(argv)
    if args.cmd == "seed":
        manifest = seed(args.base_url, scaled(PROFILES[args.profile], args.scale), seed_value=args.seed, slug=args.slug)
        Path(args.out).write_text(json.dumps(manifest, indent=2))
        print(json.dumps(manifest["ingest"], indent=2))
        return 0
    if args.cmd == "measure":
        manifest = json.loads(Path(args.manifest).read_text())
        res = measure(args.base_url, manifest, iterations=args.iterations, only=[s for s in args.only.split(",") if s] or None)
        Path(args.out).write_text(json.dumps({"measure": res, "ingest": manifest.get("ingest"), "manifest": manifest}, indent=2))
        return 0
    if args.cmd == "compare":
        print(compare(json.loads(Path(args.before).read_text()), json.loads(Path(args.after).read_text())))
        return 0
    if args.cmd == "ab":
        profile = scaled(PROFILES[args.profile], args.scale)
        only = [s for s in args.only.split(",") if s] or None
        args.workdir.mkdir(parents=True, exist_ok=True)
        bpath = args.workdir / "baseline.json"
        if args.skip_baseline and bpath.exists():
            before = json.loads(bpath.read_text())
        else:
            before = run_side("baseline", args.baseline.resolve(), profile, args.workdir, seed_value=args.seed, iterations=args.iterations, only=only, db_url=args.baseline_db_url)
            bpath.write_text(json.dumps(before, indent=2))
        after = run_side("candidate", args.candidate.resolve(), profile, args.workdir, seed_value=args.seed, iterations=args.iterations, only=only, db_url=args.candidate_db_url)
        (args.workdir / "candidate.json").write_text(json.dumps(after, indent=2))
        report = compare(before, after)
        (args.workdir / "report.md").write_text(report + "\n")
        print()
        print(report)
        return 0
    return 2


if __name__ == "__main__":
    sys.exit(main())
