"""Span inputs and outputs keep non-ASCII text readable (no ``\\uXXXX``, no JSON-quoted plain text)."""

import json

from qym.core.evaluator import ItemSpans
from qym.core import otel as otel_module

QUESTION = "ما هو عدد الطلاب في الصف؟"


class _Span:
    """The part of an OTEL span the item spans write to (the SDK tracer is not needed here)."""

    def __init__(self):
        self.attributes = {}

    def set_attribute(self, key, value):
        self.attributes[key] = value

    def set_status(self, *args, **kwargs):
        pass

    def end(self):
        pass


class _Tracer:
    def start_span(self, name):
        return _Span()


def _one_span(input_value=None, output=None, error=None, metadata=None):
    tracer = _Tracer()
    spans = ItemSpans(tracer=tracer)
    spans.eval_span, spans.eval_token = ItemSpans._start_span(
        tracer, "eval-run-item-0-attempt-1", input_value=input_value, metadata=metadata
    )
    span = spans.eval_span
    spans.end_eval(output=output, error=error)
    return span.attributes


def test_plain_string_input_and_output_are_sent_as_text():
    attrs = _one_span(input_value=QUESTION, output=QUESTION)
    assert attrs["input.value"] == QUESTION
    assert attrs["input.mime_type"] == "text/plain"
    assert attrs["output.value"] == QUESTION
    assert attrs["output.mime_type"] == "text/plain"


def test_structured_values_keep_arabic_readable():
    attrs = _one_span(
        input_value={"question": QUESTION, "n": 1},
        output=["نعم", {"answer": QUESTION}],
        metadata={"item_metadata": {"category": "فئة"}},
    )
    for key in ("input.value", "output.value", "metadata"):
        assert "\\u" not in attrs[key]
    assert QUESTION in attrs["input.value"]
    assert attrs["input.mime_type"] == "application/json"
    assert json.loads(attrs["input.value"]) == {"question": QUESTION, "n": 1}
    assert json.loads(attrs["output.value"]) == ["نعم", {"answer": QUESTION}]
    assert json.loads(attrs["metadata"]) == {"item_metadata": {"category": "فئة"}}


def test_error_output_keeps_arabic_readable():
    attrs = _one_span(input_value=QUESTION, error=f"ValueError: {QUESTION}")
    assert "\\u" not in attrs["output.value"]
    assert json.loads(attrs["output.value"]) == {"error": f"ValueError: {QUESTION}"}


def test_message_content_and_tool_arguments_keep_arabic_readable():
    content = {"type": "image", "caption": QUESTION}
    assert otel_module._normalize_message_content(content) == json.dumps(
        content, ensure_ascii=False
    )
    msg = {
        "role": "assistant",
        "content": [
            {
                "type": "tool_use",
                "id": "call-1",
                "name": "lookup",
                "input": {"q": QUESTION},
            }
        ],
    }
    ((call_id, name, args),) = otel_module._extract_tool_calls_from_message(msg)
    assert (call_id, name) == ("call-1", "lookup")
    assert QUESTION in args and "\\u" not in args
