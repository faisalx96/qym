"""Project-key routes for the Viz agent worker."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Annotated, Any, Literal, Optional

from fastapi import APIRouter, Depends, Header, HTTPException, Path, Query, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError, field_validator
from sqlalchemy.orm import Session

from qym_platform.api.ingest import _read_ingest_body, ingest_settings, require_ingest_open
from qym_platform.api.live_ingest import _body_openapi
from qym_platform.api.performance_ingest import (
    Time, _payload, _validated, _validated_finite, answers_refusals,
)
from qym_platform.auth import Principal, require_api_key_principal, require_api_key_scope
from qym_platform.datetime_utils import utc_now_naive
from qym_platform.db.models import VizAgentRun, VizAgentWorker
from qym_platform.deps import get_db
from qym_platform.permissions import require_project_writable
from qym_platform.services import (
    performance_redaction, viz_agent_pages as pages, viz_agent_runs as runs, viz_agent_workers as workers,
)
from qym_platform.services.performance_ingest import refusal
from qym_platform.services.performance_validation import safe_errors
from qym_platform.services.viz_agent_settings import ChartTheme, Name, ToolKey, TypeKey, http_url

viz_agent_ingest_router = APIRouter(
    prefix="/v1/projects/{project_id}/viz-agent/workers/{key}",
    tags=["viz-agent-ingest"], dependencies=[Depends(require_ingest_open)],
)
RUN = "/runs/{run_id}"
CHART = RUN + "/charts/{question_key}/{ask}/{tool_key}"
Number = Annotated[int, Field(ge=0, le=2147483647)]
Fraction = Annotated[float, Field(ge=0, le=1)]
Seconds = Annotated[float, Field(ge=0, le=31536000)]
TokenName = Literal["refresh_token", "access_token"]
Version = Annotated[str, Field(max_length=100)]
ChartKey = Annotated[str, Path(pattern=r"^[a-f0-9]{16}(?:-[0-9]{1,4})?$")]
ToolPath = Annotated[str, Path(pattern=r"^[a-z0-9_-]{1,40}$")]


class VizBody(BaseModel):
    model_config = ConfigDict(extra="forbid", allow_inf_nan=False)


class VizInfo(VizBody):
    worker_version: Optional[Name] = None
    engine_version: Optional[Name] = None
    chart_package_version: Optional[Name] = None
    theme_package_version: Optional[Name] = None
    host: Optional[str] = Field(default=None, max_length=255)
    recorded_questions: Number = 0


class VizType(VizBody):
    key: TypeKey
    label: Name
    old: list[str] = Field(default_factory=list)
    new: list[str] = Field(default_factory=list)


class VizDefaults(VizBody):
    instructions: str = ""
    contract: dict[str, Any] = Field(default_factory=dict)
    chart_types: list[VizType] = Field(default_factory=list)


class VizRegister(VizBody):
    name: Name
    info: VizInfo = Field(default_factory=VizInfo)
    defaults: VizDefaults = Field(default_factory=VizDefaults)


class VizModelHealth(VizBody):
    name: Name
    ok: bool
    sees_pictures: bool
    detail: Optional[str] = None
    checked_at: Optional[Time] = None


class VizHeartbeat(VizBody):
    state: Literal["idle", "working", "waiting"]
    run_id: Optional[str] = Field(default=None, max_length=36)
    models: list[VizModelHealth] = Field(default_factory=list, max_length=5)
    settings_version: Optional[Number] = None


class VizToken(VizBody):
    value: str = Field(min_length=1, max_length=16384, repr=False)
    previous_version: Number


class VizTool(VizBody):
    key: ToolKey
    name: Name
    version: Optional[Version] = None
    versions: list[Version] = Field(default_factory=list, max_length=100)


class VizProgress(VizBody):
    seq: Number
    status: Literal["running", "waiting_for_token", "stopping", "finished", "failed", "stopped"]
    step: str = ""
    questions_done: Number = 0
    charts_done: Number = 0
    charts_total: Optional[Number] = None
    seconds_left: Optional[Seconds] = None
    seconds_per_ask: Optional[Seconds] = None
    seconds_per_chart: Optional[Seconds] = None
    tools: list[VizTool] = Field(default_factory=list, max_length=2)
    judge_model: Optional[Name] = None
    error: Optional[str] = None
    reason: Optional[str] = Field(default=None, max_length=40)
    token_needed: Optional[TokenName] = None
    warnings: list[str] = Field(default_factory=list)

    @field_validator("tools")
    @classmethod
    def distinct_tools(cls, tools):
        if len({t.key for t in tools}) != len(tools):
            raise ValueError("Use a different key for each tool.")
        return tools


class VizGroup(VizBody):
    score: Optional[Fraction]
    status: Literal["pass", "partial", "fail", "skipped"]
    reasons: list[str] = Field(default_factory=list)


class VizItem(VizBody):
    score: Fraction
    reason: str


Overall = Literal["good", "weak", "bad"]
ItemName = Literal["answers", "type", "clear", "title"]
GroupName = Literal["answers", "type", "clear", "title", "numbers", "drawing", "text", "delivered"]


class VizReading(VizBody):
    n: int = Field(ge=1, le=5)
    overall: Overall
    answers: Fraction
    type: Fraction
    clear: Fraction
    title: Fraction


class VizJudge(VizBody):
    model: str
    overall: Optional[Overall] = None
    unsure: bool = False
    shows: str = ""
    asked: str = ""
    items: dict[ItemName, VizItem] = Field(default_factory=dict)
    readings: list[VizReading] = Field(default_factory=list, max_length=5)
    faults: list[str] = Field(default_factory=list)
    error: Optional[str] = None


class VizBox(VizBody):
    x: Fraction
    y: Fraction
    w: Fraction
    h: Fraction


class VizMark(VizBody):
    n: Number
    kind: str
    text: str
    severity: Literal["error", "warning"]
    box: Optional[VizBox] = None


class VizDrawnWith(VizBody):
    renderer: Name
    theme: Name
    colours: ChartTheme


class VizChart(VizBody):
    tool_version: Optional[Version] = None
    delivered: bool
    no_chart_expected: bool = False
    failure: Optional[str] = None
    chart_type: Optional[TypeKey] = None
    chart_type_raw: Optional[Version] = None
    title: Optional[str] = None
    state: Literal["wrong", "not_judged", "good", "problems"]
    score: Optional[Fraction] = None
    passed: Optional[bool] = None
    score_without_numbers: Optional[Fraction] = None
    passed_without_numbers: Optional[bool] = None
    numbers_unknown: bool = False
    groups: dict[GroupName, VizGroup] = Field(default_factory=dict)
    judge: Optional[VizJudge] = None
    marks: list[VizMark] = Field(default_factory=list)
    says: str
    rows_hash: Optional[str] = Field(default=None, max_length=64)
    asked_seconds: Optional[Seconds] = None
    chat_url: Optional[str] = Field(default=None, max_length=2000)
    trace_url: Optional[str] = Field(default=None, max_length=2000)
    site_shows: Optional[Literal["chart", "table", "map", "nothing"]] = None
    site_note: Optional[str] = Field(default=None, max_length=300)
    drawn_with: Optional[VizDrawnWith] = None

    @field_validator("chat_url", "trace_url")
    @classmethod
    def link(cls, value: Optional[str]) -> Optional[str]:
        return http_url(value) if value is not None else None


class VizPage(VizBody):
    template: str = Field(pattern=r"^[a-f0-9]{64}$")
    parts: dict[
        Annotated[str, Field(pattern=r"^[a-z0-9-]{1,40}$")],
        Annotated[str, Field(pattern=r"^[^\x00]*$")],
    ] = Field(max_length=8)
    width: int = Field(strict=True, ge=1, le=16384)
    height: int = Field(strict=True, ge=1, le=16384)


async def _page(request: Request) -> tuple[VizPage, int]:
    # The usual ingest parser strips NULs. Reject them instead of changing a part or its id.
    raw = await _read_ingest_body(request, ingest_settings().viz_agent_page_max_bytes)
    try:
        return VizPage.model_validate_json(raw), len(raw)
    except ValidationError as exc:
        raise RequestValidationError(safe_errors(VizPage, exc)) from None


async def _template(request: Request) -> bytes:
    return await _read_ingest_body(request, ingest_settings().viz_agent_page_template_max_bytes)


def _body(model: type[BaseModel], setting: str = "performance_progress_max_bytes"):
    async def read(request: Request):
        payload, _ = await _payload(request, getattr(ingest_settings(), setting))
        _validated_finite(payload)
        return _validated(model, payload)

    return read


async def _picture(request: Request) -> bytes:
    return await _read_ingest_body(request, ingest_settings().viz_agent_picture_max_bytes)


@dataclass
class WorkerRequest:
    db: Session
    project_id: str
    principal: Principal
    key: str
    instance: str

    def worker(self, *, lock: bool = True) -> VizAgentWorker:
        return workers.registered(self.db, self.project_id, self.key, self.instance, lock=lock)

    def chosen_worker(self) -> VizAgentWorker:
        worker = self.worker()
        if not workers.chosen(self.db, worker, self.principal):
            raise refusal("tokens_not_disclosed")
        return worker

    def run(self, run_id: str, *, claim: bool = False, progress: bool = False) -> VizAgentRun:
        worker = self.chosen_worker()
        run = runs.get_run(self.db, self.project_id, run_id, lock=True)
        if run.worker_id != worker.id or run.id != run_id:
            raise refusal("run_not_found")
        if not claim:
            if not run.claim_instance_id:
                raise refusal("run_not_claimed")
            if run.claim_instance_id != self.instance:
                raise refusal("instance_mismatch")
            if not progress and run.status in runs.FINAL:
                raise refusal("run_finished")
            if not progress and run.stop_requested_at:
                raise refusal("stop_requested")
        return run

    def check(self, request: Request, body: BaseModel) -> None:
        data = body.model_dump(mode="json")
        if isinstance(body, VizRegister) and performance_redaction.drop_credential_keys(data) != data:
            raise refusal("contains_token")
        workers.check_public_data(
            self.db, self.project_id, [data, request.path_params.get("tool_key")],
            bearer=request.headers["authorization"].split()[-1],
        )


def _scope(
    project_id: str, response: Response,
    key: str = Path(pattern=r"^[A-Za-z0-9_.:-]{1,100}$"),
    instance: str = Header(alias="X-Qym-Worker-Instance", pattern=r"^[A-Za-z0-9_.:-]{1,64}$"),
    principal: Principal = Depends(require_api_key_principal), db: Session = Depends(get_db),
) -> WorkerRequest:
    if principal.project_id != project_id:
        raise HTTPException(status_code=403, detail="API key belongs to another project")
    require_api_key_scope(principal, "viz-agent:write")
    require_project_writable(db, project_id)
    if not ingest_settings().viz_agent_enabled:
        raise HTTPException(status_code=404, detail="Viz agent is switched off")
    response.headers["Cache-Control"] = "no-store"
    return WorkerRequest(db, project_id, principal, key, instance)


Scope = Annotated[WorkerRequest, Depends(_scope)]


@viz_agent_ingest_router.put("", openapi_extra=_body_openapi(VizRegister))
@answers_refusals
def register(
    request: Request, response: Response, scope: Scope,
    body: VizRegister = Depends(_body(VizRegister, "viz_agent_chart_max_bytes")),
) -> dict:
    scope.check(request, body)
    result, first = workers.register(
        scope.db, scope.project_id, scope.principal, scope.key, scope.instance,
        body, utc_now_naive(), ingest_settings(),
    )
    scope.db.commit()
    response.status_code = 201 if first else 200
    return result


@viz_agent_ingest_router.post("/heartbeat", status_code=204, openapi_extra=_body_openapi(VizHeartbeat))
@answers_refusals
def heartbeat(
    request: Request, scope: Scope, body: VizHeartbeat = Depends(_body(VizHeartbeat)),
) -> Response:
    worker = scope.worker()
    if worker.worker_key_id and not workers.chosen(scope.db, worker, scope.principal):
        raise refusal("tokens_not_disclosed")
    scope.check(request, body)
    workers.heartbeat(scope.db, worker, body, utc_now_naive())
    scope.db.commit()
    return Response(status_code=204)


@viz_agent_ingest_router.get("/control")
@answers_refusals
def control(request: Request, scope: Scope) -> Response:
    body, etag = workers.control(scope.db, scope.worker(lock=False), scope.principal, ingest_settings())
    headers = {"ETag": etag, "Cache-Control": "no-store"}
    if any(v.strip().removeprefix("W/") in (etag[2:], "*")
           for h in request.headers.getlist("if-none-match") for v in h.split(",")):
        return Response(status_code=304, headers=headers)
    return JSONResponse(body, headers=headers)


@viz_agent_ingest_router.post(RUN + "/claim")
@answers_refusals
def claim(scope: Scope, run_id: str) -> dict:
    run = scope.run(run_id, claim=True)
    result = runs.claim(scope.db, scope.db.get(VizAgentWorker, run.worker_id), run, utc_now_naive())
    scope.db.commit()
    return result


@viz_agent_ingest_router.get(RUN + "/questions")
@answers_refusals
def questions(
    scope: Scope, run_id: str, after: int = Query(0, ge=0, le=2000),
    limit: int = Query(100, ge=1, le=1000),
) -> dict:
    return runs.questions(scope.db, scope.run(run_id), after, limit)


@viz_agent_ingest_router.get(RUN + "/tokens")
@answers_refusals
def tokens(scope: Scope, run_id: str) -> dict:
    return runs.tokens(scope.db, scope.run(run_id))


@viz_agent_ingest_router.put(RUN + "/tokens/{name}", openapi_extra=_body_openapi(VizToken))
@answers_refusals
def put_token(
    scope: Scope, run_id: str, name: TokenName, body: VizToken = Depends(_body(VizToken))
) -> dict:
    run = scope.run(run_id)
    result = runs.rotate_token(
        scope.db, run, name, body.value, body.previous_version, utc_now_naive()
    )
    scope.db.commit()
    return result


@viz_agent_ingest_router.post(RUN + "/progress", openapi_extra=_body_openapi(VizProgress))
@answers_refusals
def progress(
    request: Request, scope: Scope, run_id: str, body: VizProgress = Depends(_body(VizProgress))
) -> dict:
    run = scope.run(run_id, progress=True)
    scope.check(request, body)
    result = runs.progress(scope.db, run, body, utc_now_naive())
    scope.db.commit()
    return result


@viz_agent_ingest_router.put(CHART, openapi_extra=_body_openapi(VizChart))
@answers_refusals
def chart(
    request: Request, scope: Scope, run_id: str, question_key: ChartKey, ask: int,
    tool_key: ToolPath, body: VizChart = Depends(_body(VizChart, "viz_agent_chart_max_bytes")),
) -> dict:
    run = scope.run(run_id)
    scope.check(request, body)
    result = runs.save_chart(scope.db, run, question_key, ask, tool_key, body, utc_now_naive())
    scope.db.commit()
    return result


@viz_agent_ingest_router.put(CHART + "/picture", status_code=204)
@answers_refusals
def put_picture(
    request: Request, scope: Scope, run_id: str, question_key: ChartKey, ask: int,
    tool_key: ToolPath, width: int = Header(alias="X-Qym-Width", ge=1, le=16384),
    height: int = Header(alias="X-Qym-Height", ge=1, le=16384),
    data: bytes = Depends(_picture),
) -> Response:
    run = scope.run(run_id)
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    runs.save_picture(
        scope.db, run, question_key, ask, tool_key, data, content_type, width, height, utc_now_naive()
    )
    scope.db.commit()
    return Response(status_code=204)


@viz_agent_ingest_router.put("/page-templates/{sha256}", status_code=204)
@answers_refusals
def put_page_template(
    request: Request, scope: Scope, sha256: str, data: bytes = Depends(_template),
) -> Response:
    scope.chosen_worker()
    pages.save_template(
        scope.db, scope.project_id, sha256, data, utc_now_naive(),
        bearer=request.headers["authorization"].split()[-1],
    )
    scope.db.commit()
    return Response(status_code=204)


@viz_agent_ingest_router.put(CHART + "/page", status_code=204, openapi_extra=_body_openapi(VizPage))
@answers_refusals
def put_page(
    request: Request, scope: Scope, run_id: str, question_key: ChartKey, ask: int,
    tool_key: ToolPath, upload: tuple[VizPage, int] = Depends(_page),
) -> Response:
    run = scope.run(run_id)
    body, size = upload
    scope.check(request, body)
    pages.save_page(scope.db, run, question_key, ask, tool_key, body, size, utc_now_naive())
    scope.db.commit()
    return Response(status_code=204)
