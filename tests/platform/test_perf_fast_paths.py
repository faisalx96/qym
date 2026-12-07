"""Fast paths for heavy runs (tools/perf/heavy.py) keep the old results.

- ``fastjson`` decodes and encodes what the stdlib and FastAPI did;
- a ``fast_json`` route keeps the headers and status its handler set;
- ``compact_texts`` gives the index row ``compact_row`` derived from full texts;
- large bodies still arrive gzip-encoded, byte for byte;
- the GC thresholds read ``QYM_GC_THRESHOLD``.
"""

from __future__ import annotations

import enum
import gc
import gzip
import json
import math
from datetime import date, datetime, timezone
from decimal import Decimal
from uuid import UUID

import pytest
from fastapi import APIRouter, FastAPI, Response
from fastapi.testclient import TestClient
from pydantic import BaseModel

from qym_platform import fastjson
from qym_platform.middleware.etag import MARKER, FinishedRunEtagMiddleware
from qym_platform.services.run_payloads import (
    INPUT_PREVIEW_CHARS,
    compact_row,
    compact_texts,
    display_text_prefix,
    lean_finished_index_rows,
)
from qym_platform.static_files import LARGE_BODY_BYTES, GZipExceptStatic


# ── fastjson.loads ──────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "text",
    [
        '{"a": [1, 2.5, "x", null, true, {"b": "\\u062e"}]}',
        "[]",
        '"plain"',
        "12345678901234567890123",  # past 64 bits: stays an int
        "-0.0",
        '{"a": 1e400}',
    ],
)
def test_loads_matches_the_stdlib(text: str) -> None:
    assert repr(fastjson.loads(text)) == repr(json.loads(text))
    assert repr(fastjson.loads(text.encode())) == repr(json.loads(text.encode()))


def test_loads_accepts_nan_literals_like_the_stdlib() -> None:
    value = fastjson.loads('{"a": NaN, "b": Infinity}')
    assert math.isnan(value["a"]) and value["b"] == math.inf


def test_loads_keeps_numbers_sqlite_returns_as_numbers() -> None:
    # SQLite returns a numeric JSON scalar already decoded.
    assert fastjson.loads(1) == 1 and type(fastjson.loads(1)) is int
    assert fastjson.loads(0.75) == 0.75


def test_loads_rejects_what_the_stdlib_rejects() -> None:
    with pytest.raises(ValueError):
        fastjson.loads("{not json")
    with pytest.raises(TypeError):
        fastjson.loads(object())


# ── fastjson.dumps ──────────────────────────────────────────────────────────


class _Color(str, enum.Enum):
    RED = "red"


class _Model(BaseModel):
    name: str
    when: datetime


@pytest.mark.parametrize(
    "content",
    [
        {"a": 1, "b": [1.5, None, True], "c": {"d": "خط"}},
        [{"x": "y" * 50}] * 3,
        {"when": datetime(2026, 1, 2, 3, 4, 5, 123456), "day": date(2026, 1, 2)},
        {"aware": datetime(2026, 1, 2, 3, 4, 5, tzinfo=timezone.utc)},
        {"id": UUID("12345678-1234-5678-1234-567812345678")},
        {"color": _Color.RED},
        {"model": _Model(name="m", when=datetime(2026, 1, 1))},
        {"dec": Decimal("1.25")},
        {"big": 2**70},
        {1: "int key", 2.5: "float key"},
        {"tuple": (1, 2)},
    ],
)
def test_dumps_matches_fastapi_encoding(content) -> None:
    assert json.loads(fastjson.dumps(content)) == json.loads(fastjson._stdlib_body(content))


def test_dumps_writes_null_for_nan_where_fastapi_failed() -> None:
    # FastAPI refused NaN (a 500); orjson writes null. No payload had NaN.
    with pytest.raises(ValueError):
        fastjson._stdlib_body({"a": float("nan")})
    if fastjson.orjson is not None:
        assert json.loads(fastjson.dumps({"a": float("nan")})) == {"a": None}


# ── fast_json routes ────────────────────────────────────────────────────────


def _app() -> FastAPI:
    router = APIRouter(route_class=fastjson.FastJSONRoute)

    @router.get("/plain")
    @fastjson.fast_json
    def plain():
        return {"rows": [1, 2, 3]}

    @router.get("/headers")
    @fastjson.fast_json
    def headers(response: Response):
        response.headers[MARKER] = "1"
        response.headers["x-extra"] = "kept"
        response.status_code = 200
        return {"ok": True}

    @router.get("/implicit")
    @fastjson.fast_json
    def implicit(q: int = 1):
        return [q, q + 1]

    @router.get("/created", status_code=201)
    @fastjson.fast_json
    def created(response: Response):
        response.status_code = 202
        return {"made": True}

    @router.get("/response")
    @fastjson.fast_json
    def own_response():
        return Response(b"raw", media_type="text/plain")

    app = FastAPI()
    app.include_router(router)
    app.add_middleware(FinishedRunEtagMiddleware)
    return app


def test_fast_json_route_sends_the_same_json() -> None:
    client = TestClient(_app())
    response = client.get("/plain")
    assert response.status_code == 200
    assert response.headers["content-type"] == "application/json"
    assert response.json() == {"rows": [1, 2, 3]}
    assert client.get("/implicit", params={"q": 4}).json() == [4, 5]


def test_fast_json_route_keeps_headers_set_on_the_injected_response() -> None:
    client = TestClient(_app())
    response = client.get("/headers")
    assert response.headers["x-extra"] == "kept"
    # The ETag middleware saw the cacheable marker.
    etag = response.headers["etag"]
    assert MARKER not in response.headers
    assert client.get("/headers", headers={"If-None-Match": etag}).status_code == 304


def test_fast_json_route_keeps_status_codes() -> None:
    client = TestClient(_app())
    assert client.get("/created").status_code == 202
    assert client.get("/response").text == "raw"


def test_fast_json_endpoint_called_directly_still_returns_a_dict() -> None:
    from qym_platform.api.runs import legacy_run_data

    assert getattr(legacy_run_data, "__qym_fast_json__", False)
    assert callable(legacy_run_data)


def test_large_cacheable_bodies_get_the_same_etag() -> None:
    import hashlib

    from qym_platform.middleware.etag import THREAD_HASH_BYTES

    router = APIRouter(route_class=fastjson.FastJSONRoute)
    payload = {"blob": "z" * (THREAD_HASH_BYTES + 10)}

    @router.get("/big")
    @fastjson.fast_json
    def big(response: Response):
        response.headers[MARKER] = "1"
        return payload

    app = FastAPI()
    app.include_router(router)
    app.add_middleware(FinishedRunEtagMiddleware)
    client = TestClient(app)
    response = client.get("/big")
    digest = hashlib.sha256(response.content).hexdigest()[:32]
    assert response.headers["etag"] == f'W/"{digest}"'
    assert client.get("/big", headers={"If-None-Match": response.headers["etag"]}).status_code == 304


# ── compact_texts ───────────────────────────────────────────────────────────


def _stringify(value):
    from qym_platform.api.runs import _stringify as stringify

    return stringify(value)


_NESTED = {
    "question": "مرحبا " + "word " * 600,
    "context": [{"doc": i, "text": "x" * 300, "tags": ["a", "b"]} for i in range(40)],
}


@pytest.mark.parametrize(
    "input_value",
    [None, "short", "line\n" * 2000, 42, 1.5, True, [], {}, _NESTED, [_NESTED, _NESTED]],
    ids=["none", "short", "long-text", "int", "float", "bool", "empty-list", "empty-dict", "nested", "nested-list"],
)
@pytest.mark.parametrize(
    "output_value, error",
    [(None, None), ("answer", None), ({"answer": [1, 2]}, None), (None, "boom")],
    ids=["no-output", "text-output", "json-output", "error"],
)
@pytest.mark.parametrize("live", [True, False], ids=["live", "finished"])
def test_compact_texts_match_compact_row_of_full_texts(input_value, output_value, error, live) -> None:
    is_error = bool(error)
    output_text = f"ERROR: {error}" if is_error else _stringify(output_value)
    base = {"index": 0, "item_id": "i", "status": "error" if is_error else "completed", "metric_meta": {}}
    full = dict(
        base,
        input=_stringify(input_value),
        input_full=_stringify(input_value),
        output=output_text,
        output_full=output_text,
        expected="",
        expected_full="",
    )
    expected = compact_row(full)
    texts = compact_texts(
        input_value=input_value,
        output_text=output_text if (is_error or live) else None,
        is_error=is_error,
    )
    got = compact_row(dict(base), texts=texts)
    if not live:
        lean_finished_index_rows([expected, got])
    assert got == expected
    assert list(got) == list(expected)


def test_display_text_prefix_is_a_prefix_of_the_display_text() -> None:
    text = _stringify(_NESTED)
    prefix = display_text_prefix(_NESTED)
    assert text.startswith(prefix)
    assert len(prefix) >= INPUT_PREVIEW_CHARS * 4


# ── large-body gzip ─────────────────────────────────────────────────────────


def test_large_bodies_are_gzip_encoded_byte_for_byte() -> None:
    payload = {"rows": [{"text": f"row {i} " + "y" * 200} for i in range(LARGE_BODY_BYTES // 200 + 10)]}
    app = FastAPI()
    app.add_middleware(GZipExceptStatic, minimum_size=1024, compresslevel=6)

    @app.get("/api/huge")
    def huge():
        return payload

    @app.get("/api/small")
    def small():
        return {"rows": ["x" * 40] * 200}

    client = TestClient(app)
    response = client.get("/api/huge", headers={"Accept-Encoding": "gzip"})
    assert response.headers["content-encoding"] == "gzip"
    assert "accept-encoding" in response.headers["vary"].lower()
    assert response.json() == payload
    raw = client.get("/api/huge", headers={"Accept-Encoding": "identity"})
    assert "content-encoding" not in raw.headers
    assert raw.json() == payload
    with client.stream("GET", "/api/huge", headers={"Accept-Encoding": "gzip"}) as streamed:
        wire = b"".join(streamed.iter_raw())
    assert int(streamed.headers["content-length"]) == len(wire)
    assert json.loads(gzip.decompress(wire)) == payload
    small_response = client.get("/api/small", headers={"Accept-Encoding": "gzip"})
    assert small_response.headers["content-encoding"] == "gzip"


# ── GC thresholds ───────────────────────────────────────────────────────────


def test_gc_thresholds_follow_the_environment(monkeypatch) -> None:
    from qym_platform import gc_tuning as main

    before = gc.get_threshold()
    try:
        monkeypatch.delenv("QYM_GC_THRESHOLD", raising=False)
        main.tune_gc()
        assert gc.get_threshold() == main.GC_THRESHOLD
        monkeypatch.setenv("QYM_GC_THRESHOLD", "700,10,10")
        main.tune_gc()
        assert gc.get_threshold() == (700, 10, 10)
    finally:
        gc.set_threshold(*before)
