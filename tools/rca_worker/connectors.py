"""Read Datadog spans and expose individually approved Streamable HTTP MCP tools."""

import json
import re
import time
from contextlib import contextmanager

import requests

from .scope import active, secure


def spans(tid, request):
    ctx = active.get()
    source = ctx.config.datadog
    if not source.enabled or not re.fullmatch("[a-fA-F0-9]{1,32}", tid):
        raise ValueError("Invalid Datadog trace")
    query = "trace_id:" + tid
    if source.service:
        query += " service:" + source.service
    params = {
        "filter": {"query": query, "from": f"now-{source.hours}h", "to": "now"},
        "sort": "timestamp",
        "page": {"limit": 100},
    }
    observations = []
    for page in range(5):
        result = request(
            source.url + "/api/v2/spans/events/search",
            method="POST",
            headers={
                "DD-API-KEY": ctx.tokens["dd_api"],
                "DD-APPLICATION-KEY": ctx.tokens["dd_app"],
            },
            json={"data": {"type": "search_request", "attributes": params}},
        )
        for event in result["data"]:
            a = event["attributes"]
            if str(a.get("trace_id", "")).lower() != tid.lower() or (
                source.service and a.get("service") != source.service
            ):
                raise ValueError("Datadog returned an unrelated span")
            extras = a.get("custom") or a.get("attributes") or {}
            observations.append(
                dict(
                    id=a.get("span_id") or event["id"],
                    name=a.get("operation_name")
                    or a.get("resource_name")
                    or a.get("service"),
                    input=extras.get("input"),
                    output=extras.get("output"),
                    level=a.get("status"),
                    attributes=a,
                )
            )
        meta = result.get("meta", {})
        cursor = meta.get("page", {}).get("after")
        if not cursor:
            break
        params["page"]["cursor"] = cursor
    return dict(
        trace_id=tid,
        observations=observations,
        truncated=bool(cursor or meta.get("warnings")),
        source="Datadog",
    )


def response_message(response, ident):
    sse = response.headers.get("Content-Type", "").startswith("text/event-stream")
    if not sse:
        data = bytearray()
        for chunk in response.iter_content(16384):
            data.extend(chunk)
            if len(data) > 512000:
                raise ValueError("MCP response too large")
        return json.loads(data)
    deadline = time.monotonic() + 30
    size = 0
    parts = []
    for line in response.iter_lines(chunk_size=1024):
        size += len(line)
        if size > 512000 or time.monotonic() > deadline:
            raise ValueError("MCP stream exceeded limits")
        if line.startswith(b"data:"):
            parts.append(line[5:].strip())
        elif not line and parts:
            payload = json.loads(b"\n".join(parts))
            if payload.get("id") == ident:
                return payload
            parts = []
    raise ValueError("Incomplete MCP response")


@contextmanager
def channel(server):
    """Short sessions isolate cases and never replay a tool call on an expired session."""
    with requests.Session() as client:
        secure(client, server.url)
        token = active.get().tokens.get("mcp_" + server.name)
        headers = {"Accept": "application/json, text/event-stream"}
        if token:
            headers["Authorization"] = "Bearer " + token
        seq = 0

        def rpc(method, params, notify=False):
            nonlocal seq
            seq += 1
            body = {"jsonrpc": "2.0", "method": method, "params": params}
            if not notify:
                body["id"] = seq
            with client.post(
                server.url,
                json=body,
                headers=headers,
                timeout=(5, 25),
                stream=True,
                allow_redirects=False,
            ) as r:
                if r.status_code not in ((200, 202, 204) if notify else (200,)):
                    raise ValueError("MCP HTTP " + str(r.status_code))
                if notify:
                    return
                if method == "initialize" and r.headers.get("Mcp-Session-Id"):
                    headers["Mcp-Session-Id"] = r.headers["Mcp-Session-Id"]
                reply = response_message(r, seq)
                if (
                    reply.get("id") != seq
                    or "error" in reply
                    or not isinstance(reply.get("result"), dict)
                ):
                    raise ValueError("MCP request failed")
                return reply["result"]

        try:
            init = rpc(
                "initialize",
                dict(
                    protocolVersion="2025-06-18",
                    capabilities={},
                    clientInfo={"name": "qym", "version": "1"},
                ),
            )
            version = init["protocolVersion"]
            if version not in {"2025-03-26", "2025-06-18", "2025-11-25"}:
                raise ValueError("Unsupported MCP protocol version")
            headers["MCP-Protocol-Version"] = version
            rpc("notifications/initialized", {}, True)
            yield rpc
        finally:
            if "Mcp-Session-Id" in headers:
                try:
                    with client.delete(
                        server.url,
                        headers=headers,
                        timeout=3,
                        stream=True,
                        allow_redirects=False,
                    ):
                        pass
                except requests.RequestException:
                    pass


def discover(server):
    tools = {}
    with channel(server) as rpc:
        params = {}
        for page in range(6):
            result = rpc("tools/list", params)
            for tool in result["tools"]:
                name = tool["name"]
                schema = tool.get("inputSchema", {})
                if (
                    re.fullmatch(r"[a-zA-Z0-9_.-]{1,40}", name)
                    and not (tool.get("annotations") or {}).get("destructiveHint")
                    and schema.get("type") == "object"
                    and len(json.dumps(schema)) <= 16000
                ):
                    tools[name] = dict(
                        description=str(tool.get("description", ""))[:500],
                        inputSchema=schema,
                    )
            if not result.get("nextCursor"):
                return tools
            params = {"cursor": result["nextCursor"]}
        raise ValueError("Too many MCP discovery pages")


def invoke(server, name, args):
    if not server.enabled or name not in server.tools:
        raise ValueError("Unapproved MCP tool")
    with channel(server) as rpc:
        result = rpc("tools/call", {"name": name, "arguments": args})
    if result.get("isError"):
        raise ValueError("MCP tool returned an error")
    value = result.get("structuredContent")
    if value is None:
        value = [
            x["text"] for x in result.get("content", []) if x.get("type") == "text"
        ]
    if not value or len(json.dumps(value)) > 16000:
        raise ValueError("Empty or oversized tool response")
    return value
