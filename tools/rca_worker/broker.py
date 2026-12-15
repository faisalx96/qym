"""Private model and evidence gateway. It runs outside all agent containers."""

import ast
import json
import os
import re
import sqlite3
import threading
from concurrent.futures import ThreadPoolExecutor
from contextvars import copy_context
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import requests
import sqlglot
from sqlglot import exp

from . import connectors
from .scope import active, role, secure, setting


def dump(x):
    return json.dumps(x, ensure_ascii=False, default=str, separators=(",", ":"))


def decoded(x):
    if isinstance(x, str) and x.strip().startswith(("{", "[")):
        try:
            return json.loads(x)
        except (ValueError, RecursionError):
            if len(x) < 2000000:
                try:
                    value = ast.literal_eval(x)
                    if isinstance(value, (dict, list)):
                        return value
                except (ValueError, SyntaxError, RecursionError):
                    pass
    return x


def secret(name):
    if active.get():
        return setting(name)
    path = os.getenv(name + "_FILE")
    return Path(path).read_text().strip() if path else os.getenv(name, "")


def origin(name):
    base = setting(name).strip().rstrip("/")
    u = urlsplit(base)
    if (
        not u.hostname
        or u.username
        or u.password
        or u.query
        or u.fragment
        or (
            u.scheme != "https"
            and not (u.scheme == "http" and os.getenv("RCA_ALLOW_HTTP") == "1")
        )
    ):
        raise ValueError("Invalid internal origin " + name)
    return base


def request(url, method="GET", **kw):
    with requests.Session() as s:
        secure(s, url)
        with s.request(
            method,
            url,
            verify=os.getenv("RCA_CA_FILE") or True,
            timeout=(6, 100 if method == "POST" else 15),
            allow_redirects=False,
            stream=True,
            **kw,
        ) as r:
            if r.status_code != 200:
                raise ValueError("HTTP " + str(r.status_code))
            data = bytearray()
            for block in r.iter_content(65536):
                data.extend(block)
                if len(data) > 12000000:
                    raise ValueError("Response limit exceeded")
            return json.loads(data)


def model(body):
    data = {k: body[k] for k in ("messages", "tools", "tool_choice") if body.get(k)}
    data.update(
        model=setting("RCA_MODEL"),
        stream=False,
        max_tokens=int(setting("RCA_OUTPUT", "4096")),
        temperature=0.1,
    )
    if setting("RCA_REASONING"):
        data["reasoning_effort"] = setting("RCA_REASONING")
    if setting("RCA_NO_THINK") == "1":
        data["chat_template_kwargs"] = {"enable_thinking": False}
    key = secret("RCA_MODEL_KEY")
    return request(
        origin("RCA_BASE_URL") + "/chat/completions",
        "POST",
        json=data,
        headers={"Authorization": "Bearer " + key} if key else {},
    )


def mapped(c, p, field):
    if not field:
        return None
    for base in (
        decoded(p["output"]),
        c.get("metadata") if len(c["passes"]) == 1 else None,
    ):
        value = base
        for part in field.split("."):
            value = value.get(part) if isinstance(value, dict) else None
        if value is not None and re.fullmatch(r"[a-zA-Z0-9_-]{1,160}", str(value)):
            return str(value)
    return None


def trace_id(c, p):
    ctx = active.get()
    if ctx:
        if not ctx.config.langfuse.enabled:
            return None
        tid = mapped(c, p, ctx.config.langfuse.field)
        if tid:
            return tid
    output = decoded(p["output"])
    raw = output.get("langfuse_url") if isinstance(output, dict) else None
    if not raw and len(c["passes"]) == 1:
        raw = (c.get("metadata") or {}).get("external_trace_url") or c.get("trace_url")
    if not raw and p["attempts"]:
        raw = p["attempts"][-1].get("trace_url")
    if not isinstance(raw, str) or not raw:
        return None
    u = urlsplit(raw)
    host = urlsplit(setting("LANGFUSE_LINK_HOST") or setting("LANGFUSE_HOST", ""))
    if (u.scheme, u.netloc) != (host.scheme, host.netloc) or not host.hostname:
        return None
    match = re.search(
        r"/project/([^/]+)/(?:traces|trace)(?:/([A-Za-z0-9_-]{1,160}))?/?$", u.path
    )
    if not match or match[1] != setting("LANGFUSE_PROJECT_ID"):
        return None
    ids = set(parse_qs(u.query).get("peek", []))
    if match[2]:
        ids.add(match[2])
    if len(ids) != 1:
        return None
    tid = ids.pop()
    return tid if re.fullmatch("[a-zA-Z0-9_-]{1,160}", tid) else None


def remote(tid):
    base = origin("LANGFUSE_HOST") + "/api/public/"
    auth = (secret("LANGFUSE_PUBLIC_KEY"), secret("LANGFUSE_SECRET_KEY"))
    if not all(auth):
        raise ValueError("Trace keys unavailable")
    trace = request(base + "traces/" + tid, auth=auth)
    if trace.get("id") != tid or trace.get(
        "projectId", setting("LANGFUSE_PROJECT_ID")
    ) != setting("LANGFUSE_PROJECT_ID"):
        raise ValueError("Wrong trace")
    observations = []
    for page in range(1, 21):
        result = request(
            base + "observations",
            params=dict(traceId=tid, limit=100, page=page),
            auth=auth,
        )
        batch = result["data"]
        if any(v.get("traceId") != tid for v in batch):
            raise ValueError("Wrong observation")
        observations.extend(batch)
        if len(observations) >= result.get("meta", {}).get(
            "totalItems", len(observations) if len(batch) < 100 else 100000
        ):
            return dict(
                trace_id=tid,
                trace=trace,
                observations=sorted(
                    observations, key=lambda x: str(x.get("startTime"))
                ),
            )
        if not batch:
            break
    raise ValueError("Incomplete observation set")


def native(c):
    from qym_platform.api.runs import _serialize_span
    from qym_platform.db.models import Span
    from qym_platform.db.session import SessionLocal

    result = {}
    with SessionLocal() as db:
        for tid in {p["native_id"] for p in c["passes"] if p["native_id"]}:
            spans = (
                db.query(Span)
                .filter_by(run_id=c["run_id"], trace_id=tid)
                .order_by(Span.start_time_ns, Span.id)
                .limit(501)
                .all()
            )
            if spans:
                result[tid] = dict(
                    trace_id=tid,
                    observations=[_serialize_span(s) for s in spans[:500]],
                    truncated=len(spans) > 500,
                )
    return result


def read_traces(c):
    ctx = active.get()
    sources = {}
    for p in c["passes"]:
        n = str(p["n"])
        tid = trace_id(c, p)
        if tid:
            sources["P" + n] = ("P", tid)
        if ctx and ctx.config.datadog.enabled:
            dd = mapped(c, p, ctx.config.datadog.field)
            if dd:
                sources["D" + n] = ("D", dd)

    def load(key):
        kind, tid = key
        try:
            return remote(tid) if kind == "P" else connectors.spans(tid, request)
        except Exception as err:
            return {"error": type(err).__name__}

    with ThreadPoolExecutor(4) as pool:
        jobs = {
            key: pool.submit(copy_context().run, load, key)
            for key in set(sources.values())
        }
        spans = native(c) if not ctx or ctx.config.native else {}
    out = {h: jobs[key].result() for h, key in sources.items()}
    for p in c["passes"]:
        if p["native_id"] in spans:
            out[f"N{p['n']}"] = spans[p["native_id"]]
    if len(dump(out).encode()) > 48000000:
        raise ValueError("Case evidence exceeds 48 MB")
    return out


def restrict(sql, tables):
    if (
        not isinstance(sql, str)
        or len(sql) > 8000
        or re.search(r"(;|--|/\*|\\|\x00)", sql)
    ):
        raise ValueError("One plain SELECT required")
    nodes = sqlglot.parse(sql, read="hive")
    if len(nodes) != 1 or not isinstance(nodes[0], exp.Select):
        raise ValueError("Expected a SELECT")
    tree = nodes[0]
    allowed = {t.strip().lower() for t in tables.split(",") if t.strip()}
    used = set()
    for table in tree.find_all(exp.Table):
        name = ".".join(p.name.lower() for p in table.parts)
        if (
            not isinstance(table.this, exp.Identifier)
            or not re.fullmatch(r"[a-z0-9_.]+", name)
            or name not in allowed
        ):
            raise ValueError("Source outside approved views")
        used.add(name)
    if not used:
        raise ValueError("Use an approved view")
    for node in tree.walk():
        if (
            isinstance(node, exp.Func)
            and node.sql_name().lower()
            not in "and or sum avg count min max cast abs coalesce round lower upper if case substring year month day trim".split()
        ):
            raise ValueError("Unsupported function")
        if isinstance(node, (exp.DDL, exp.DML, exp.Command, exp.Into, exp.Lock)):
            raise ValueError("Unsupported operation")
    return (
        "SELECT * FROM ("
        + tree.sql(dialect="hive", comments=False)
        + ") qym_limited LIMIT 51"
    )


def probe(sql):
    if setting("RCA_SQLITE"):
        with sqlite3.connect(
            Path(os.environ["RCA_SQLITE"]).resolve().as_uri() + "?mode=ro", uri=True
        ) as db:
            db.execute("pragma query_only=1")
            db.set_progress_handler(lambda: 1, 1000000)
            cursor = db.execute(sql)
            return [d[0] for d in cursor.description], cursor.fetchall()
    import dataikuapi

    client = dataikuapi.DSSClient(origin("DATAIKU_HOST"), secret("DATAIKU_API_KEY"))
    secure(client._session, origin("DATAIKU_HOST"))
    client._session.verify = os.getenv("RCA_CA_FILE") or True
    send = client._session.request

    def bounded(*a, **k):
        k.update(timeout=(5, 40), allow_redirects=False)
        return send(*a, **k)

    client._session.request = bounded
    result = client.sql_query(
        pre_queries=["set exec_time_limit_s=30"],
        query=sql,
        database=setting("DATAIKU_DATABASE", "dataiku"),
        type="impala",
    )
    return [v["name"] for v in result.get_schema()], list(result.iter_rows())[:51]


class Evidence:
    def __init__(self, files, *, local_only=False):
        self.files = files
        self.cache = {}
        self.tables = (
            setting("RCA_VIEWS", "")
            if setting("DATAIKU_HOST") or setting("RCA_SQLITE")
            else ""
        )
        self.tools = []
        if local_only:
            self.tables = ""
        self.external = {}
        ctx = active.get() if not local_only else None
        if ctx:
            for server in ctx.config.mcp:
                if (
                    not server.enabled
                    or not server.tools
                    or server.audience not in ("both", role.get())
                ):
                    continue
                available = connectors.discover(server)
                for key in server.tools:
                    if key not in available:
                        raise ValueError("Approved tool unavailable")
                    alias = server.name + "__" + re.sub(r"[^A-Za-z0-9_-]", "_", key)
                    if alias in self.external:
                        raise ValueError("Conflicting tool aliases")
                    self.external[alias] = (server, key)
                    tool = dict(available[key])
                    tool["description"] = (
                        server.name + " / " + key + " — " + tool["description"]
                    )
                    self.tools.append(dict(name=alias, **tool))
        self.add(
            "inspect",
            "Read a case file by exact relative name. Offset is a character index.",
            {"path": "string", "offset": "integer"},
            ["path"],
        )
        if self.tables:
            self.add(
                "probe",
                "Execute one SELECT without semicolon. Use only known columns. The result adds evidence_id automatically. Approved views: "
                + self.tables,
                {"sql": "string"},
                ["sql"],
            )

    def add(self, name, desc, fields, required):
        self.tools.append(
            dict(
                name=name,
                description=desc,
                inputSchema=dict(
                    type="object",
                    properties={k: {"type": v} for k, v in fields.items()},
                    required=required,
                    additionalProperties=False,
                ),
            )
        )

    def call(self, body):
        name = body["name"]
        args = body.get("arguments") or {}
        if name == "inspect" and args.get("path") in self.files:
            start = max(0, int(args.get("offset", 0)))
            content = self.files[args["path"]]
            return dict(data=content[start : start + 14000], length=len(content))
        if name in self.external:
            server, key = self.external[name]
            sig = dump([name, args])
            if sig not in self.cache:
                if len(self.cache) >= 8 or len(sig) > 8192:
                    raise ValueError("Tool budget exceeded")
                result = connectors.invoke(server, key, args)
                self.cache[sig] = dict(
                    evidence_id=f"M{len(self.cache)+1}",
                    tool=server.name + " / " + key,
                    result=result,
                )
            return self.cache[sig]
        if name != "probe" or not self.tables or set(args) != {"sql"}:
            return {"error": "Not available"}
        query = restrict(args["sql"], self.tables)
        if query not in self.cache:
            if len(self.cache) >= 8:
                raise ValueError("Probe budget reached")
            cols, rows = probe(query)
            answer = dict(
                evidence_id=f"Q{len(self.cache)+1}",
                sql=query,
                columns=cols,
                rows=rows[:50],
                truncated=len(rows) > 50,
            )
            if len(dump(answer)) > 16000:
                raise ValueError("Use a smaller aggregate")
            self.cache[query] = answer
        return self.cache[query]
