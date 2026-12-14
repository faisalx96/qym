"""Single-attempt Python entry point. Only installed in the sandbox image."""

import asyncio
import contextlib
import inspect
import io
import json
import math
import os
import time
import traceback
from collections import Counter
from pathlib import Path
from types import SimpleNamespace

import httpx


async def sse(response):
    event, data = "message", []
    async for line in response.aiter_lines():
        if not line:
            if data:
                yield SimpleNamespace(event=event, data="\n".join(data))
            event, data = "message", []
        elif not line.startswith(":"):
            key, _, value = line.partition(":")
            value = value.removeprefix(" ")
            if key == "event":
                event = value or "message"
            if key == "data":
                data.append(value)


class Console(io.StringIO):
    def write(self, text):
        super().write(text[: max(0, 4096 - self.tell())])
        return len(text)


async def invoke(spec, name, args, stream=sse):
    scope = {"__name__": "evaluation", "sse": stream}
    exec(compile(spec[name], name + ".py", "exec"), scope)
    fn = scope[name]
    result = fn(**{key: args[key] for key in inspect.signature(fn).parameters})
    return await result if inspect.isawaitable(result) else result


async def evaluate(spec, row):
    console = Console()
    start = time.monotonic()
    stage = "task"
    reply = {}

    async def observe(response):
        async for event in sse(response):
            if row.get("preview") and len(reply.get("events", [])) < 20:
                reply.setdefault("events", []).append(
                    {"event": event.event[:80], "data": event.data[:500]}
                )
            yield event

    try:
        with contextlib.redirect_stdout(console), contextlib.redirect_stderr(console):
            args = {**row["inputs"], "config": spec["variables"]}
            if "cached" in row:
                value = row["cached"]
            else:
                value = await invoke(spec, "task", args, observe)
            if not isinstance(value, dict) or "output" not in value:
                value = {"output": value}
            output, meta = value["output"], value.get("metadata", {})
            if not isinstance(meta, dict):
                raise TypeError("metadata must be an object")
            reply.update(output=output, metadata=meta)
            stage = "score"
            scores = {}
            expected = row["expected"]
            for key in spec["metrics"]:
                if key == "exact":
                    score = float(output == expected)
                elif key == "contains":
                    score = float(
                        bool(str(expected).strip())
                        and str(expected).casefold() in str(output).casefold()
                    )
                elif key == "token_f1":
                    a, b = (Counter(str(s).casefold().split()) for s in (expected, output))
                    score = 2 * sum((a & b).values()) / max(1, sum(a.values()) + sum(b.values()))
                else:
                    score = await invoke(
                        spec, "score", dict(args, output=output, metadata=meta, expected=expected)
                    )
                    if isinstance(score, dict):
                        if not isinstance(score.get("metadata", {}), dict):
                            raise TypeError("Metric metadata must be an object")
                        reply["score_metadata"] = score.get("metadata", {})
                        score = score["score"]
                if (
                    not isinstance(score, (float, int))
                    or not math.isfinite(score)
                    or not 0 <= score <= 1
                ):
                    raise ValueError("Return a finite score between 0 and 1")
                scores[key] = float(score)
            reply["scores"] = scores
            if len(json.dumps(reply, allow_nan=False)) > 200000:
                raise ValueError("Item result exceeds 200 KB")
    except Exception as exc:
        events = reply.get("events", [])
        line = next(
            (
                f.lineno
                for f in reversed(traceback.extract_tb(exc.__traceback__))
                if f.filename == stage + ".py"
            ),
            None,
        )
        reply = {
            "events": events,
            "error": f"{stage}.py {line or ''} · {type(exc).__name__} · {exc}"[:2000],
        }
    return dict(
        reply, logs=console.getvalue(), latency_ms=round(1000 * (time.monotonic() - start), 2)
    )


async def main():
    url = os.environ["CALLBACK"]
    token = Path("/lease/token").read_text()
    headers = {"Authorization": "Bearer " + token}
    async with httpx.AsyncClient(
        timeout=30, trust_env=False, verify="/etc/ssl/certs/ca-certificates.crt"
    ) as client:
        payload = {"position": 0}
        while True:
            response = await client.post(url, headers=headers, json=payload)
            response.raise_for_status()
            work = response.json()
            if work.get("done"):
                return
            result = await evaluate(work["spec"], work["row"])
            payload = {"position": work["position"], "result": result}


if __name__ == "__main__":
    asyncio.run(main())
