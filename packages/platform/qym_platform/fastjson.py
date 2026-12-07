"""Fast JSON for large payloads: orjson when installed, the stdlib otherwise.

A heavy run's page sends megabytes of JSON, which FastAPI encodes with
``jsonable_encoder`` (a Python walk of every value) and ``json.dumps``.
orjson does it in C. ``dumps`` falls back to FastAPI's own encoding for a
value orjson cannot encode (integers past 64 bits, unknown types). One
difference: orjson writes NaN as null, where FastAPI failed the request.
"""

from __future__ import annotations

import json
from decimal import Decimal
from inspect import iscoroutinefunction
from typing import Any, Callable, Mapping, Optional, TypeVar

from fastapi.encoders import jsonable_encoder
from fastapi.routing import APIRoute
from starlette.background import BackgroundTask
from starlette.responses import Response

try:  # pragma: no cover - exercised by whichever is installed
    import orjson
except ImportError:  # pragma: no cover
    orjson = None  # type: ignore[assignment]


def loads(text: Any) -> Any:
    """``json.loads`` for JSON columns, without an exception per numeric scalar.

    SQLite hands numeric JSON scalars (most score values) back as numbers.
    ``json.loads`` refuses them with a TypeError, which the SQLite dialect
    catches to keep the number: an exception per score. Keep them here.

    Decoding stays the stdlib's: orjson turns integers past 64 bits into
    floats, and a guard against that cost as much as orjson saved.
    """
    if type(text) in (int, float):
        return text
    return json.loads(text)


def _stdlib_body(content: Any) -> bytes:
    # starlette.responses.JSONResponse.render, after FastAPI's encoder.
    return json.dumps(
        jsonable_encoder(content),
        ensure_ascii=False,
        allow_nan=False,
        indent=None,
        separators=(",", ":"),
    ).encode("utf-8")


def _default(value: Any) -> Any:
    if isinstance(value, (set, frozenset)):
        return list(value)
    if isinstance(value, Decimal):
        return float(value)
    # Pydantic models and anything else FastAPI knows how to encode.
    return jsonable_encoder(value)


def dumps(content: Any) -> bytes:
    """A response body: what ``JSONResponse(jsonable_encoder(content))`` sends."""
    if orjson is not None:
        try:
            return orjson.dumps(
                content, default=_default, option=orjson.OPT_NON_STR_KEYS
            )
        except (TypeError, ValueError):
            # orjson.JSONEncodeError (a TypeError): integers past 64 bits, a
            # cycle, or a type neither encoder knows (which raises again below).
            pass
    return _stdlib_body(content)


class FastJSONResponse(Response):
    """A JSON response a handler returns itself, skipping FastAPI's encoder."""

    media_type = "application/json"

    def __init__(
        self,
        content: Any,
        status_code: int = 200,
        headers: Optional[Mapping[str, str]] = None,
        background: Optional[BackgroundTask] = None,
    ) -> None:
        super().__init__(content, status_code, headers, self.media_type, background)

    def render(self, content: Any) -> bytes:
        return dumps(content)


def json_response(content: Any, like: Optional[Response] = None) -> Response:
    """``content`` as a JSON response, with the status and headers a handler set
    on its injected ``response`` (``like``), which FastAPI would otherwise drop
    once the handler returns a response of its own."""
    result = FastJSONResponse(content)
    if like is not None:
        result.raw_headers.extend(
            (key, value)
            for key, value in like.headers.raw
            if key not in (b"content-length", b"content-type")
        )
        if like.status_code:
            result.status_code = like.status_code
    return result


_F = TypeVar("_F", bound=Callable[..., Any])
_MARK = "__qym_fast_json__"
_RESPONSE_PARAM = "_qym_fast_json_response"


def fast_json(endpoint: _F) -> _F:
    """Mark a sync endpoint whose dict/list result ``FastJSONRoute`` encodes
    with orjson. The function itself is unchanged: called directly (tests,
    other handlers) it still returns the dict."""
    setattr(endpoint, _MARK, True)
    return endpoint


class FastJSONRoute(APIRoute):
    """A route that sends a ``fast_json`` endpoint's dict/list result as a
    ``FastJSONResponse``, instead of through FastAPI's ``jsonable_encoder``
    and ``json.dumps`` (and the response-model pass a ``-> Dict[str, Any]``
    annotation adds): for a heavy run's page those were seconds per request.

    The headers and status that the endpoint or its dependencies set on the
    injected ``Response`` go with it, as FastAPI would have sent them.
    """

    def get_route_handler(self) -> Callable[..., Any]:
        original = self.dependant.call
        if getattr(original, _MARK, False) and not iscoroutinefunction(original):
            declared = self.dependant.response_param_name
            if declared is None:
                self.dependant.response_param_name = _RESPONSE_PARAM

            def call(**values: Any) -> Any:
                sub_response = (
                    values[declared] if declared else values.pop(_RESPONSE_PARAM, None)
                )
                result = original(**values)
                if isinstance(result, (dict, list)):
                    return json_response(result, sub_response)
                return result

            self.dependant.call = call
        return super().get_route_handler()
