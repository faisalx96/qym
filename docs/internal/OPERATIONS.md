# Operations: storage, retention, maintenance, recovery, and Evaluation Service experiments

Production runs on Kubernetes (image → Harbor → Helm values → ArgoCD). There is no
shell on the database host, so every operation below is driven from **values.yaml**
(environment variables) or the **Admin → Maintenance** page in the platform UI.

The Evaluation Service runbook (dispatcher, environments, queue triage) is in
[Evaluation Service experiments](#evaluation-service-experiments) at the end of this file.

## How the pieces fit

| Component | What it does | Where |
|---|---|---|
| API pod(s) | Serve HTTP; apply Alembic migrations on start; run the dashboard summary backfill, maintenance jobs, and hourly retention | `QYM_ROLE=all` (default) |
| Worker pod (optional) | Runs the background loops in a separate process | `QYM_ROLE=worker`, `QYM_SKIP_MIGRATIONS=1`, command `python -m qym_platform.worker`; set `QYM_ROLE=api` on the API |
| Web processes (optional) | Several uvicorn processes serve HTTP in one API pod; with `QYM_ROLE=all` one extra process in the same pod runs the background loops | `QYM_WEB_WORKERS=N` (default `1`) |
| Service split (optional) | main (UI + API), ingestion (SDK write path) and workers (loops + queued jobs) as three services behind ingress rules | `QYM_SERVICE=main\|ingestion\|workers`; see [Service split deployment](#service-split-deployment) |
| Maintenance jobs | Reclaim, index builds, span copy, and purges. Progress is saved between steps. Final legacy verification and DROP share one transaction. Each job declares its params (key, type, default; `job_kinds` in `GET /api/admin/maintenance`, listed under the form). The API answers 400 for an undeclared key, a wrong type or range, or a table, index or constraint name that does not match `^[a-z_][a-z0-9_]*$` or does not exist. `create_deferred_indexes` takes only the index names that migrations defer: their columns and `WHERE` come from code | `Admin → Maintenance`, `GET/POST /api/admin/maintenance/jobs` |
| Maintenance mode | Ingest answers `503 Retry-After: 60`; SDKs buffer (16 MiB RAM + 256 MiB disk) and retry; UI stays readable | `QYM_MAINTENANCE_MODE=1` |

The default deployment is unchanged: `QYM_ROLE=all` runs the API and both loops in
one process. The separate worker pod is an option for isolating long maintenance
jobs from API restarts and probes, or for running several API replicas without
duplicating the background loops. Both layouts are safe: database leases make
sure one process runs a given job.

## Environment variables (new)

| Variable | Default | Meaning |
|---|---|---|
| `QYM_ROLE` | `all` | `api`, `worker`, or `all` |
| `QYM_WEB_WORKERS` | `1` | HTTP processes per API pod. Above 1, see "Several web processes in one pod" |
| `QYM_MAINTENANCE_MODE` | `false` | Reject ingest with 503 during a window |
| `QYM_LIVE_RETENTION_DAYS` | `180` | Days of live turns, scores and canary checks to retain; day rows have a separate two-year retention |
| `QYM_LIVE_CHART_IMAGE_RETENTION_DAYS` | `30` | Days a live chart screenshot is kept after its upload; the turn and its scores stay for `QYM_LIVE_RETENTION_DAYS` |
| `QYM_LIVE_STALE_AFTER_SECONDS` | `300` | Seconds since the last received heartbeat before a live evaluation worker is shown as stale |
| `QYM_LIVE_TURN_BATCH_MAX` | `100` | Maximum number of turns accepted in one live ingest batch |
| `QYM_LIVE_DETAIL_MAX_BYTES` | `524288` | Maximum serialized bytes of a live turn's detail; larger detail is dropped and flagged in its summary |
| `QYM_LIVE_TREND_MAX_DAYS` | `90` | Maximum number of days returned by the live overview trend |
| `QYM_VIZ_AGENT_ENABLED` | `true` | `false` switches the Viz agent area off: its menu entry disappears, its page and worker routes answer `404` "Viz agent is switched off", maintenance stops an active run, and stored runs stay in the database (their retention pauses) |
| `QYM_VIZ_AGENT_WORKER_FRESH_SECONDS` / `QYM_VIZ_AGENT_STALE_AFTER_SECONDS` | `30` / `120` | The worker counts as connected while its last heartbeat is at most this old. A run whose worker has been silent for the second value is shown as waiting for the worker and continues when it returns |
| `QYM_VIZ_AGENT_PICTURE_MAX_BYTES` / `QYM_VIZ_AGENT_CHART_MAX_BYTES` | `2097152` / `524288` | Body caps of one chart picture and of one chart's result. The worker receives both as limits |
| `QYM_VIZ_AGENT_PICTURE_RETENTION_DAYS` / `QYM_VIZ_AGENT_RETENTION_DAYS` | `730` / `730` | Chart pictures are deleted this many days after they arrived, a whole run this many days after it ended. A run that has not ended is never deleted |
| `QYM_PERFORMANCE_ENABLED` | `true` | `false` switches the Performance area off: its page routes and the runner routes answer `404` "Performance is switched off", nothing new starts, and stored runs stay in the database (retention keeps running). See "Performance runner" |
| `QYM_PERFORMANCE_STARTS_PER_HOUR` | `20` | Performance runs one person may start per hour (`0` disables the limit) |
| `QYM_PERFORMANCE_MAX_USERS` / `QYM_PERFORMANCE_MAX_DURATION_SECONDS` | `200` / `28800` | Platform limits of a performance plan: highest number of simulated users, longest planned run (8 hours; minimum 60). A target's own limits, set by a Manager, cannot exceed them |
| `QYM_PERFORMANCE_RUNNER_FRESH_SECONDS` | `30` | The performance runner counts as connected, and a run may start, while its last heartbeat is at most this old (it sends one every 10 s; minimum 20) |
| `QYM_PERFORMANCE_STALE_AFTER_SECONDS` | `120` | A claimed performance run with no sign of life from its runner for this long ends as `interrupted` and never runs again (minimum 30) |
| `QYM_PERFORMANCE_QUEUE_TIMEOUT_SECONDS` | `600` | A started performance run that no runner claimed for this long ends as `expired` (minimum 30) |
| `QYM_PERFORMANCE_LATE_WINDOW_SECONDS` | `600` | After a performance run ends, whatever its state, its questions, log lines, result, report file and a rotated token are still accepted from the runner that claimed it for this long |
| `QYM_PERFORMANCE_DETAIL_RETENTION_DAYS` / `QYM_PERFORMANCE_REPORT_RETENTION_DAYS` / `QYM_PERFORMANCE_RETENTION_DAYS` / `QYM_PERFORMANCE_EVENTS_RETENTION_DAYS` | `90` / `180` / `730` / `30` | Performance retention, hourly by the maintenance loop: a run's questions and log lines that many days after the run ended, its report file after the day it arrived, the run itself with its result and everything else of it after the run ended, runner events after their own time. A run that has not ended is never deleted; targets, their tokens and the runner are kept |
| `QYM_PERFORMANCE_INFO_MAX_BYTES` / `QYM_PERFORMANCE_PROGRESS_MAX_BYTES` / `QYM_PERFORMANCE_SUMMARY_MAX_BYTES` / `QYM_PERFORMANCE_REPORT_MAX_BYTES` | `8192` / `65536` / `262144` / `5242880` | Body caps of the runner's registration, progress report, result and report file (the file in uncompressed UTF-8 bytes) |
| `QYM_PERFORMANCE_QUESTIONS_BATCH_MAX` / `QYM_PERFORMANCE_QUESTIONS_MAX_BYTES` / `QYM_PERFORMANCE_QUESTIONS_PER_RUN_MAX` | `200` / `1048576` / `50000` | Finished questions per request (at most 1000), bytes per request, questions stored per run |
| `QYM_PERFORMANCE_LOG_BATCH_MAX` / `QYM_PERFORMANCE_LOG_MAX_BYTES` / `QYM_PERFORMANCE_LOG_LINES_PER_RUN_MAX` | `500` / `262144` / `50000` | Log lines per request (at most 5000), bytes per request, log lines stored per run |
| `QYM_PERFORMANCE_EVENTS_BATCH_MAX` / `QYM_PERFORMANCE_EVENTS_MAX_BYTES` | `100` / `262144` | Runner events per request (at most 1000), bytes per request |
| `QYM_PERFORMANCE_QUESTION_CHARS_MAX` / `QYM_PERFORMANCE_ANSWER_CHARS_MAX` / `QYM_PERFORMANCE_LOG_MESSAGE_CHARS_MAX` | `2000` / `1000` / `2000` | Characters qym keeps of a question, of an answer, and of a log message or error text (minimum 100 each). The control document repeats every performance cap to the runner as `limits` |
| `QYM_EVENT_LOG_MODE` | `full` | `structural` drops item/metric bodies from `run_events` (bodies live in `run_items`/attempts/scores). Enable after the new image is live |
| `QYM_SPAN_MAX_BYTES` | `1048576` | Safety ceiling per span; larger spans keep scalar attributes only and are flagged |
| `QYM_SPAN_RETENTION_DAYS` | `60` | Raw traces older than this are dropped by partition (0 = keep forever) |
| `QYM_SPAN_PARTITION_DAYS_AHEAD` | `14` | Daily `spans` partitions kept created this many days ahead (hourly retention pass) |
| `QYM_DELETED_RUN_GRACE_DAYS` | `30` | Soft-deleted runs are hard-deleted after this; time their project spends archived does not count |
| `QYM_PROXY_SHARED_SECRET` | empty | `proxy_headers` only: the value the authentication proxy sends in `X-Qym-Proxy-Secret`. Required outside dev/test/local. See "UI authentication at startup" |
| `QYM_AUTH_LOCAL_SIGNUP` | `false` | Email/password self sign-up; off means admins add people (open only while no active admin exists) |
| `QYM_AUTH_LOGIN_MAX_FAILURES_PER_EMAIL` / `..._PER_CLIENT` / `QYM_AUTH_LOGIN_FAILURE_WINDOW_SECONDS` | `5` / `30` / `300` | Failed password sign-ins before `429`. `..._PER_EMAIL` counts one email from one client address and refuses only that client, so the right password from another client still works; `..._PER_CLIENT` counts one address over all emails. "Account already exists" answers at sign-up count only against the client. An attempt counts as a failure from the moment it passes the check until its password proves right, so concurrent attempts cannot get past a limit. All limits are counted per API process (with `QYM_WEB_WORKERS=N` each process counts on its own, so a pod allows up to N times the limit). uvicorn trusts `X-Forwarded-For` only from `FORWARDED_ALLOW_IPS` (default `127.0.0.1`): set `FORWARDED_ALLOW_IPS` (or `--forwarded-allow-ips=...` in `QYM_UVICORN_ARGS`) to the ingress/pod CIDR, otherwise every client shares the ingress address and the per-client limit applies to all of them together. The API logs a warning at startup when password sign-in is on outside dev/test and neither is set |
| `QYM_AUTH_LOGIN_EMAIL_CEILING` / `QYM_AUTH_LOGIN_EMAIL_CEILING_WINDOW_SECONDS` | `50` / `900` | Failed password sign-ins for one email from all clients together; past it, password sign-in for that email answers `429` from every client, even with the right password, until failures age out. Counted per API process |
| `QYM_DB_POOL_SIZE` / `QYM_DB_MAX_OVERFLOW` | `10` / `10` | API connection pool |
| `QYM_HTTP_THREADPOOL_SIZE` | `0` (= `QYM_DB_POOL_SIZE` + `QYM_DB_MAX_OVERFLOW`) | Threads for sync request handlers, per web process. AnyIO's default (40) exceeded the API pool, so under load the extra threads waited `QYM_DB_POOL_TIMEOUT_SECONDS` and failed with pool timeouts; capped, extra requests queue for a thread instead. Raise the pool and this together, keeping pods x processes x pool under `max_connections` |
| `QYM_MIGRATION_LOCK_TIMEOUT` | `10s` | `lock_timeout` for the migration session (`0` disables). See "Migrations and large tables" |
| `QYM_FEEDBACK_MESSAGES_PER_HOUR` / `QYM_FEEDBACK_DRAFTS_PER_DAY` | `30` / `5` | Feedback assistant limits per user (0 disables); see "Feedback assistant" |
| `QYM_PRODUCT_EVAL_MAX_RETAINED_JOBS` | `100` | Finished product evals kept in each process's memory; older ones are served from `background_jobs` |
| `QYM_DB_WORKER_POOL_SIZE` / `QYM_DB_WORKER_MAX_OVERFLOW` | `3` / `2` | Worker pool |
| `QYM_DB_ASYNC_DRIVER` / `QYM_DATABASE_ASYNC_URL` | `auto` / empty | The async engine behind the `async def` request handlers (environment create/test/refresh, versioning details and tasks, feedback turns, orphan cancel, analysis document upload). `auto` derives the async URL from `QYM_DATABASE_URL` with `asyncpg` (or `psycopg` v3) when the package is installed (the image installs the `[async]` extra); `off`, or no driver, makes those handlers run their database work on the request thread pool instead, like the sync handlers. The async pool uses the API pool sizes and timeouts and reports `application_name=qym-api-async`. `QYM_DATABASE_ASYNC_URL` names the URL outright (same database, async driver). See "Async database driver" |
| `QYM_INGEST_WRITE_BATCH_SIZE` | `400` | Rows per statement when one ingest batch writes `run_events` and `spans`, and ids per IN-list when it looks up existing rows. Lower it when a proxy or `work_mem` limits statement size; raise it for fewer round trips on very large batches |
| `QYM_DASHBOARD_WORKER_INTERVAL_SECONDS` / `QYM_DASHBOARD_WORKER_MAX_PARTITIONS` / `QYM_DASHBOARD_WORKER_MAX_EVENTS` / `QYM_DASHBOARD_WORKER_BACKFILL_CHUNK` / `QYM_DASHBOARD_EVENT_PRUNE_INTERVAL_SECONDS` | `1` / `20` / `500` / `200` / `60` | The summary worker: idle poll interval, partitions serialized per tick, outbox events applied per partition transaction, source rows locked per backfill transaction, seconds between outbox prune passes. Ingest waits on the partition and bucket locks a partition transaction holds, so under heavy ingest lower `MAX_EVENTS` and `BACKFILL_CHUNK` (shorter locks) and raise the interval; to drain a backlog faster raise `MAX_PARTITIONS` and `MAX_EVENTS` |
| `QYM_DB_STATEMENT_TIMEOUT_MS` | `30000` | Per-statement guard on API connections |
| `QYM_DB_LOCK_TIMEOUT_MS` | `5000` | Lock-wait guard (all roles) |
| `QYM_DASHBOARD_LIVE_REFRESH_SECONDS` | `2` | How often the summary worker rebuilds a live run's dashboard numbers after its events committed. A rebuild never waits for a row held by another transaction (`NOWAIT`): it is skipped and retried after this interval, counted in the worker's `live_refresh_busy`. Raise it under heavy ingest |
| `QYM_FACTORY_LLM_CONCURRENCY` / `QYM_FACTORY_LLM_TIMEOUT_SECONDS` / `QYM_FACTORY_ANALYSIS_BATCH_ITEMS` | `4` / `180` / `25` | Data factory jobs: model calls in flight per job; seconds one model call may take before the client gives up (one retry follows; a job has no overall deadline, and its lease is renewed by a heartbeat while calls run); items one rule-analysis call reads (the prompt size). A slow model wants a smaller batch and lower concurrency before a longer timeout |
| `QYM_RUN_LIVE_REFRESH_SECONDS` | `15` | How often an open run page probes a live run (`/live-status`) and the floor of its row reloads. The page reads it from the run payload and every probe answer, so a change applies to every viewer on their next load. Each reload of a large repeat run costs the API a few hundred ms; raise this when many people watch long runs |
| `QYM_GC_THRESHOLD` | `20000,20,10` | Garbage-collector thresholds of each API process (Python's own are `700,10,10`). A heavy run's page allocates millions of short-lived objects; with Python's thresholds the collector took about a third of such a request. Set `700,10,10` to go back if memory grows |
| `QYM_REQUEST_TIMING` | `false` | `Server-Timing` header + per-request log line (logger `qym_platform.middleware.timing`, was `qym.timing`) |
| `QYM_LOG_LEVEL` | `INFO` | Platform log level (`DEBUG`, `INFO`, `WARNING`, `ERROR`). See "Logging" |
| `QYM_LOG_FORMAT` | `text` | `text` or `json` (one JSON object per line). See "Logging" |
| `QYM_MAX_UPLOAD_BYTES` | `104857600` (100 MB) | Largest file a dataset or run upload may carry. Larger multipart bodies get 413 before they are parsed (so they never reach `/tmp`); a multipart request without `Content-Length` gets 411 |
| `QYM_PLATFORM_EVENT_SPILL_BYTES` | `0` in the image (SDK default 256 MB) | Disk overflow for run-event streams. `0` never spills: events wait in memory (16 MB) instead of being written to `/tmp` |
| `QYM_PLATFORM_REQUEST_TIMEOUT` | `60` | SDK client timeout (s) for a mid-run event batch POST. Keep it above the platform's statement timeout (30 s) so the SDK never re-sends a batch the server is still applying |
| `QYM_PLATFORM_DRAIN_REQUEST_TIMEOUT` | `45` | SDK client timeout (s) for batch POSTs while a run drains at close, and for direct sends (`run_completed`, Ctrl+C `STOPPED`) |
| `QYM_PLATFORM_FLUSH_INTERVAL` | `1.0` | SDK cadence (s) for flushing a partly filled batch. It stretches up to 5 s while POSTs take over 1 s; full batches (200 events / 2 MB) still go at once |
| `QYM_PLATFORM_MAX_FIELD_BYTES` | `262144` (256 KB) | Largest string (task output, input, span attribute) the SDK uploads in a run event; longer ones are cut and marked `…[truncated by qym: N bytes omitted]`, and the event payload carries `_qym_truncated`. `0` disables the cap. Local results keep full values |
| `INSIGHTOR_TIMINGS_FILE` | unset | Opt-in JSONL file for `insightor_eval.py` timings. Unset, timings are DEBUG log lines; point it at a mounted volume if you need the file |

## UI authentication at startup

The UI app (`QYM_SERVICE` `all` or `main`) does not start when `QYM_ENVIRONMENT`
is not `dev`, `development`, `local`, `test` or `testing` and one of these is true:

- `QYM_AUTH_MODE` is `none` (every visitor is an admin), empty, or not one of
  `none`, `proxy_headers`, `oidc`.
- `QYM_AUTH_MODE` is `proxy_headers` and `QYM_PROXY_SHARED_SECRET` is empty.

The startup error names the variable. Ingestion and workers do not check it:
they serve no UI identity.

In `proxy_headers` mode the platform reads `X-User-Email` / `X-Email` only from a
request that carries `QYM_PROXY_SHARED_SECRET` in the `X-Qym-Proxy-Secret` header
(compared in constant time). A request without it gets 401, and no user is
created for it. Configure the authentication proxy to set the header on every
request it forwards, so it replaces any value a client sends (nginx:
`proxy_set_header X-Qym-Proxy-Secret "<secret>";`). Keep the secret in a
Kubernetes Secret, not in the values file. Identity headers count only in
`proxy_headers` mode. With `oidc` and with an unknown mode they are ignored.

Before you deploy this release, check the values of every UI Deployment:

1. Set `QYM_ENVIRONMENT` to a deployment value such as `production`. The default
   `dev` turns these checks off.
2. Set `QYM_AUTH_MODE` to `oidc` or `proxy_headers`. For password sign-in only,
   use `oidc` with `QYM_AUTH_LOCAL_ENABLED=true` and no provider.
3. With `proxy_headers`, add `QYM_PROXY_SHARED_SECRET` and configure the proxy to
   send it.

The base `docker/docker-compose.yml` now defaults `QYM_AUTH_MODE` to
`proxy_headers` and passes `QYM_PROXY_SHARED_SECRET`. The dev override
(`docker-compose.dev.yml`) defaults `QYM_ENVIRONMENT` to `dev`, so a local
`QYM_AUTH_MODE=none` setup still starts.

## Feedback assistant

AI-assisted feedback (Feedback in the sidebar, `/v1/feedback*`) needs one **platform-level** connection to an
OpenAI-compatible model that supports tool calls: **Admin, Feedback agent** (base URL, model, API key, a **Test
connection** button). It is independent of project LLM connections.

- **Encryption.** The key is stored encrypted with `QYM_LLM_CONFIG_ENCRYPTION_KEY` (the same key and rotation as project
  connections; `python -m qym_platform.tools.reencrypt_llm_keys` re-encrypts it too). Without that variable the page says
  so and saving is refused (`400 encryption_not_configured`). The key is never returned (only its last four characters),
  never logged and never written to a message or an audit entry. Base URLs follow the project rule: `https://`, and a
  private address only with `QYM_ALLOW_PRIVATE_LLM_BASE_URLS=true`.
- **Behaviour settings** (same page, stored in `feedback_agent_connection`): *Keep drafts for (days)* (1 to 365, default 30) and
  *Most messages per request* (6 to 100, default 30).
- **Retention.** The hourly maintenance pass deletes drafts idle longer than the setting, with their messages, and writes one
  `feedback.drafts_purged` audit entry with the count. Submitted requests are never deleted by it.
- **Rate limits** (per user): 30 messages per hour (`QYM_FEEDBACK_MESSAGES_PER_HOUR`) and 5 new requests per day
  (`QYM_FEEDBACK_DRAFTS_PER_DAY`); `0` disables a limit; over it answers `429` with `Retry-After`.
- **Streaming.** A turn answers `text/event-stream` (a `: ping` comment every 15 s). Behind a proxy, disable response buffering for
  `/v1/feedback/*/messages` and `/turn` (`X-Accel-Buffering: no` is sent). A turn finishes and is stored even if the browser leaves.
- **Knowledge pack.** The `platform` documentation cards are the committed file
  `packages/platform/qym_platform/feedback_agent/knowledge_platform.json`, generated from `docs/USER_GUIDE.md` and the in-app
  guide by `python -m qym_platform.tools.build_feedback_pack` (`--check` fails when stale; a test does the same). Rebuild it after
  editing those documents.
- **Audit actions** (entity `feedback_request`): `feedback.confirmed`, `.status_changed`, `.declined`, `.priority_revised`,
  `.complexity_revised`, `.duplicate_marked`, `.duplicate_cleared`, `.draft_deleted`, `.drafts_purged`, `.export` (format, filter and row
  count, never the rows) and `feedback.agent_connection_updated`, `_tested`, `_removed`.
- **Export.** `GET /v1/feedback/export?format=csv|xlsx|json|jsonl` (administrators) uses `openpyxl` for `.xlsx`.
- **Migration `0091`** adds four empty tables (instant DDL); it follows `0090`.
- **Migration `0093`** adds `eval_experiment_jobs.priority` (nullable `VARCHAR(10)`, quick DDL) and backfills it from each job's stored request body (else the experiment's priority). Every new job stores its resolved priority; a launch may carry `job_priorities` (one entry per run that differs), validated per job against its environment's `max_priority`, the manager rule and the preemption acknowledgement.
- **Migration `0092`** adds `api_keys.kind` and `api_keys.experiment_id` (quick DDL) and marks the keys minted for experiments (referenced by `eval_experiments.qym_api_key_id` and named `Evaluation Service · …`) as `kind = 'experiment'` with scopes `runs:write` + `datasets:read`. Only those keys have their scopes enforced; user keys stay unscoped.

## Logging

Every platform module logs through `qym_platform.log` (`logger =
get_logger(__name__)`), so all records sit under the `qym_platform` logger tree
(for example `qym_platform.services.eval_dispatcher`). Each process configures
logging once at start: the API, ingestion and workers app factories,
`python -m qym_platform.worker`, `python -m qym_platform.serve` and the
`qym-platform` CLI. Output goes to stderr (container logs).

- **Level**: `QYM_LOG_LEVEL` (default `INFO`). Lifecycle and state changes
  (runs created/stopped, jobs claimed/finished, workers started/stopped,
  migrations) log at INFO, recoverable problems at WARNING, failures at ERROR
  with their full traceback. Per-item ingest detail is DEBUG only.
- **Format**: `QYM_LOG_FORMAT=text` (default) prints
  `<time> <LEVEL> <logger> [<request id>] <message>` and the traceback below it.
  `QYM_LOG_FORMAT=json` prints one object per line with `timestamp` (UTC),
  `level`, `logger`, `message`, `service` (`QYM_SERVICE`, else `QYM_ROLE`),
  `request_id` (during an HTTP request), `exc_info` (the traceback as one
  string) and any structured fields such as `run_id`. With `json`, uvicorn's
  own `uvicorn` / `uvicorn.access` lines use the same format; Alembic's
  migration output does too.
- **Request ids**: every HTTP response carries `X-Request-ID`. A caller's
  `X-Request-ID` (up to 128 characters of `A-Z a-z 0-9 . _ : -`) is kept,
  otherwise a new id is generated; every log line written while the request runs
  carries it, so an ingress or SDK id can be followed into the platform logs.
- **Unhandled errors**: an exception that escapes a route is logged once by
  `qym_platform.middleware.request_context` as `unhandled error method=… path=…
  request_id=… status=500` with its traceback. The response body is unchanged
  (`Internal Server Error`); uvicorn may print its own `Exception in ASGI
  application` line as well.
- **Secrets**: lines are redacted before they are written. Bearer/Basic
  credentials, `Authorization` headers, `…api_key=`, `…token=`, `…secret=`,
  `password=` style pairs (in text, JSON or Python reprs), passwords in URLs
  (`postgresql://user:…@host`), launch tokens (`qlt_…`) and `sk-…` keys become
  `[REDACTED]`, in messages, structured fields and tracebacks. Code still must
  not log credentials or request bodies on purpose; the filter is the safety
  net.

## Container filesystem (read-only)

The image runs as an unprivileged user (`qym`, uid 10001) and never writes into
its own filesystem: everything durable is in Postgres, logs go to stdout. Run it
with a **read-only root filesystem** and a small **tmpfs at `/tmp`** (multipart
upload parsing and `HOME` use it). `docker/docker-compose.yml` does this for
`api` and `worker`. On Kubernetes:

```yaml
securityContext:
  runAsNonRoot: true
  runAsUser: 10001
  readOnlyRootFilesystem: true
  allowPrivilegeEscalation: false
volumeMounts:
  - { name: tmp, mountPath: /tmp }
volumes:
  - name: tmp
    emptyDir: { medium: Memory, sizeLimit: 512Mi }   # keep it above QYM_MAX_UPLOAD_BYTES
```

A component that tries to write anywhere else now fails loudly
(`Read-only file system`) instead of filling the container layer.

## Storage model after this release

- `spans` — one row per span, **partitioned daily by `run_created_at`**, jsonb + LZ4.
  Retention = drop partition. Partitions are named `spans_yYYYYmMMdDD`; monthly
  ones (`spans_yYYYYmMM`) from before migration `0085` stay and coexist (see
  "Span partitions" below). Scalar columns (`oi_kind`, `usage_scope`, `model_name`,
  `tool_name`, `token_*`) serve statistics without touching the JSON.
- `run_events` — structural history only (no `span_completed` rows). bigint id, jsonb.
- Deleting a run hides it immediately. After the grace period, purge locks and
  rechecks the run before deleting it. A restore that commits first prevents purge;
  a restore after purge returns 404. Purge waits for dashboard deletion publication
  and for `spans_legacy` to be removed. It resumes after those steps finish.
- Purge skips deleted runs whose project is archived (Restore refuses them too).
  `projects.archived_at` records when the pause started; unarchiving moves each
  deleted run's `runs.purge_clock_started_at` forward by the time since, so its
  grace period resumes where it stopped. Deleted Runs shows "Purge paused while
  the project is archived" instead of a date. An archived project with runs in
  Trash therefore cannot be deleted until it is unarchived and they are purged.
- Purging runs does not make the database smaller. PostgreSQL keeps the freed
  rows as free space inside each table, and `VACUUM` (autovacuum or the
  `vacuum_analyze` job) makes it reusable by new runs. To give the space back to
  the disk, run the `reclaim_space` job: it runs `VACUUM (FULL, ANALYZE)` on each
  table it is given (default: the tables a purge empties), one table or span
  partition per step, and logs the size before and after. Each rewrite locks its
  table and needs free disk for a full copy of it, so the job refuses to start
  without `QYM_MAINTENANCE_MODE=1`. Dropping expired span partitions
  (`run_retention`) frees disk at once and needs no rewrite.

## Migrations and large tables

The combined migration chain has one head, `0110`, following `0050` through
`0051`–`0085`. Migrations run before API readiness. Large storage rewrites and index
builds are deferred to maintenance jobs. Migration `0057` also backfills existing
pass approvals in bounded batches within its migration transaction; measure its
startup time on a populated copy before setting deployment readiness deadlines.
Migrations `0058`–`0084`, `0086`–`0097`, `0099`, `0100` and `0102`–`0110` are quick DDL or small job/queue inserts.
`0098` builds one partial index on `dashboard_change_events`; when that table is over
256 MB it queues the build (`create_deferred_indexes`, CONCURRENTLY) instead.
`0101` builds two covering indexes (`run_item_pass_scores`, and `spans` on every partition);
for a table over 256 MB it queues `create_deferred_indexes` instead, which also vacuums
the finished span partitions.

`create_deferred_indexes` builds one span partition per step and attaches it at once,
so a stopped or failed job keeps its progress: start it again and it continues.
`CREATE INDEX CONCURRENTLY` waits for every older transaction; the job waits up to
10 minutes, then pauses (30 s, 60 s, … up to 2 min) and tries again, 8 times, before it fails.
While a step runs the worker renews its lease every 30 s, so a second worker never
runs the same job. An INVALID index that a stopped build left is dropped
(`DROP INDEX CONCURRENTLY`) and built again. `Admin → Maintenance` shows **Index health**:
each deferred index that is missing, INVALID, or on only some span partitions, with
a button that queues the build. The tab's database statistics skip the spans sample
and stop each scan after 10 s, so the tab cannot hold up an index build.
`0085` switches `spans` to daily partitions; it locks `spans` for an instant only
to drop still-empty monthly partitions that start after today.

On PostgreSQL every `alembic upgrade` takes a per-schema advisory lock, so
replicas that start together migrate one at a time (the others wait, then find
nothing to do), and sets `lock_timeout` to `QYM_MIGRATION_LOCK_TIMEOUT`
(default `10s`). A DDL statement that cannot get its lock in time fails the
start and the container restarts and retries, instead of queueing every query
on that table behind it. With more than one API replica, prefer running the
migration once per release as its own job (same image, command
`alembic -c packages/platform/qym_platform/migrations/alembic.ini upgrade head`,
for example a Helm pre-upgrade hook) and set `QYM_SKIP_MIGRATIONS=1` on every
replica and worker.

| Migration | Work during startup | Deferred job (if table is large) |
|---|---|---|
| 0051 | `maintenance_jobs` table; drops 3 redundant indexes | `create_deferred_indexes` — `ix_run_events_run_type_seq` |
| 0052 | — | `alter_column_types` — bigint/jsonb rewrite (run in maintenance mode) |
| 0053 | new partitioned `spans`, old table → `spans_legacy` | `migrate_spans` (you queue it), then `drop_legacy_spans` |
| 0054 | cascading FKs `NOT VALID` | `validate_foreign_keys` |
| 0055 | — | `create_deferred_indexes` — extrema partial indexes |
| 0056 | `dashboard_run_dimensions.hidden_at` | None |
| 0057 | Pass review scope, deleted-pass marker, index, and approval/catalog backfill | Runs during migration |
| 0058 | Marks ready dashboard partitions pending | None: the worker republishes each summary from its numeric records (no source rescan) |
| 0059 | `local_auth_credentials.must_change_password` | None |
| 0060 | Marks ready dashboard partitions pending (run means count scorer errors as 0) | None: summary republish, as 0058; `SUMMARY_SHAPE` 5 refreshes the rest |
| 0061 | Empty `user_sessions` table | None. Every signed-in user signs in once after the upgrade |
| 0062 | Empty `run_workflow_events` table, nullable `approvals.execution_status` | None |
| 0063 | `run_metric_specs.direction` nullable, `run_metric_specs.is_primary` | `reclassify_metric_errors` — **queued, runs by itself**: rebuilds runs whose verdict reasons were counted as scorer errors, and marks repeat passes whose task failed after a metric was scored |
| 0064 | — | `project_item_failure_events` — **queued, runs by itself**: rebuilds repeat runs with a pass that failed only through an `item_failed` event |
| 0065 | Nullable `projects.archived_at` and `runs.purge_clock_started_at`; sets `archived_at` on projects already archived (a handful of rows) | None: Trash purging pauses for archived projects from now on |
| 0066 | Empty `background_jobs` table (shared job state for several web processes) | None |
| 0067 | `projects.correction_approvers` (default `members`) and `projects.correction_require_different_reviewer` (default false), constant defaults on the small projects table; nullable `run_workflow_events.on_behalf_of_user_id` | None: every project keeps today's review behaviour until a manager changes it |
| 0068 | Nullable `dataset_items.search_text`, `dataset_versions.change_counts`, `datasets.deleted_by_user_id` | `backfill_dataset_search_text` — **queued, runs by itself** (on every database, an empty one included, since the job also builds the index): fills search text in id windows (one statement per 500-item window), stores lineage counts of published versions, builds the small partial index `ix_dataset_items_unindexed_version` CONCURRENTLY, then runs `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public` and builds `ix_dataset_items_search_trgm` CONCURRENTLY. Without the privilege to create the extension it logs that and skips the trigram index; search stays correct, only unindexed. Until the job reaches a row, search rebuilds that row's text on read; results match except a search for a JSON fragment spanning several keys of one object, whose key order PostgreSQL's JSONB text may differ. If the job ever failed (Admin → Maintenance shows it), start `backfill_dataset_search_text` again there: it resumes and is safe to repeat |
| 0069 | Empty `dashboard_run_overview` (each run's overview inputs) and `dashboard_overview_snapshots` (the overview shared by every process and pod) tables | `backfill_dashboard_overview` — **queued, runs by itself** (on every database; on SQLite, or with no runs, it finishes at once): stores each run's overview inputs in run-key windows (one statement per 500-run window; about 0.4 s per 1,000 runs on the perf lab). Until it reaches a run, the overview reads that run's JSON, with the same numbers; the summary worker stores every run it publishes from the start. Resumable and safe to start again from Admin → Maintenance |
| 0070 | — (one job insert) | `build_runs_search_index` — **queued, runs by itself**: runs `CREATE EXTENSION IF NOT EXISTS pg_trgm SCHEMA public`, then builds `ix_dashboard_run_dimensions_search_trgm` (the Runs search box) CONCURRENTLY. Without the privilege to create the extension it logs "runs search index skipped" and finishes; the search stays correct, only unindexed. Safe to start again: it rebuilds the index |
| 0108 | Nine empty performance tables: `performance_runners`, `performance_targets`, `performance_target_tokens`, `performance_runs`, `performance_questions`, `performance_dashboard_steps`, `performance_log_lines`, `performance_reports`, `performance_events` (questions, dashboard steps, log lines and the report go with their run, tokens with their target, events with their runner, by `ON DELETE CASCADE`; partial unique indexes allow one queued or active run per runner and per target, and one name and one address per project among targets that are not archived) | None. Quick DDL, nothing to backfill |
| 0109 | Six empty tables for Viz agent workers, settings, runs, charts, pictures and reviews. A partial unique index allows one active run per project. | None. Quick DDL, nothing to backfill |
| 0110 | Viz agent chart links, site display and renderer details, plus empty tables for live pages and shared templates. | None. Quick DDL, nothing to backfill |
| 0107 | `factory_rules.bridge_to_groups` (the groups a bridge rule opens, JSON list) | Data: the `bridge` rows of `factory_rule_links` are deleted and bridge rules become plain rules (name their groups again, or run the analysis). Small table, quick |
| 0106 | `bookmark_groups` (a user's named folder of bookmarks in a project, pinned or not) and `run_bookmarks.group_id`; `run_bookmarks.pinned` / `pinned_at` dropped | Data: one `General` group per author and project is created and every existing bookmark filed in it (a pinned bookmark pins that group). Small tables, quick |
| 0105 | Six empty data factory tables: `data_factories`, `factory_grants`, `factory_rule_categories`, `factory_rules`, `factory_rule_links`, `factory_jobs` (rows go with their factory, a factory with its dataset, by `ON DELETE CASCADE`) | None. Quick DDL, nothing to backfill. The factory worker loop (`services/data_factory.py`) starts with the API in `all` mode and with the workers service in split mode |
| 0104 | Empty `run_bookmarks` table (a user's bookmark of a run with a markdown note, private or public, pinned or not; rows go with the run and the user by `ON DELETE CASCADE`) | None. Quick DDL, nothing to backfill |
| 0103 | Empty `live_chart_snapshots` (the drawn chart of a live turn as compressed text; FK to the turn `ON DELETE CASCADE`) and `live_chart_styles` (one stylesheet per source and content hash; FK to the source `ON DELETE CASCADE`) | None: PNG uploads work as before |
| 0102 | `projectrole` gains `VIEWER` (Postgres `ALTER TYPE ... ADD VALUE`, outside the transaction; no rewrite) | None. Managers can now give a member the Viewer role (C033) |
| 0101 | Covering indexes `ix_run_item_pass_scores_cover` (`run_id, metric_name, item_id, pass_number` INCLUDE `score_numeric`) and `ix_span_run_start_cover` on every span partition (`run_id, start_time_ns` INCLUDE the columns step latency reads), so these reads are index-only (C073) | `create_deferred_indexes` — **queued, runs by itself** only for a table over 256 MB: builds each index CONCURRENTLY (span partitions one by one, attached to the parent index), then runs `VACUUM (ANALYZE)` on `run_item_pass_scores` and on the finished span partitions. About 0.6–0.7 GB of index for 3 M spans |
| 0100 | Empty `run_create_keys` (an `Idempotency-Key` of `POST /v1/runs` and the run it created, kept 24 hours; FK to the run `ON DELETE CASCADE`) | None: clients that send no key create runs as before |
| 0099 | Empty `run_step_latency_summaries` (the run page's step-latency summary of a run or a pass, keyed by run, pass and rollup, FK to the run `ON DELETE CASCADE`) | None: a summary is built and stored the first time it is read; a late span or a removed pass changes its fingerprint, and the next read builds it again |
| 0098 | Partial index `ix_dashboard_event_published` on `dashboard_change_events (source_version) WHERE published_at IS NOT NULL` (outbox retention, C074) | `create_deferred_indexes` — **queued, runs by itself** only when the table is over 256 MB: builds the index CONCURRENTLY. Smaller tables get it in the migration |
| 0097 | — (data only): one `production` row in `project_analysis_rule_aliases` for each project that has published analysis rule versions and no alias, pointing at the newest published version (the one that was live) | None. From now on a project's first publish sets its production version, and later publishes move it only with "Set as production" on (C016) |
| 0096 | Worker-control tables `live_worker_settings`, `live_jobs`, `live_worker_events` and six `live_sources` columns (quick DDL, no backfill) | None |
| 0095 | `live_chart_images` for screenshots attached to live turns (quick DDL, no backfill) | None |
| 0094 | `live_*` tables for the Live evaluation tab (quick DDL, no backfill) | None |
| 0093 | `eval_experiment_jobs.priority` (nullable, no default) | One pass over the existing jobs copies each job's priority from its stored body (one small update per job). |
| 0092 | `api_keys.kind` (constant default `user`), `api_keys.experiment_id` (nullable FK `ON DELETE SET NULL`, indexed) | Keys referenced by an experiment and named `Evaluation Service · …` become `experiment` keys with scopes `runs:write`, `datasets:read` (a handful of rows). |
| 0091 | Four empty tables: `feedback_requests`, `feedback_messages`, `feedback_request_events` and the singleton `feedback_agent_connection` (checks, indexes) | None: Feedback shows "not configured" until an administrator saves the connection in Admin → Feedback assistant. |
| 0090 | `eval_experiment_jobs.dataset_index` (constant default 0, `CHECK >= 0`); the unique key `uq_eval_experiment_job_attempt` widens to `(experiment_id, environment_id, combo_index, dataset_index, attempt)` (PostgreSQL alters in place; SQLite rebuilds the table and restores the run links) | None: existing jobs get `dataset_index = 0`. The downgrade refuses while any job has `dataset_index > 0` (a per-dataset fan-out) |
| 0089 | Empty `run_datasets` table (the dataset versions of a run over several datasets: one row per entry, FK to the run `ON DELETE CASCADE`, FKs to the dataset and version `ON DELETE SET NULL`); `runs.dataset_count` (constant default 1); `run_items.dataset_position` (nullable `SMALLINT`) | None: no backfill, every existing run reads as a single-dataset run; no index on `run_items` |
| 0088 | `eval_experiments.dataset_read_token_id` (nullable FK) / `dataset_read_token_encrypted` (nullable) / `latency_sensitive` (constant default false); `eval_environments.latency_sensitive_min_role` (constant default `member`); `dataset_read_tokens.kind` (constant default `admin`) / `experiment_id` (nullable FK); `eval_experiment_jobs.admitted_at` / `deferral_reason` (nullable), `deferrals` / `contaminated_attempts` (constant default 0) | None: existing experiments keep using the worker's own dataset read token until retried, nothing is latency-sensitive, every environment allows latency-sensitive runs to any member |
| 0087 | `datasets.access_mode` (constant default `project`), empty `dataset_grants` table, `dataset_items.disabled_at` / `disabled_by_user_id` (nullable) and `disabled_reason` (constant default empty) plus the index `(dataset_version_id, disabled_at)` | None: every dataset stays open to the whole project and every item stays active |
| 0086 | Empty `eval_environment_evaluator_schemas` table; `eval_environments.current_evaluator_schema_id` (nullable) and `evaluator_schema_status` (constant default `unknown`) | None: each environment fetches its evaluator schema on its next **Test**, schema refresh or selection in the launch form |
| 0085 | Drops still-empty monthly `spans` partitions that start after today (brief `ACCESS EXCLUSIVE` on `spans`, under `QYM_MIGRATION_LOCK_TIMEOUT`) and creates daily partitions for the next 14 days | None: the hourly retention pass keeps daily partitions ahead; see "Span partitions" |
| 0071 | Nullable `dashboard_run_dimensions.search_text` (instant) and one job insert, skipped while a `build_runs_search_index` job still waits to start | `build_runs_search_index` (this release's job does all of it) — **queued, runs by itself**: builds the partial index `ix_dashboard_run_dimensions_unsearchable` CONCURRENTLY, fills `search_text` in run-key windows (one statement per 500-run window), then rebuilds `ix_dashboard_run_dimensions_search_trgm` over `search_text` and the run ID, CONCURRENTLY. It replaces `0070`'s index over descriptor expressions, which made every descriptor rewrite of a live run a non-HOT update. Until it reaches a row, the search reads that row's names from its descriptor, with the same results. Without `pg_trgm` it fills the column, logs "runs search index skipped" and finishes. Resumable and safe to start again |

After `0060`/`0064` the dashboard worker republishes every ready summary once
(a "republish wave"; about 45 s per 600 runs on the perf lab, in the
background). Summaries of `SUMMARY_SHAPE` 5 (repeat-run means judge task
errors per pass; a completed run's items never received are counted apart as
`not_received_count`) are rebuilt from the same numeric records; no source
rows are read. `reclassify_metric_errors` and `project_item_failure_events`
request a full source rebuild only for the runs they find affected; estimate
the count before deploying (read-only, works on json and jsonb):

```sql
SELECT count(DISTINCT s.run_id) FROM run_item_scores s JOIN runs r ON r.id = s.run_id
WHERE r.deleted_at IS NULL AND s.meta->>'error' IS NOT NULL
  AND coalesce(lower(trim(s.meta->>'status')), '') NOT IN ('error', 'failed', 'timeout');
-- repeat for run_item_pass_scores
```

Both jobs commit one run at a time and retry a deadlock with the dashboard
worker; check Admin → Maintenance afterwards and re-queue a `failed` job.
`publish_ingest_flags` is **manual**: start it once so runs finished before
this release show the Incomplete tag in the runs list.

### Databases that ran the pre-release branch (old revision 0059)

The rebase onto #52 reused revision ids: the pre-release branch's `0059`
(run means) is not this release's `0059` (`local_auth_credentials.must_change_password`).
Alembic tracks only the id, so a database stamped with the old `0059` would
upgrade to head without an error and never get that column; password sign-in,
sign-up, password change and admin reset then fail with `UndefinedColumn`.

Recover only a database still at the old `0059`, before this version's API or
worker starts against it: their entrypoint runs `alembic upgrade head` first,
and stamping `0058` back after that upgrade makes the replay fail. With the new
image built, the database running and the API and worker stopped, run from the
repository root:

```bash
docker compose -f docker/docker-compose.yml run --rm --no-deps --entrypoint /bin/sh api -ec \
  'alembic -c packages/platform/qym_platform/migrations/alembic.ini stamp 0058 && alembic -c packages/platform/qym_platform/migrations/alembic.ini upgrade head'
```

The `/bin/sh` entrypoint skips the startup migration. This re-applies `0059`
onward; `0060` only re-queues dashboard summaries, so running it again is
harmless. Production never ran the pre-release branch, so
this applies only to development and perf-lab databases (for example the dev
compose `docker-db-1` and `qym-db-perf`). A database at the old `0060`–`0062`
stops the upgrade with a duplicate table or column error instead of skipping
silently. An old `0063` existed only on an unreleased stream branch; it would
also upgrade silently (this release's `0064` and `0065` add nothing it
already has), so recreate such a throwaway database instead.

### Databases migrated by an image from before the 2026-11-12 renumbering

Images from 5–10 November used `0100` for the old Live worker-control head.
After renumbering, that stamp skips the new API-key and job-priority migrations;
an attempted upgrade may fail on an existing covering index or reach `0102`
with those columns still missing. The repair runs as follows:

- Default image startup runs `python -m qym_platform.tools.reconcile_migration_order`
  immediately before `alembic upgrade head`. Application replicas with
  `QYM_SKIP_MIGRATIONS=1` skip both commands.
- A migration job passing `alembic … upgrade …` through this image's entrypoint
  runs the repair before that command, including with `QYM_SKIP_MIGRATIONS=1`.
- A Kubernetes `command:` override that replaces the entrypoint does **not** run
  the repair automatically. The job must call
  `python -m qym_platform.tools.reconcile_migration_order` itself before Alembic.

On PostgreSQL the tool holds its own session advisory lock, checks the state
under that lock, and repairs stamps `0100` or `0102` only when both `live_sources`
and `live_jobs` exist and either `api_keys.kind` or
`eval_experiment_jobs.priority` is missing. It runs only the missing migrations:
when only `kind` is missing, it stamps `0091` and upgrades to `0092`; when only
`priority` is missing, it stamps `0092` and upgrades to `0093`; when both are
missing, it stamps `0091` and upgrades to `0093`. It omits the initial stamp if
already at that revision, then stamps `0102`, preserving the already-applied
Live migrations.
Stamps `0091`–`0093` with both Live tables are treated as interrupted repairs:
the tool resumes the upgrade, or only stamps `0102` if both columns exist.
Old stamps other than `0100` are not handled; the `0102` case covers an old
`0100` database already advanced by a newer image. SQLite, unversioned or
empty-version databases, and all other states are unchanged.

The tool's INFO messages (in addition to Alembic's own migration messages) for
an old head with both columns missing are:

```text
migration order: found stamp=0100 live_sources=True live_jobs=True api_keys.kind=False eval_experiment_jobs.priority=False
migration order: decision=repair legacy migration order
migration order: step=stamp 0091
migration order: step=upgrade 0093
migration order: step=stamp 0102
migration order: final stamp=0102
```

An interrupted repair plans the same steps from the columns present, omitting
the initial stamp only if already at the required starting revision. If both
columns already exist, its decision is `finish interrupted repair` and it only
stamps `0102`.
A database needing nothing emits one `migration order: no action (...)` line
with the stamp and four facts, or `dialect=sqlite`. A failed step stops startup
with a nonzero exit; the next start can resume a committed intermediate step.
No database URL is logged.

The manual equivalent for a confirmed old `0100` head (or its incomplete
`0102` upgrade), with both columns missing and API and workers stopped, is:

```bash
alembic -c packages/platform/qym_platform/migrations/alembic.ini stamp 0091
alembic -c packages/platform/qym_platform/migrations/alembic.ini upgrade 0093
alembic -c packages/platform/qym_platform/migrations/alembic.ini stamp 0102
```

### API keys that stop working at deploy

Keys of archived projects answer 409 (`X-Qym-Key-State: project_archived`), and
keys whose non-admin owner is no longer a project member answer 403
(`owner_removed`) — including members removed before this release. List them
before deploying so their pipelines can move to a new key:

```sql
SELECT k.id, k.name, k.prefix, u.email, p.slug, p.is_active
FROM api_keys k JOIN users u ON u.id = k.user_id JOIN projects p ON p.id = k.project_id
LEFT JOIN project_memberships m ON m.project_id = k.project_id AND m.user_id = k.user_id
WHERE k.revoked_at IS NULL AND (p.is_active IS NOT TRUE OR (m.id IS NULL AND u.role <> 'ADMIN'));
```

## Recovery runbook (database near its volume limit)

### Before the window

1. Rehearse the combined release on a populated disposable copy. Check pass
   approvals, migration duration, free disk during rewrites, and actual job results.
2. Take a complete database backup or storage snapshot, including raw spans,
   events, approvals, and catalogs. Restore it into a separate database and verify
   it before proceeding. Record the database revision and previous image digest.
3. Build and identify the tested image. Record current table sizes and available
   disk space. The previous performance report is an estimate, not a capacity guarantee.
4. Set `QYM_MAINTENANCE_MODE=1` on every API and worker, keep
   `QYM_EVENT_LOG_MODE=full`, and use the same retention settings for both roles.
   If the currently deployed image does not support maintenance mode, pause ingress
   or stop ingestion before the rollout. Confirm ingest actually returns 503.

### Deploy and run maintenance

1. Deploy the new API with the default `QYM_ROLE=all`. Wait for migration head
   `0110` and a healthy API. The API process then runs every queued job itself.
   Do not restart the API while a job runs; the job resumes, but each restart
   costs time. Optional split layout: set `QYM_ROLE=api` on the API and start
   one worker with the same image and configuration, `QYM_ROLE=worker`, and
   `QYM_SKIP_MIGRATIONS=1`, after the API is healthy. A process with the
   `all` or `worker` role is required to execute every queued job.
2. Inspect auto-queued jobs. Index creation and FK validation can run automatically;
   `alter_column_types` stays paused until space has been reclaimed. A failed job
   must be investigated and completed before relying on its schema change.
3. Run `reclaim_run_events` to remove duplicate `span_completed` events in batches.
   Ordinary VACUUM reuses dead space; run `reclaim_space` (in maintenance mode)
   to return that space to the filesystem.
4. Start `alter_column_types` when there is enough free space for its largest table
   rewrite. If needed, finish span copy and legacy drop first to free space. Keep
   maintenance mode enabled while any table rewrite runs.
5. Run `migrate_spans`. Each job freezes its retention cutoff across batches and
   restarts. It copies all retained runs, including soft-deleted runs that remain
   restorable. `retention_days=0` copies all history. Record any explicit override
   and use the same retention policy for the drop.
6. After copy succeeds, queue `drop_legacy_spans` with its typed confirmation.
   It requires maintenance mode and verifies every eligible legacy key against
   `(run_id, span_id, run_created_at)` in the destination. Unrelated row counts
   cannot bypass missing data, and the job has no `force` param (the API answers 400). Verification and DROP hold database
   locks in one transaction, so concurrent writes and retention cannot invalidate
   the check. Run mutations can wait during this step. An uncopied key or failed
   DROP leaves the legacy table intact. Resolve the failure and rerun the copy.
7. Confirm required jobs succeeded, the maintenance worker reports running, and
   representative runs retain outputs, traces, scores, and approved pass reviews.
   Then set `QYM_MAINTENANCE_MODE=0` and `QYM_EVENT_LOG_MODE=structural` on every
   role. Confirm buffered SDK events resume and finish.
8. Check pending dashboard runs become ready, live retries remain active, force
   stop finishes, delete/restore works, and pass deletion preserves review scope.
   Record final sizes and compare them with the rehearsal.

### Rollback

Prefer a forward fix once the new release has accepted writes. Before rollback,
stop API mutations and all workers, and retain a fresh backup of the current state.
Rehearse restoring the complete pre-deployment backup with the matching old image
in a separate database, then switch services to the verified recovery database.
Any writes after that backup must be reconciled before switching.

An image-only rollback after `0053` is not a data-preserving recovery plan. The
old span writer does not supply the new partition key. `alembic downgrade 0052`
drops the new partitioned table; it also reverses `0057`, deleting pass-scoped
review records. Once `spans_legacy` is dropped, downgrade cannot reconstruct it.
Do not drop it until the complete backup has passed a restore check.

## Postgres settings (16 GB host)

Apply from your workstation with a superuser connection (`ALTER SYSTEM`, then `SELECT pg_reload_conf()`;
`shared_buffers` needs a restart) or the equivalent Helm values if Postgres is chart-managed:

```
shared_buffers = 4GB            effective_cache_size = 10GB       work_mem = 32MB
maintenance_work_mem = 512MB    max_wal_size = 4GB                checkpoint_completion_target = 0.9
random_page_cost = 1.1          wal_compression = on              default_toast_compression = lz4
log_min_duration_statement = 500ms
autovacuum_naptime = 15s        autovacuum_vacuum_cost_limit = 1000
ALTER TABLE run_events, dashboard_change_events, dashboard_record_state SET (autovacuum_vacuum_scale_factor = 0.02, autovacuum_analyze_scale_factor = 0.01);
```

## Async database driver

The data layer is synchronous SQLAlchemy on `psycopg2`: every sync request
handler runs on the request thread pool (capped at the API pool size) with one
pooled connection for its duration. A few handlers are `async def` because they
await another service (an Evaluation Service probe, the feedback model, a model
call) between their database phases. Those take their database handle from
`deps.get_async_db` and run each database phase with `await db.run_sync(fn)`:

- with an async driver, `fn` runs against the async engine
  (`db/session.py` `build_async_engine`; `asyncpg` for PostgreSQL, from the
  `[async]` extra the image installs) and the request loop never blocks on the
  database;
- without one (`QYM_DB_ASYNC_DRIVER=off`, the driver or `greenlet` missing, or a
  test that overrides `get_db`), the same `fn` runs on the request thread pool.

SQLAlchemy's asyncio extension runs on `greenlet`, which SQLAlchemy 2.1 no longer
installs by itself; the `[async]` extra includes `sqlalchemy[asyncio]` for it. An
image built from the platform package without that extra (or with an older
`[async]` that listed only the drivers) logs `async database engine not
available: the greenlet package is missing` at the first async handler and runs
those handlers on the thread pool; install `sqlalchemy[asyncio]` to get the
async engine back.

Either way the handler ends its transaction (`await db.rollback()`) before
awaiting the remote call, so no connection sits idle in transaction for the
call's duration (the `idle_in_transaction_session_timeout` of 60 s used to kill
the connection under a slow probe, and the pool slot was held meanwhile).

The async pool is sized like the API pool (`QYM_DB_POOL_SIZE` +
`QYM_DB_MAX_OVERFLOW`) and connects with `application_name=qym-api-async`, so
`pg_stat_activity` shows both. Count it when sizing `max_connections`: a web
process can now hold up to twice the API pool, though the async pool only grows
with concurrent async handlers.

The analysis aggregation and the rule writer are coroutines that interleave
model calls with synchronous database work (the same code runs inside analysis
jobs). Their request handlers run them through
`services/loop_offload.run_blocking_coroutine`: a worker thread with its own
event loop, separate from the request thread pool, so one model call lasting
minutes neither stalls the request loop nor takes one of the request threads.

## Backups

A deployment recovery backup must include all table data. A dump that excludes
`spans*`, `run_events`, or dashboard events cannot restore the original database
after destructive maintenance. Use a full `pg_dump` or a consistent storage
snapshot, keep it off the database volume, and test the restore in isolation.
Smaller exports of derived data can supplement that backup but do not replace it.

## Several web processes in one pod (`QYM_WEB_WORKERS`)

One Python process serves every request on one interpreter lock, so a few
people opening large runs or comparisons at once make every other request wait
(perf lab, 4 heavy readers: about 0.25 s for one alone, 0.7 s with 4, 2.3 s with
10, while `/healthz` slowed to 0.8 s at p95). `QYM_WEB_WORKERS=N` (N above 1)
makes the entrypoint start `python -m qym_platform.serve` instead of a single
uvicorn:

- N uvicorn worker processes serve HTTP (`QYM_ROLE=api` inside them);
- with `QYM_ROLE=all` (the default), **one** more process in the same pod runs
  the dashboard summary and maintenance loops, restarted if it exits; with
  `QYM_ROLE=api` (separate worker Deployment) no loop process starts;
- the launcher forwards SIGTERM to all of them and exits when uvicorn exits.

Leaving `QYM_WEB_WORKERS` unset keeps the exact single-process command. Use
`QYM_WEB_WORKERS` rather than `--workers` in `QYM_UVICORN_ARGS`: plain uvicorn
workers would each run the loops (safe through database leases, but redundant
CPU in every HTTP process).

Sizing, per API pod:

- **CPU/memory**: each process holds its own copy of the app (260-340 MB
  resident each in the perf lab after a load test; the loop process about
  75 MB). Start with N = 2-4 and at least N CPU cores' worth of limit.
- **Database connections**: each web process has its own pool
  (`QYM_DB_POOL_SIZE` + `QYM_DB_MAX_OVERFLOW`, 20 by default) and the loop
  process uses the worker pool (5). With N = 4 lower the API pool, e.g.
  `QYM_DB_POOL_SIZE=5`, `QYM_DB_MAX_OVERFLOW=5`, so pods x (N x 10 + 5) stays
  under the server's `max_connections`.
- **Background analyses, rule inference and product evals** run in the web
  process that accepted them; their concurrency limits
  (`QYM_ANALYSIS_JOB_MAX_WORKERS`, product eval workers) apply per process. Their
  state is published to the `background_jobs` table (migration 0066), so a poll,
  a cancel or a project archive handled by another process sees and stops the
  same job. A job whose process stopped (restart, crash, rollout) shows as failed
  within about 15 seconds instead of running forever; start it again.
- **Sign-in failure limits** (`QYM_AUTH_LOGIN_MAX_FAILURES_*` and
  `QYM_AUTH_LOGIN_EMAIL_CEILING`) are counted in each web process, so a pod with
  N processes allows up to N times the limit.

## Recommended production layout

The default `QYM_ROLE=all` with `QYM_WEB_WORKERS=1` puts HTTP, the dashboard
summary, maintenance (retention, purges, backfills), eval-dispatch loops and
in-process product evals in **one** process: a memory spike in any of them
(OOM kill) takes the API down too. The API logs a warning at startup when it
runs this way outside a dev/test `QYM_ENVIRONMENT`. For production:

1. **Migrations**: a one-off job per release (see "Migrations and large
   tables"); `QYM_SKIP_MIGRATIONS=1` everywhere else.
2. **API** Deployment/container: `QYM_ROLE=api`, `QYM_WEB_WORKERS` 2-4 as
   needed, memory limit sized per web process (about 350 MB each plus headroom
   for product evals and analyses, which run in the process that accepted
   them).
3. **Worker**: one replica, `QYM_ROLE=worker`, `QYM_SKIP_MIGRATIONS=1`,
   command `python -m qym_platform.worker`, with its **own** memory limit (start
   at 1 GiB) so a heavy maintenance job is killed and restarted on its own
   (jobs resume from their saved progress) without touching HTTP.

With Docker Compose: set `QYM_ROLE=api` in `.env` and run
`docker compose --profile worker up -d`; the compose file shows example
`mem_limit` values. On Kubernetes use the sketch below.

Retention runs in the worker. Soft-deleted runs are purged in 5000-row
batches (spans, events, items and their scores), each its own transaction,
while the purge holds only the run row; span partitions are created with
`ATTACH PARTITION` and dropped with `DETACH`, both under a 1 s `lock_timeout`
with a few retries, so neither holds locks that stall API queries for long.

### Span partitions

`spans` is range-partitioned by `run_created_at` (its run's creation time),
with a `spans_default` catch-all.

- **Daily from `0085` on.** The hourly retention pass (`run_retention`) keeps
  daily partitions `spans_yYYYYmMMdDD` created for today through
  `QYM_SPAN_PARTITION_DAYS_AHEAD` (default `14`) days ahead, and drops any
  partition (daily or monthly) whose upper bound is more than
  `QYM_SPAN_RETENTION_DAYS` old. Retention therefore frees one day at a time
  instead of one month.
- **Monthly partitions coexist.** Partitions created before `0085` are
  monthly (`spans_yYYYYmMM`) and keep their data. Creation and drops work
  from each partition's bounds, not its name: a day already covered by a
  monthly partition gets no daily one, so daily partitions start where the
  last monthly one ends, and a monthly partition is dropped once its whole
  month is past the window (up to a month later than its last day would be).
- **Migration `0085`** drops the monthly partitions that start after today
  (pre-created ahead and still empty; one that holds rows is kept), then
  creates the daily partitions for the next 14 days. On an upgraded database
  the current month stays monthly and daily partitions take over on the 1st
  of next month. Downgrading leaves the daily partitions in place; the older
  code's retention pass then logs an overlap error each hour when it tries
  to pre-create a monthly partition over them, so recreate monthly partitions
  by hand if you run older code for long.
- **Backfill (`migrate_spans`)** makes room for historic rows with one
  monthly partition per untouched month (not ~30 daily ones) and daily
  partitions only for the uncovered days of a month that daily partitions
  already reach.
- Check what exists with
  `SELECT c.relname, pg_get_expr(c.relpartbound, c.oid) FROM pg_inherits i JOIN pg_class c ON c.oid = i.inhrelid WHERE i.inhparent = 'spans'::regclass ORDER BY 1;`
  Rows in `spans_default` mean a partition was missing when they arrived
  (the worker was stopped longer than the days-ahead window, or a run's
  creation time lies outside every partition).

## Optional separate worker Deployment (Helm/Kubernetes sketch)

Not required. The default `QYM_ROLE=all` API Deployment runs the background loops.
Use this layout to keep long maintenance jobs away from API rollouts and probes,
or to run several API replicas with one background process. Same image as the
API; only the command and two variables differ. One replica. Inherit maintenance
mode and retention settings from the same configuration as the API. Start this
deployment only after the API has migrated to `0110`.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: qym-worker }
spec:
  replicas: 1
  selector: { matchLabels: { app: qym-worker } }
  template:
    metadata: { labels: { app: qym-worker } }
    spec:
      containers:
        - name: worker
          image: <same image/tag as qym-api>
          command: ["python", "-m", "qym_platform.worker"]
          envFrom: [{ secretRef: { name: qym-env } }]     # same DB URL / settings as the API
          env:
            - { name: QYM_ROLE, value: "worker" }
            - { name: QYM_SKIP_MIGRATIONS, value: "1" }
          resources: { requests: { cpu: "250m", memory: "512Mi" }, limits: { memory: "1Gi" } }
          # Read-only root and a /tmp emptyDir, as for the API ("Container filesystem").
          securityContext: { runAsNonRoot: true, readOnlyRootFilesystem: true, allowPrivilegeEscalation: false }
          volumeMounts: [{ name: tmp, mountPath: /tmp }]
      volumes: [{ name: tmp, emptyDir: { medium: Memory, sizeLimit: 256Mi } }]
```

And on the API Deployment set `QYM_ROLE=api` so it no longer runs the background
loops. Without that setting the API keeps running them, which is safe but redundant.

## Serving the UI

The web UI is the React app in `frontend/`. It is a build output, not source in
the Python package:

- **Where it lives.** `npm run build` (in `frontend/`, Node 24) writes it to
  `packages/platform/qym_platform/_static/app/` (gitignored). A wheel carries
  whatever is in `_static/app/` when it is built, so build the frontend before
  `pip wheel packages/platform`; without it the pages answer 404 "The app bundle
  is not built".
- **Docker.** The platform image (`docker/Dockerfile`) has no Node. It copies
  the bundles from an assets image built by `docker/Dockerfile.frontend`
  (`/dist/app`, `/dist/ui`, a scratch image) named by the build arg
  `FRONTEND_IMAGE` (default `qym-frontend:local`). Either build that image
  first (`docker/build.sh` does both builds; compose: `build frontend` then
  `up --build`, or set `QYM_FRONTEND_IMAGE`), or pass a published reference to
  reuse one build across platform images. GitLab CI reads the CI/CD variable
  `CUSTOM_FRONTEND_IMAGE`: set, it is reused; empty, the job builds and pushes
  `<project>-frontend:<env>-<sha>` (and `<env>-latest`) and uses it.
- **Which service.** Only the `all` and `main` services serve the UI. The
  ingestion and workers apps never do (any non-API path there is 404).
- **URLs.** Pages are served at the canonical paths (`/`, `/login`,
  `/projects/<slug>/...`, `/admin/...`, `/docs/...`, `/compare`, `/run/<id>`) with a
  history fallback to `index.html`. `QYM_ROOT_PATH` / `QYM_MAIN_PREFIX` are
  honoured: the page carries a `<base href>` and `window.__QYM_APP__` (root
  path, auth mode, environment), and the router basename is that root path.
  Hashed assets are mounted at `/assets`. Paths under `/v1`, `/api`, `/api-docs`,
  `/ingestion`, `/workers`, `/assets`, `/healthz` that match no route return a
  JSON 404, never the app. Ingress rules must send `/assets` and the page paths
  to main (the `/` rule in the split ingress covers them).
- **Auth.** With session auth, an unauthenticated page request is redirected to
  `/login?next=...` before the bundle loads.
- **Caching.** `/assets/*` (content-hashed, gzipped once per file version) is
  cacheable; pages and API responses are `Cache-Control: no-store`.
- **Deploys and open tabs.** A tab opened before a deploy holds an `index.html` that
  names the previous build's chunks; its next lazy route would fail with "Unable to
  preload CSS for …" or "Failed to fetch dynamically imported module". The app
  reloads itself once in that case (at most once a minute per tab) and only shows
  "Something went wrong" when the reload fails too. With several `main` replicas
  on different images during a rollout the same reload covers a request that
  reaches the other version.
- **Old links.** `/app` and `/app/...` answer a 302 to the canonical URL and
  keep the query string, so links shared during the migration still work.
- **Exports.** `GET /api/runs/{id}/export-html` returns one self-contained HTML
  file for a run; `GET /api/compare/export-html?files=a&files=b` (2 to 8 runs)
  returns a summary table plus one tab per run, each tab that run's offline
  export. Both are built from the frozen templates in
  `qym_platform/export_templates/run/` and need no running server to open.

## Service split deployment

Optional. The single server (`QYM_SERVICE` unset or `all`, the default) keeps
working exactly as before: same paths, same in-process jobs, same
`docker/docker-compose.yml`. The split runs the same image as three services
that share one PostgreSQL database:

| Service | `QYM_SERVICE` | Serves (prefix env, default) | Runs |
|---|---|---|---|
| **main** | `main` | UI, `/api/*`, every `/v1/*` route (`QYM_MAIN_PREFIX`, `""` = `/`); keeps the ingest routes too unless `QYM_MAIN_INCLUDE_INGEST=false` | HTTP only. Analyses, rule inference and product evals are **queued**, not run |
| **ingestion** | `ingestion` | `POST /v1/runs`, `POST /v1/runs/{id}/events`, `POST /v1/runs:upload` under `QYM_INGESTION_PREFIX` (`/ingestion`) **and** at those legacy paths (`QYM_INGESTION_LEGACY_PATHS=true`); `/healthz` | HTTP only; Bearer API keys only (no session, no UI: any other path is 404) |
| **workers** | `workers` | `/healthz`, `{QYM_WORKERS_PREFIX}/healthz` and `{QYM_WORKERS_PREFIX}/status` (`/workers`) | Dashboard summary, maintenance + hourly retention, Evaluation Service dispatcher, remote queue snapshotter, the **job executor** for queued jobs, and a liveness heartbeat. One uvicorn process |

Every service also answers plain `/healthz` (probe path) and `{prefix}/healthz`.
`QYM_ROOT_PATH` still applies in front of every prefix.

`QYM_SERVICE` wins over the legacy `QYM_ROLE` when set. Unset, `QYM_ROLE`
maps `all → all`, `api → main` and `worker → workers`, with one difference:
a legacy `QYM_ROLE=api` process keeps the single-server HTTP surface and runs
its jobs in-process, as before. Only an explicit `QYM_SERVICE=main` queues
jobs for the workers service.

### How the services communicate

```
 SDK / Evaluation Service ──┐                 ┌─ browser
                            ▼                 ▼
                  ingress (nginx / ingress-nginx)
   /v1/runs, /v1/runs:upload,        /workers/*            everything else
   /v1/runs/{id}/events, /ingestion/*   │                         │
             │                          ▼                         ▼
             ▼                     workers ◄──── DB only ────►  main
         ingestion                  │  ▲  (outbox, leases,        │
             │                      │  │   background_jobs queue, │
             └──────────────► PostgreSQL ◄────────────────────────┘
                                    │
          workers' product-eval runner ──HTTP──► QYM_INTERNAL_PLATFORM_URL (ingress)
```

- **Database only** between main, ingestion and workers. Ingest writes runs,
  items, events and the dashboard outbox; the workers' summary loop publishes
  them. Maintenance jobs use `maintenance_jobs` leases, Evaluation Service
  jobs compare-and-set + `SKIP LOCKED`, exactly as with a separate worker.
- **Job queue** (`background_jobs`, migration `0083`): main inserts a
  `queued` row with the job's `payload` (one unfinished analysis per run and
  pass is still enforced at insert). The workers' executor polls every
  `QYM_JOB_POLL_INTERVAL_SECONDS` (1 s), claims as many rows as it has free
  slots (`SELECT … FOR UPDATE SKIP LOCKED`), clears the payload in the same
  update and runs the job with the same code as the single server. Status,
  active-job lookups, polling, cancel and project archive are answered by main
  from the table. A queued job is never "lost"; if no worker claims it within
  `QYM_JOB_QUEUE_TIMEOUT_SECONDS` (1800) it reads as failed ("No workers
  service picked up this job in time"). A claimed job whose worker stops
  reads as failed after 15 s, as before.
- **Product eval secrets**: the caller's API key and refresh token are stored
  in the payload Fernet-encrypted with `QYM_LLM_CONFIG_ENCRYPTION_KEY` and
  wiped (SQL `NULL`) as soon as a worker claims the job, or when it is
  cancelled. Without the key main refuses product evals with
  `503 queue_unavailable`. Queue capacity: unfinished product evals across all
  workers are capped at `QYM_PRODUCT_EVAL_MAX_QUEUED` (0 = `QYM_PRODUCT_EVAL_MAX_WORKERS`),
  above it `429 queue_full`. The submit call waits up to 5 s for the first run
  id by polling the row.
- **HTTP** is used only by the workers' product-eval runner: its in-process
  SDK talks to `QYM_INTERNAL_PLATFORM_URL` (default `QYM_BASE_URL`), normally
  the ingress's in-cluster address, so run writes reach ingestion and dataset
  reads reach main through the same rules as any SDK.
- **Heartbeat**: each workers process upserts `service_heartbeats` every
  `QYM_SERVICE_HEARTBEAT_SECONDS` (10) with its loop and executor state; a
  clean stop marks it stopped. Admin → Maintenance on main shows "workers
  service alive (n/n processes)" or "NOT RESPONDING". `GET /workers/status`
  answers 503 when a loop or the executor is dead (use it as the liveness probe).
- Links built outside main (`live_url` of `POST /v1/runs`, product-eval run
  and compare URLs) use `QYM_PUBLIC_UI_URL` (default `QYM_BASE_URL`).

### Ingress rules

SDK clients need no change: they keep `QYM_BASE_URL` pointed at the ingress
and the ingress sends the three run ingest paths to ingestion. The live
evaluation ingest paths and the performance runner paths go to the ingestion
service as well. None of
main's own `/v1/runs/*` routes (`submit`, `owner`, `approve`, `reject`,
`unapprove`, `unreject`, `/v1/runs/submit`) matches them (a test asserts the
route sets are disjoint). Paths are passed through unchanged (no rewrite).

| Rule | Service |
|---|---|
| `= /v1/runs` | ingestion |
| `= /v1/runs:upload` | ingestion |
| `~ ^/v1/runs/[^/]+/events$` | ingestion |
| `~ ^/v1/projects/[^/]+/live/` | ingestion |
| `~ ^/v1/projects/[^/]+/performance/` | ingestion |
| `~ ^/v1/projects/[^/]+/viz-agent/` | ingestion |
| `/ingestion/` | ingestion |
| `/workers/` | workers |
| `/` | main |

nginx: `docker/nginx.split.conf` (used by `docker/docker-compose.split.yml`).
Kubernetes ingress-nginx (the regex rule needs `use-regex`; with it every path of
that Ingress is a regex, so anchor them):

```yaml
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: qym
  annotations:
    nginx.ingress.kubernetes.io/use-regex: "true"
    nginx.ingress.kubernetes.io/proxy-body-size: "110m"
    nginx.ingress.kubernetes.io/proxy-read-timeout: "300"
    nginx.ingress.kubernetes.io/proxy-buffering: "off"   # analyze-stream
spec:
  ingressClassName: nginx
  rules:
    - host: qym.example.com
      http:
        paths:
          - { path: "/v1/runs$",              pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/v1/runs:upload$",       pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/v1/runs/[^/]+/events$", pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/v1/projects/[^/]+/live/", pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/v1/projects/[^/]+/performance/", pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/v1/projects/[^/]+/viz-agent/", pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/ingestion/",            pathType: ImplementationSpecific, backend: { service: { name: qym-ingestion, port: { number: 8000 } } } }
          - { path: "/workers/",              pathType: ImplementationSpecific, backend: { service: { name: qym-workers,   port: { number: 8000 } } } }
          - { path: "/",                      pathType: ImplementationSpecific, backend: { service: { name: qym-main,      port: { number: 8000 } } } }
```

ingress-nginx orders regex locations by path length (longest first), so the
ingest rules win over `/`. Do not expose `/workers/` publicly if you prefer:
probes can use the pod address directly.

### Environment variables per service

Shared (all three, same values):

| Variable | Required | Default | Notes |
|---|---|---|---|
| `QYM_SERVICE` | yes (split) | unset = `QYM_ROLE` | `main`, `ingestion`, `workers` |
| `QYM_DATABASE_URL` | yes | — | Same database for all |
| `QYM_ENVIRONMENT` | yes | `dev` | |
| `QYM_SKIP_MIGRATIONS` | yes | `0` | `1` on every service; one migration job per release |
| `QYM_LLM_CONFIG_ENCRYPTION_KEY` | yes (split) | — | Same key everywhere: main encrypts queued product-eval secrets and LLM connections, workers decrypt them. `..._KEYS_PREVIOUS` as for rotation |
| `QYM_AUTH_MODE` | yes | `none` | Ingestion only authenticates Bearer API keys, but `none` vs others changes key handling. Main does not start with `none`, an empty or unknown mode outside dev/test/local |
| `QYM_MAINTENANCE_MODE` | no | `false` | Ingestion answers 503 + `Retry-After`; set on all services for one window |
| `QYM_BASE_URL` | yes | `http://localhost:8000` | Public URL of the ingress (OIDC redirect URIs, same-origin guard, link fallback); sent to Evaluation Services as `env_overrides.QYM_BASE_URL` when their settings schema declares it, so their runs report back here |
| `QYM_ROOT_PATH`, `QYM_MAIN_PREFIX`, `QYM_INGESTION_PREFIX`, `QYM_WORKERS_PREFIX` | no | `""`, `""`, `/ingestion`, `/workers` | Keep identical on all services and in the ingress |
| `QYM_DB_LOCK_TIMEOUT_MS`, `QYM_DB_STATEMENT_TIMEOUT_MS`, `QYM_DB_POOL_TIMEOUT_SECONDS` | no | `5000`, `30000`, `10` | |

main:

| Variable | Required | Default | Notes |
|---|---|---|---|
| `QYM_AUTH_SESSION_SECRET`, `QYM_AUTH_LOCAL_*`, `QYM_AUTH_GOOGLE_*`, `QYM_AUTH_GITHUB_*`, `QYM_AUTH_GITLAB_*`, `QYM_ADMIN_BOOTSTRAP_TOKEN` | per auth mode | — | Only main serves sign-in |
| `QYM_PROXY_SHARED_SECRET` | with `proxy_headers` | — | The value the proxy sends in `X-Qym-Proxy-Secret`; main does not start without it outside dev/test/local |
| `QYM_WEB_WORKERS` | no | `1` | 2 recommended; no loop process is started for `main` |
| `QYM_DB_POOL_SIZE` / `QYM_DB_MAX_OVERFLOW` / `QYM_HTTP_THREADPOOL_SIZE` | no | `10` / `10` / `0` | Per web process |
| `QYM_DB_ASYNC_DRIVER` / `QYM_DATABASE_ASYNC_URL` | no | `auto` / empty | Async engine for the async handlers; a second pool of the same size per web process (count it against `max_connections`). See "Async database driver" |
| `QYM_MAX_UPLOAD_BYTES` | no | 100 MB | Dataset uploads |
| `QYM_MAIN_INCLUDE_INGEST` | no | `true` | Keep the ingest routes (works without the ingress rules) |
| `QYM_PRODUCT_EVAL_MAX_QUEUED` | no | `0` | Queue cap for product evals (0 = `QYM_PRODUCT_EVAL_MAX_WORKERS`) |
| `QYM_JOB_QUEUE_TIMEOUT_SECONDS` | no | `1800` | Unclaimed queued jobs read as failed after this |
| `QYM_PUBLIC_UI_URL` | no | `QYM_BASE_URL` | Product-eval run/compare links |
| `FORWARDED_ALLOW_IPS` | yes behind an ingress | `127.0.0.1` | Ingress CIDR, for sign-in throttling |

ingestion:

| Variable | Required | Default | Notes |
|---|---|---|---|
| `QYM_PUBLIC_UI_URL` | recommended | `QYM_BASE_URL` | `live_url` in `POST /v1/runs` answers |
| `QYM_INGESTION_LEGACY_PATHS` | no | `true` | Serve `/v1/runs…` at the legacy paths too |
| `QYM_MAX_INGEST_BODY_BYTES` | no | 20 MB | Per events POST |
| `QYM_MAX_UPLOAD_BYTES` | no | 100 MB | `POST /v1/runs:upload` |
| `QYM_EVENT_LOG_MODE` | no | `full` | `structural` after rollout |
| `QYM_INGEST_WRITE_BATCH_SIZE` | no | `400` | Rows per `run_events` / `spans` INSERT in one batch |
| `QYM_SPAN_MAX_BYTES` | no | 1 MiB | |
| `QYM_WEB_WORKERS`, `QYM_DB_POOL_SIZE`, `QYM_DB_MAX_OVERFLOW` | no | `1`, `10`, `10` | Per process; scale with replicas |
| `QYM_RUN_STALE_TIMEOUT_SECONDS` | no | `180` | Same value as main |

workers:

| Variable | Required | Default | Notes |
|---|---|---|---|
| `QYM_INTERNAL_PLATFORM_URL` | recommended | `QYM_BASE_URL` | In-cluster ingress URL for the product-eval runner (e.g. `http://qym-ingress.qym.svc`); it must apply the ingress rules or point at main with `QYM_MAIN_INCLUDE_INGEST=true` |
| `QYM_PUBLIC_UI_URL` | no | `QYM_BASE_URL` | |
| `QYM_DB_WORKER_POOL_SIZE` / `QYM_DB_WORKER_MAX_OVERFLOW` / `QYM_DB_WORKER_STATEMENT_TIMEOUT_MS` | no | `3` / `2` / `300000` | Loops |
| `QYM_DB_POOL_SIZE` / `QYM_DB_MAX_OVERFLOW` | no | `10` / `10` | Pool the jobs use (opened only while jobs run); `5`/`5` is plenty |
| `QYM_ANALYSIS_JOB_MAX_WORKERS`, `QYM_ANALYSIS_MAX_CONCURRENCY`, `QYM_ANALYSIS_MAX_RETRIES` | no | `2`, `20`, `1` | Per workers process |
| `QYM_PRODUCT_EVAL_MAX_WORKERS`, `QYM_PRODUCT_EVAL_*` (concurrency, timeout, run count, default dataset, `MAX_RETAINED_JOBS`) | no | `3`, … | Per workers process |
| `QYM_JOB_POLL_INTERVAL_SECONDS`, `QYM_SERVICE_HEARTBEAT_SECONDS` | no | `1`, `10` | |
| `QYM_DASHBOARD_LIVE_REFRESH_SECONDS` | no | `2` | Live dashboard rebuild interval (see the single-server table) |
| `QYM_DASHBOARD_WORKER_INTERVAL_SECONDS`, `QYM_DASHBOARD_WORKER_MAX_PARTITIONS`, `QYM_DASHBOARD_WORKER_MAX_EVENTS`, `QYM_DASHBOARD_WORKER_BACKFILL_CHUNK`, `QYM_DASHBOARD_EVENT_PRUNE_INTERVAL_SECONDS` | no | `1`, `20`, `500`, `200`, `60` | Summary worker batch sizes (see the single-server table) |
| `QYM_RUN_LIVE_REFRESH_SECONDS` | no | `15` | Run page probe interval for live runs (see the single-server table) |
| `QYM_GC_THRESHOLD` | no | `20000,20,10` | API garbage-collector thresholds (see the single-server table) |
| `QYM_EVAL_JOB_TIMEOUT_SECONDS`, `QYM_EVAL_*` | no | `8100` | Evaluation Service dispatcher |
| `QYM_SPAN_RETENTION_DAYS`, `QYM_DELETED_RUN_GRACE_DAYS`, `QYM_SPAN_PARTITION_DAYS_AHEAD` | no | `60`, `30`, `14` | Retention runs here |
| `QYM_ALLOW_PRIVATE_LLM_BASE_URLS` | no | `false` | Analyses call the LLM from here |
| `QYM_INSIGHTOR_EVAL_SCRIPT` | no | repo `insightor_eval.py` | Product-eval preset script |

SDK clients: `QYM_BASE_URL` (the ingress) and `QYM_API_KEY` as before.
**No SDK change or upgrade is needed**: the ingress rules send the ingest
calls to the ingestion service. An external Evaluation Service that streams
runs keeps its qym URL too (point it at the ingress).

### Resources and connection budget

Measured in the smoke run (one host, PostgreSQL 16, `QYM_WEB_WORKERS=2` for
main and ingestion; RSS per process):

| Process | Idle | After smoke (SDK run, analysis, product eval) | Under load | Load |
|---|---|---|---|---|
| main (each of 2) | 142 MB | 160 MB | 312–515 MB peak | 4 parallel run-detail reads of 5,000-item runs (54 MB JSON each) |
| ingestion (each of 2) | 145 MB | 152 MB | 170 MB peak | 4 SDK runs × 5,000 items × ~5 KB in parallel (20,000 items in 57 s) |
| workers (1) | 151 MB | 168 MB | 173 MB peak | the summaries of those runs + a 3-pass product eval (test preset) + a 12-item analysis |

Recommendations (starting points; product evals with the real Insightor
preset and large analyses dominate the workers' memory):

| Service | Request | Limit | Replicas / scaling | Why |
|---|---|---|---|---|
| main | 1 CPU / 1 GiB | 2 CPU / 2 GiB | 2+, HPA on CPU | 2 web processes at 150–515 MB each, run detail/compare JSON of large runs (tens of MB per response), inline LLM streaming and dataset upload parsing |
| ingestion | 500m / 512 MiB | 1.5 CPU / 1.5 GiB | ≥2, HPA on CPU | JSON parsing of event batches; worst case ~12 request threads × 20 MB body × 3–4× parsing overhead; measured steady state stays near 170 MB per process |
| workers | 500m / 1.5 GiB | 2 CPU / 3 GiB | 1 (leases and SKIP LOCKED make more safe) | Loops + maintenance jobs (retention purges, backfills) + up to `QYM_ANALYSIS_JOB_MAX_WORKERS` analyses + `QYM_PRODUCT_EVAL_MAX_WORKERS` in-process SDK Evaluators |

PostgreSQL connections (pool size + overflow per process):

- main: `QYM_WEB_WORKERS` × (`QYM_DB_POOL_SIZE` + `QYM_DB_MAX_OVERFLOW`) = 2 × (6 + 6) = 24 per replica;
- ingestion: 2 × 12 = 24 per replica;
- workers: loops 3 + 2 = 5, jobs pool up to 10 (5 + 5), heartbeat and executor share the loop pool: ~15;
- migration job: 1 while it runs.

With main ×2, ingestion ×2 and one worker: 48 + 48 + 15 = 111, plus psql
and backups; keep the sum below `max_connections` (100 by default: raise it
or lower the pools, e.g. `QYM_DB_POOL_SIZE=5`, `QYM_DB_MAX_OVERFLOW=5`). The
smoke run used 8 API and 3 worker connections at rest.

### Rollout: single server → split

1. **Migrate once**: run the migration job (`alembic -c packages/platform/qym_platform/migrations/alembic.ini upgrade head`, up to revision `0085`) with the new image; set `QYM_SKIP_MIGRATIONS=1` on all three services.
2. Set the **same** `QYM_DATABASE_URL`, `QYM_LLM_CONFIG_ENCRYPTION_KEY`, `QYM_BASE_URL` and prefixes on all services; `QYM_SERVICE=main|ingestion|workers`.
3. Deploy **workers** first (one replica), then **ingestion**, then switch the old API Deployment to **main** (`QYM_SERVICE=main`). Remove a legacy `QYM_ROLE=worker` Deployment (or set `QYM_SERVICE=workers` on it): two loop processes are safe but redundant.
4. Add the **ingress rules** above. Until they exist, main still accepts ingest (`QYM_MAIN_INCLUDE_INGEST=true`).
5. **IdP redirect URIs are unchanged** (`{QYM_BASE_URL}/v1/auth/callback/{provider}`): main's prefix stays `""`.
6. **SDK clients**: nothing to change. An external **Evaluation Service** keeps its qym URL (the ingress); point it straight at the ingestion service only if it bypasses the ingress.
7. Check: `GET /workers/status` is 200, Admin → Maintenance shows the workers service alive, a new SDK run appears in Runs, and an analysis started in the UI completes (its row in `background_jobs` has `claimed_by` set to a workers process).

Rollback: set `QYM_SERVICE=all` (or unset) on main and stop ingestion and
workers. Jobs still queued then are not run by the single server; they read
as failed after `QYM_JOB_QUEUE_TIMEOUT_SECONDS` and can be started again.

## Live evaluation worker

The live evaluation engine runs as its own image and pushes evaluated turns,
daily counters and heartbeats into qym. qym stores the results and shows them in
the project's **Live** tab. The two images travel together to the air-gapped
registry. Both contain their runtime dependencies; nothing is downloaded at
runtime. qym does not pull evaluations from the worker. The worker's data
sources and judge connections are managed on the Worker page in qym.

Create a **project API key** in **Project settings → API keys**. Name it after
the environment, for example `preprod`. The key must belong to `QYM_PROJECT_ID`;
its owner must remain active and retain project access. The live ingest API
requires this key even when UI authentication is disabled. The request contract
is in [Live Evaluation Ingest v1.2](../live-evaluation-ingest-v1.0.md).

### Worker control from qym

qym stores settings versions and restore history, encrypted secrets, the database
connection, desired state, jobs and worker events. The worker needs only bootstrap
environment variables: `QYM_LIVE_ENABLED`, `QYM_BASE_URL`, `QYM_API_KEY`,
`QYM_PROJECT_ID`, `QYM_LIVE_SOURCE_KEY`, `QYM_LIVE_SOURCE_NAME`,
`QYM_LIVE_ENVIRONMENT`, `QYM_LIVE_CONTROL_POLL_S`, `CA_BUNDLE` and, in a container
without a Phoenix collector, `DISABLE_PHOENIX_TRACING=true`.
Every other worker setting is managed on **Live → Worker**.

Production qym must set `QYM_LLM_CONFIG_ENCRYPTION_KEY` (without it, saving a
token returns `409`) and `QYM_ALLOW_PRIVATE_LLM_BASE_URLS=true` because the
cluster gateway has a private address. Keep the encryption key stable and backed
up so stored credentials remain decryptable.

### Images and the Compose rehearsal (2026-11-03)

Built from the round's final commits on a laptop with public base images: platform
image 901 MB (plus the 11 MB frontend assets image), worker image 3.04 GB (Chromium and
the chart bundle inside). The rehearsal ran `docker/docker-compose.yml` with those
images only: a fresh PostgreSQL upgraded to `0095` with the platform image, the api
image migrated `0095 → 0096` on start, the preflight from inside the worker image
registered the source and reported "no settings version", the Worker page saved
version 1, the preflight passed every check, and the worker container verified and
applied the version without a restart, then paused and resumed from the page.
Production images come from CI (amd64, private bases); on macOS bash 3.2,
`docker/build.sh` needs `BASE_IMAGE` and `FRONTEND_BASE_IMAGE` set.

### Rollout order

1. Deploy qym with migration `0096` and the two production keys above.
2. Create the worker's project API key and put it in the bootstrap Secret.
3. Run the worker image's `live-preflight` as a Kubernetes Job in the target
   namespace with the bootstrap Secret. Its first lines register the live
   source in qym (`PUT /v1/projects/{project_id}/live/sources/{key}`, the
   same call the worker makes at start) and report `qym.key`; with no
   settings version yet it stops at `settings: FAIL no settings version`.
   The source now exists, so the Worker page can be used.
4. On **Live → Worker**, choose that key as the worker key and save version 1
   with models, Langfuse, Dataiku and database settings for the source. Optionally
   enable **Evaluator traces → Send evaluator traces** and enter the Langfuse host,
   public key and secret key for a project separate from the one Insightor writes
   to. The worker sends its own traces of each evaluated turn there; leaving it off
   disables export and keeps any stored secret.
5. Run the preflight Job again and require every blocking check to report **OK**
   (database DNS, TCP, TLS, login, recovery, grants, migration; Langfuse;
   gateway per model; Dataiku) before applying the worker Deployment. When enabled,
   `evaluator_traces.auth` checks the evaluator traces destination. It is advisory:
   failure appears in the section and Problems but does not block the worker or
   stop evaluation.
6. Confirm the Worker page shows **running v1** after the Deployment starts.

### Pause, jobs and problems

Pause stops evaluation polling and jobs between turns; the pod keeps running
and polling qym for control changes. Resume catches up on missed turns. Preview a
date range before starting its evaluation job; only missing and failed turns
are evaluated. Jobs default to at most **31 inclusive days**
(`QYM_LIVE_JOB_MAX_DAYS`) and **2,000 turns** (`QYM_LIVE_JOB_MAX_LIMIT`), with one
queued or running job per source and kind (`backfill_preview` or `backfill`).
Jobs are retained for **90 days** (`QYM_LIVE_JOBS_RETENTION_DAYS`) and worker
events for **30 days** (`QYM_LIVE_EVENTS_RETENTION_DAYS`). Every worker error is
reported in the Worker page's **Problems** block, grouped with counts and a
copyable report for investigation.

### Database readiness (DBA checklist)

The worker role needs `CONNECT` on the database, `USAGE` and `CREATE` on schema
`audit` (or have `audit` pre-created and owned by the role), and `SELECT` on the
enrichment tables. It needs nothing on `public`. The pooler must accept TLS
(`sslmode=require` by default) and must not require startup options.

Preflight reports DNS, TCP, TLS, login, recovery, grants and migration state
separately. A DNS failure from a workspace means **run it where the worker
runs**: repeat the preflight Job in the target namespace before changing the
database configuration.

**Chart screenshots.** qym stores PNG bytes and image metadata in PostgreSQL's
`live_chart_images` table (migration `0095`). The platform settings
`QYM_LIVE_CHART_IMAGE_MAX_BYTES` (default 2097152, 2 MiB; minimum 65536) and
`QYM_LIVE_CHART_IMAGES_PER_TURN` (default 10) cap each image and the number of
distinct image refs per turn. Budget roughly 150–300 KB per chart: about
15 MB/day at 100 turns/day with 40 % charted turns, or 450 MB at the default
30-day image retention. Retention deletes an image 30 days after its upload
(`QYM_LIVE_CHART_IMAGE_RETENTION_DAYS`). The period counts from the upload, not
from the turn's day, so a backfill's new screenshot of an old turn is kept for
the full period. The turn, its scores and the chart reading stay for
`QYM_LIVE_RETENTION_DAYS`; the turn page then says that the screenshot is no
longer stored. Images are also deleted with their turn and on project deletion;
backups remain a single `pg_dump`.

**Chart snapshots.** A worker that sends chart snapshots uploads the drawn
chart as text (its HTML and SVG) and no picture; a PNG still arrives for charts
that cannot be captured as text, such as maps. qym stores the markup
zlib-compressed in `live_chart_snapshots` and the stylesheet it needs once per
source and content hash in `live_chart_styles` (migration `0103`).
`QYM_LIVE_CHART_SNAPSHOT_MAX_BYTES` and `QYM_LIVE_CHART_STYLE_MAX_BYTES` (both
default 2097152, 2 MiB; minimum 65536) cap the uncompressed markup and
stylesheet; `QYM_LIVE_CHART_IMAGES_PER_TURN` also caps the snapshot refs per
turn. Budget about 6 KB per chart against 150–300 KB for a picture: on the
basis above roughly 0.4 MB/day, or about 70 MB at the default 180-day
retention, plus one stylesheet of about 150 KB compressed per renderer build
and source. A snapshot is kept as long as its turn; the 30-day image rule does
not apply to it. Retention deletes a stylesheet that no snapshot of its source
names once it is a day old. A chart keeps one kind of evidence: a new snapshot
removes the chart's PNG, and a new PNG removes its snapshot.

The markup comes from model output, so qym treats it as untrusted. It is
refused at ingest when it does not begin with a plain `<html>` tag and its
empty head, or contains script, iframe, object, embed, link, meta, base,
template or noscript tags. It is served only as JSON (`chart-snapshot`) and CSS
(`chart-style`), never as `text/html`, with `nosniff` and a
`Content-Security-Policy: sandbox; default-src 'none'` header of their own.
The turn page redraws it inside a sandboxed frame without scripts, same-origin
access or network access; the frame's policy is written ahead of the stored
markup and is repeated on the frame itself. That
frame's document is built in the page, so a `Content-Security-Policy` that a
proxy adds to qym's pages applies inside it as well: such a policy must allow
inline styles and `data:` fonts and images, or redrawn charts lose their
styling.

Platform env settings for screenshots and worker control:

| Variable | Default | Meaning |
|---|---|---|
| `QYM_LIVE_CHART_IMAGE_MAX_BYTES` | `2097152` | Maximum bytes per PNG (2 MiB; minimum 65536) |
| `QYM_LIVE_CHART_IMAGES_PER_TURN` | `10` | Maximum distinct chart image refs per turn |
| `QYM_LIVE_CHART_IMAGE_RETENTION_DAYS` | `30` | Days a screenshot is kept after its upload |
| `QYM_LIVE_CHART_SNAPSHOT_MAX_BYTES` | `2097152` | Maximum UTF-8 bytes of one chart snapshot's markup (2 MiB; minimum 65536) |
| `QYM_LIVE_CHART_STYLE_MAX_BYTES` | `2097152` | Maximum bytes of one snapshot stylesheet (2 MiB; minimum 65536) |
| `QYM_LIVE_JOBS_RETENTION_DAYS` | `90` | Job history retention in days |
| `QYM_LIVE_EVENTS_RETENTION_DAYS` | `30` | Worker event retention in days |
| `QYM_LIVE_JOB_MAX_DAYS` | `31` | Maximum inclusive days per job |
| `QYM_LIVE_JOB_MAX_LIMIT` | `2000` | Maximum turns per job |
| `QYM_LIVE_EVENTS_BATCH_MAX` | `100` | Maximum events per ingest batch |

### Compose

Copy `docker/live-worker.env.example` to `docker/live-worker.env`. Fill in the
key, project ID, source name and bootstrap settings. Keep the
filled file out of version control. Reuse the source key on restart so the
worker continues the same source's history.

Worker env file:

| Variable | Value / meaning |
|---|---|
| `QYM_LIVE_ENABLED` | `true`; enables publishing to qym |
| `QYM_BASE_URL` | Platform origin, including any deployed path prefix; Compose sets it below |
| `QYM_API_KEY` | Project API key |
| `QYM_PROJECT_ID` | ID of the project that owns the key, not its slug |
| `QYM_LIVE_SOURCE_KEY` | Stable key, for example `worker-preprod`; use a separate key per worker/environment |
| `QYM_LIVE_SOURCE_NAME` | Display name in the Live tab |
| `QYM_LIVE_ENVIRONMENT` | Environment label, for example `preprod` |
| `QYM_LIVE_CONTROL_POLL_S` | Control polling interval in seconds; use `10` |
| `CA_BUNDLE` | Path to the CA bundle available inside the worker container |
| `DISABLE_PHOENIX_TRACING` | `true` unless a Phoenix collector is reachable from the container; otherwise the worker logs an export error every few seconds |

Compose variables (set in the shell or Compose `.env`, not the worker env file):

| Variable | Default | Meaning |
|---|---|---|
| `QYM_LIVE_WORKER_IMAGE` | `qym-live-worker:unset` | Evaluation engine image from the deployment bundle; the placeholder keeps the other services starting when the profile is off, so set it before using the profile |
| `QYM_LIVE_WORKER_ENV_FILE` | `./live-worker.env` | Path relative to the Compose file; supplies the worker's bootstrap credentials and source identity |
| `QYM_LIVE_WORKER_QYM_URL` | `http://api:8000` | Overrides the worker's `QYM_BASE_URL`; use for an external platform or a path prefix |

The `live-worker` service starts only with the `live` profile and exposes no
ports. Without `QYM_LIVE_WORKER_IMAGE` the service is defined with a placeholder
image, so `docker compose up` of the other services keeps working; with the
profile on, an unset variable fails at pull time. The optional env-file syntax requires
Docker Compose 2.24 or later; a missing file is ignored, but the worker still
needs its credentials and source settings.

With the platform's existing Compose environment configured, run from `docker/`:

```bash
export QYM_LIVE_WORKER_IMAGE='<registry>/live-worker:<release>'
docker compose --profile live up -d
```

For the split layout, run from the repository root:

```bash
docker compose -f docker/docker-compose.split.yml --profile live up -d
```

The split service depends on `ingestion` and defaults to
`QYM_BASE_URL=http://ingestion:8000`. If unprefixed ingest routes are disabled
(`QYM_INGESTION_LEGACY_PATHS=false`), set
`QYM_LIVE_WORKER_QYM_URL=http://ingestion:8000/ingestion` (use the deployed
`QYM_INGESTION_PREFIX` and any root path). Compose's `environment` overrides
`QYM_BASE_URL` in the worker env file; set `QYM_LIVE_WORKER_QYM_URL` to change it.

### Kubernetes sketch

Set `QYM_BASE_URL` in `live-worker.env` to the in-cluster platform or ingestion
Service URL, including any prefix. Create the Secret in the deployment's namespace:

```bash
kubectl create secret generic live-worker-env --from-env-file=live-worker.env
```

Use one replica and `Recreate` so a rollout stops the old worker before starting
the next. Allow 300 seconds for shutdown. Measure CPU and memory with the actual
data sources, judges and concurrency, then set requests and limits. The sketch
leaves resources for the operator to size.

```yaml
apiVersion: apps/v1
kind: Deployment
metadata: { name: live-worker }
spec:
  replicas: 1
  strategy: { type: Recreate }
  selector: { matchLabels: { app: live-worker } }
  template:
    metadata: { labels: { app: live-worker } }
    spec:
      terminationGracePeriodSeconds: 300
      containers:
        - name: live-worker
          image: <registry>/live-worker:<release>
          envFrom: [{ secretRef: { name: live-worker-env } }]
          # Optional private CA: uncomment with the mount and volume below.
          # env:
          #   - { name: CA_BUNDLE, value: /etc/live-worker/ca/ca.crt }
          livenessProbe:
            exec:
              command: ["python", "-m", "real_eval.tracks.live.healthcheck"]
            initialDelaySeconds: 180
            periodSeconds: 60
            failureThreshold: 3
          resources: {}   # set requests and limits after measuring the worker
          volumeMounts:
            - { name: output, mountPath: /app/output }
            - { name: tmp, mountPath: /tmp }
            # - { name: ca-bundle, mountPath: /etc/live-worker/ca, readOnly: true }
      volumes:
        - { name: output, emptyDir: {} }
        - { name: tmp, emptyDir: {} }
        # - { name: ca-bundle, configMap: { name: live-worker-ca } }
```

For a private CA, create the optional ConfigMap and uncomment `CA_BUNDLE`, its
volume mount and its volume in the sketch:

```bash
kubectl create configmap live-worker-ca --from-file=ca.crt=ca-bundle.pem
```

`/app/output` and `/tmp` are scratch space and are lost when the pod is replaced.
The worker image documents its trace store, databases, judge models and CA
bundle settings.

### Worker status and retention

The Live overview's status line becomes stale after no heartbeat has been
received for `QYM_LIVE_STALE_AFTER_SECONDS` (default 300). It shows **Worker not
heard from** with the last heartbeat time. The **Days** table shows per-day
worker gaps, so an outage remains visible after the worker resumes. Check both
the current status and the affected day's gaps when investigating missing turns.

`QYM_LIVE_RETENTION_DAYS` (default 180) is a platform setting. It controls
retention of live turns, scores and canary checks. Day rows have separate
two-year retention. Configure it on the qym process that runs retention, and
keep the background loops running in the single-server or split layout.

`QYM_LIVE_CHART_IMAGE_RETENTION_DAYS` (default 30) is read by the same process.
It deletes a chart screenshot that many days after its upload and leaves the
turn and its scores in place. A value at or above `QYM_LIVE_RETENTION_DAYS`
has no practical effect: the images then go with their turns. The
`live_retention` audit entry counts these deletions as `chart_images_expired`,
apart from `chart_images`, the screenshots deleted with their turns.

Chart snapshots have no setting of their own: they are deleted with their turn
(`chart_snapshots` in the audit entry). The same run deletes a snapshot
stylesheet that no snapshot of its source names and that was uploaded more than
a day ago (`chart_styles`).

### Troubleshooting

- **401**: wrong, missing or revoked API key. Check `QYM_API_KEY` and that it was
  issued for the intended project; a valid key from another project returns 403.
- **403**: the key belongs to another project, its owner is inactive, or the
  owner no longer has project access. Check `QYM_PROJECT_ID` and key ownership.
- **409 archived**: the project is archived. Restore it before resuming ingest.
- **503 maintenance**: qym is in maintenance mode. Keep pending data and retry
  after the response's `Retry-After` delay (60 seconds).
- **Turns rejected**: a batch can return 200 with rejected turns. Read each
  `results[].error`, correct the reported fields and retry those turns.

## Performance runner

The performance runner runs the load tests of a project's **Performance** pages
(Breakpoint, Smoke and Soak against the chat of a target). It ships in the same
image as the Live and Viz agent workers, which holds everything it needs; nothing
is downloaded at runtime. Each job is its own deployment with its own command;
never run two of them in one pod, because a load test distorts timings and can take
the other worker's memory. It asks qym for work every few seconds, runs the test, and
sends progress, the questions asked, the log, the result and the report file back
to qym's runner routes. qym never connects to the runner and never connects to a
target: the load comes from where the runner sits, so place it where the numbers
should be measured from. The request contract is the
[Performance Runner Protocol v1.0](../performance-runner-protocol-v1.0.md).

One runner per project. Targets (name, address, chat and sign-in paths, highest
number of users, production switch) are added on the pages by a Manager; their
sign-in tokens are pasted on the pages and stored encrypted with
`QYM_LLM_CONFIG_ENCRYPTION_KEY` (without it, saving a token returns `409`). The
pages show only the last 4 characters of a token. The runner receives the token
values in its control answer, and only with the API key a Manager chose on
**Performance → Runner**. Keep the encryption key stable: the key rotation tool
(`python -m qym_platform.tools.reencrypt_llm_keys`) also re-encrypts these tokens.

### Runner settings

The runner needs four settings; everything else (targets, tokens, the plan of a
run) comes from qym. Copy `docker/performance-runner.env.example` to
`docker/performance-runner.env`, fill it in and keep the filled file private.

| Variable | Value / meaning |
|---|---|
| `QYM_URL` | qym's address, with the ingestion prefix (for example `/ingestion`) when one is deployed; Compose sets it below |
| `QYM_PROJECT_ID` | ID of the project whose runs this runner executes, not its slug (**Performance → Runner** shows it under "Connect a runner") |
| `QYM_API_KEY` | A project API key from **Project settings → API keys**; a Manager chooses the same key as the runner key on **Performance → Runner**. With another key of the project the runner connects but receives no tokens, and the page says "The runner uses another key" |
| `RUNNER_CA_BUNDLE` | Path inside the container of a PEM file with the extra certificate authorities to trust for qym and for the runner's sign-in check of the targets; empty when both use publicly trusted certificates. Under Compose leave it empty and set `QYM_PERFORMANCE_RUNNER_CA_BUNDLE` below: Compose mounts the file and sets this variable itself (an env file value is overridden, as for `QYM_URL`) |

`RUNNER_KEY` (default `performance-runner-1`) is the name the runner registers
under: keep it on every restart, and run exactly one process per name (two
processes keep replacing each other and no run survives). `RUNNER_NAME` and
`RUNNER_LOCATION` are shown on the Runner page. The runner image's own notes list
its remaining settings.

Compose variables (set in the shell or Compose `.env`, not the runner env file):

| Variable | Default | Meaning |
|---|---|---|
| `QYM_PERFORMANCE_RUNNER_IMAGE` | `qym-performance-runner:unset` | Runner image from the deployment bundle; the placeholder keeps the other services starting when the profile is off, so set it before using the profile |
| `QYM_PERFORMANCE_RUNNER_ENV_FILE` | `./performance-runner.env` | Path relative to the Compose file; supplies the runner's project, key and CA bundle |
| `QYM_PERFORMANCE_RUNNER_QYM_URL` | `http://api:8000` (split: `http://ingestion:8000`) | Overrides the runner's `QYM_URL`; use for an external platform or a path prefix |
| `QYM_PERFORMANCE_RUNNER_CA_BUNDLE` | unset | Host path of a PEM file with a private certificate authority; mounted read-only at `/etc/performance-runner/ca-bundle.pem` and named in `RUNNER_CA_BUNDLE`. Unset: `/dev/null` is mounted there, `RUNNER_CA_BUNDLE` stays empty and the runner trusts the public authorities only |

The `performance-runner` service starts only with the `performance` profile,
exposes no ports, mounts nothing but the CA bundle (read-only) and gets 60 seconds
to stop (`stop_grace_period: 60s`, see shutdown below). With the platform's Compose
environment configured, run from `docker/`:

```bash
export QYM_PERFORMANCE_RUNNER_IMAGE='<registry>/insightor-eval:<release>'
docker compose --profile performance up -d
```

For the split layout, run `docker compose -f docker/docker-compose.split.yml
--profile performance up -d` from the repository root. The runner routes are
ingest routes (`^/v1/projects/[^/]+/performance/` goes to ingestion, see "Service
split deployment"); with `QYM_INGESTION_LEGACY_PATHS=false` set
`QYM_PERFORMANCE_RUNNER_QYM_URL=http://ingestion:8000/ingestion`.

In Kubernetes set `command: ["node", "/opt/performance-runner/runner/index.js"]`:
without it the shared image starts the live worker. The path is the same in the older
image that held only the runner. Use one replica with `strategy: Recreate`, the env file as a Secret
(`kubectl create secret generic performance-runner-env
--from-env-file=performance-runner.env`) and, for a private CA, the bundle mounted
from a ConfigMap and named in `RUNNER_CA_BUNDLE`. On shutdown the runner stops
the test (killing it after 20 seconds) and sends what was measured before it
exits, so allow at least 60 seconds of termination grace. A restart is safe: a
new process never resumes the run of the old one.

### Connected, not connected, interrupted

- **Connected**: the runner's last heartbeat (every 10 s) is at most
  `QYM_PERFORMANCE_RUNNER_FRESH_SECONDS` (30) old. A run can start only then.
- **Not connected** (the pages show it when the runner is silent): no heartbeat
  for longer than that. Starting is refused with the reason; runs already stored
  stay readable. Check that the container runs, `QYM_URL`, the project ID and
  the key.
- **Interrupted**: a claimed run whose runner gave no sign of life for
  `QYM_PERFORMANCE_STALE_AFTER_SECONDS` (120), or whose runner process was
  restarted or replaced, ends as `interrupted`. It never runs again. What was
  measured is kept: for `QYM_PERFORMANCE_LATE_WINDOW_SECONDS` (600) after the end
  qym still accepts the result, the report file, questions and log lines from the
  process that claimed the run. The runner, for its part, stops the test by
  itself when it could not reach qym for 120 seconds, because a stop could no
  longer reach it. During maintenance mode the runner routes answer `503`, so a
  maintenance window longer than 120 seconds ends a run in progress.
- **Expired**: a started run that no runner claimed within
  `QYM_PERFORMANCE_QUEUE_TIMEOUT_SECONDS` (600).

The maintenance loop ends silent and unclaimed runs every 15 seconds, and the
pages and runner calls apply the same rule on every read.

### Retention and switching the area off

Retention runs hourly in the maintenance loop: questions and log lines 90 days
after their run ended (`QYM_PERFORMANCE_DETAIL_RETENTION_DAYS`), report files 180
days after they arrived (`QYM_PERFORMANCE_REPORT_RETENTION_DAYS`), runs with their
results 730 days after they ended (`QYM_PERFORMANCE_RETENTION_DAYS`), runner
events after 30 days (`QYM_PERFORMANCE_EVENTS_RETENTION_DAYS`). A run that has not
ended is never deleted; targets, tokens and the runner are kept.

To switch the area off, stop any run in progress on its page, set
`QYM_PERFORMANCE_ENABLED=false` on every qym process and stop the runner (drop
the `performance` profile, or scale it to 0). The page and runner routes then
answer `404` "Performance is switched off"; the stored data stays and retention
keeps running. A runner left running counts the `404` as qym being unreachable
and stops a test it was running after 120 seconds; qym ends that run as
`interrupted`.

### Performance troubleshooting

- **401 / 403**: as for the Live worker: a wrong or revoked key, a key of another
  project, or a key owner who lost project access.
- **409 `instance_mismatch`**: another process registered under the same
  `RUNNER_KEY`. Run one process per runner name.
- **Runs end as `expired`**: no runner claimed them; the Runner page shows when it
  last reported.
- **422 `contains_token`**: the result or the report file held the value of a
  current sign-in token and was refused whole. Token text in log lines and events
  is masked before it is stored instead.
- **Run waits for a token**: the target refused the saved sign-in; the run page
  asks for a new refresh token, and the run carries on once it is sent.

## Evaluation Service experiments

This section is the runbook for Evaluation Service experiments: remote deployments
("environments") that qym launches evaluation jobs on. The user-facing workflow is in
the [Platform User Guide](../../packages/platform/docs/USER_GUIDE.md#experiments-evaluation-service).
The service's HTTP contract is in
[`evaluation-service-api-integration-v1.1.md`](../evaluation-service-api-integration-v1.1.md).
Code lives in `packages/platform/qym_platform/services/eval_*.py` and
`api/eval_*.py` / `api/experiments.py`.

### How it works

```
Browser ─► qym API: create experiment + N jobs (status QUEUED)
qym EvalDispatcher (background thread, leased)
   ├─ POST {env}/evals              submit (Bearer <environment key>)
   ├─ GET  {env}/evals/{id}         poll with backoff
   └─ POST {env}/evals/{id}/cancel  cancel
Evaluation Service ─► runs the qym SDK with live_mode=platform
   └─ SDK ingests the run into qym with QYM_API_KEY of the environment's project
qym ingest: verifies the one-time launch token → run origin = official, run ↔ job link
```

**Duplicate runs (one official + one local for the same job).** The service can run a
job's SDK process twice with the same launch token: Celery redelivers a task whose
worker was lost or killed by the task time limit (`task_acks_late` /
`task_reject_on_worker_lost`, hard limit 7200s by default), Beat re-enqueues a
`PENDING` job every 60s, a job is re-run by hand, or the job's evaluator config lists
several `models` (the SDK then creates one run per model, all with the same token).
Ingest links exactly one run per job. Since the re-run handling in
`services/eval_run_linking.py`: if the linked run is dead (`FAILED`, `STOPPED` with
`lease_timeout` / `upload_incomplete`, soft-deleted, or `RUNNING` with no event for
`QYM_RUN_STALE_TIMEOUT_SECONDS`) the re-run takes the link and becomes **official**;
the dead run is closed `STOPPED` / `superseded` and both runs record the hand-over in
`run_metadata.qym_launch` (`supersedes_run_id` / `superseded_by_run_id`). If the linked
run is alive or finished, the re-run stays **local** and is flagged with
`run_metadata.qym_launch.link_outcome = "already_linked"` and `linked_run_id`. To find
duplicates: `SELECT id, origin, status, created_at, run_metadata->'qym_launch' FROM runs
WHERE run_metadata->'qym_launch'->>'job_id' = '<job id>'` (ingest also logs
`job … is already linked to run … stored as a local duplicate`). Twins created within
seconds of each other and with different `model` values point at a multi-model config;
a twin created about `task_time_limit` (or a broker visibility timeout) after the first
run points at Celery redelivery — raise the service's task time limit above the
longest run, or disable late acks for `run_eval_job`. A twin whose `link_outcome` is
`token_mismatch` or `unknown_job` means the worker ingested with stale metadata or
against another platform/database (service split: ingestion must share
`QYM_DATABASE_URL` with main). Keep `QYM_EVAL_JOB_TIMEOUT_SECONDS` above the longest
run: a `TIMED_OUT` job is no longer polled, so a run finishing after it stays official
but the job's status is never updated from it.

Two background threads carry the integration. They run next to the dashboard summary
and maintenance loops:

| Thread | Does | Interval |
|---|---|---|
| `EvalDispatcher` (`services/eval_dispatcher.py`) | Claims due jobs, submits, reconciles, polls, cancels | Ticks every 2s when idle, 0.2s while it has work; up to 20 jobs per tick |
| `RemoteQueueSnapshotter` (`services/eval_remote_queue.py`) | Stores a redacted copy of each environment's remote `PENDING`/`RUNNING` queue for the Queue page | Scans every 5s; refreshes an environment at most every 30s |

The snapshotter refreshes an active environment while it has local jobs in progress.
Viewing the Queue page also schedules a refresh of a snapshot older than 30s. Page
requests never wait on the service.

### Roles and processes

`QYM_ROLE` decides which process runs the two threads:

| `QYM_ROLE` | HTTP | Dispatcher and snapshotter |
|---|---|---|
| `all` (default) | yes | yes, inside the API process |
| `api` | yes | **no** |
| `worker` (`python -m qym_platform.worker`) | no | yes; restarted by the worker if a thread dies |

At least one process with `all` or `worker` must run, or jobs stay `QUEUED` with no
`wait_reason` forever. Several processes are safe: every job is claimed with a
compare-and-set lease (plus `FOR UPDATE SKIP LOCKED` on PostgreSQL), so API replicas
with `QYM_ROLE=all` plus a worker never double-submit. The split-worker layout from
"Optional separate worker Deployment" above covers these threads too; the worker needs
the same `QYM_LLM_CONFIG_ENCRYPTION_KEY` and `QYM_ALLOW_PRIVATE_LLM_BASE_URLS` as the
API, because it decrypts keys and calls the services.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `QYM_LLM_CONFIG_ENCRYPTION_KEY` | empty | **Required.** Fernet key that encrypts environment keys, LLM connection keys and temporary-model keys. It also derives the one-time launch tokens (HMAC). Without it, creating an environment answers 400, launching or retrying an experiment answers 400, and queued jobs wait with `Launch tokens need QYM_LLM_CONFIG_ENCRYPTION_KEY`. Same value on every API and worker process. |
| `QYM_LLM_CONFIG_ENCRYPTION_KEYS_PREVIOUS` | empty | Comma-separated keys that were current before a rotation. Still used to decrypt, and to derive launch tokens of jobs launched before the rotation; never used to encrypt. Drop after running `reencrypt_llm_keys` (see below). |
| `QYM_EVAL_SWEEP_MAX_JOBS` | `64` | Maximum jobs per launch (combinations × the jobs each environment receives: one combined job, or one per dataset version for a service without `datasets` and for "One run each"). Larger launches are refused before anything is written. |
| `QYM_EVAL_MAX_DATASETS` | `20` | Maximum dataset versions (`evaluator.datasets`) one experiment may name. More answer 422 `datasets_limit`. |
| `QYM_EVAL_EXPERIMENT_CREATE_RATE_LIMIT` | `30` | Launches per user per window (`0` disables). Counted from `eval_experiments` rows, so it holds across API processes. Dry-run previews are not counted. Over the limit: 429 with `Retry-After`. |
| `QYM_EVAL_EXPERIMENT_CREATE_RATE_WINDOW_SECONDS` | `3600` | Window of the launch rate limit. |
| `QYM_EVAL_JOB_TIMEOUT_SECONDS` | `8100` (2h15m) | A `RUNNING` job with no remote status change and no linked-run activity for this long becomes `TIMED_OUT`; also how long a failing remote cancel is retried. Keep it above the Evaluation Service's Celery hard limit (`time_limit`, 7200s); raise both together to allow longer evaluations. |
| `QYM_RUN_STALE_TIMEOUT_SECONDS` | `180` | A `RUNNING` run with no event received for this long is shown `STOPPED` (`lease_timeout`) until its next event. Measured on the platform's clock at receipt. |
| `QYM_ROLE` | `all` | See "Roles and processes". |
| `QYM_ALLOW_PRIVATE_LLM_BASE_URLS` | `false` | Allows `http://` and private or loopback environment URLs, private connection and temporary-model URLs, and `http://` models in experiments. Keep it off in shared deployments. |

**Rotating `QYM_LLM_CONFIG_ENCRYPTION_KEY`.** Decryption tries the current key and then
every key in `QYM_LLM_CONFIG_ENCRYPTION_KEYS_PREVIOUS` (Fernet `MultiFernet`), while
new values are always encrypted with the current key. The dispatcher derives each
job's launch token with whichever configured key matches the job's stored
`launch_token_hash`, so a job launched before the rotation and submitted after it still
links as **official**. Procedure:

1. Generate a new key (`python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`).
2. On every API and worker process, set `QYM_LLM_CONFIG_ENCRYPTION_KEY` to the new key
   and add the old key to `QYM_LLM_CONFIG_ENCRYPTION_KEYS_PREVIOUS` (comma-separated
   if older keys are still listed there).
3. Deploy. Everything keeps working: stored keys decrypt with the previous key.
4. Re-encrypt the stored values with the new key:

   ```bash
   python -m qym_platform.tools.reencrypt_llm_keys --dry-run   # counts only
   python -m qym_platform.tools.reencrypt_llm_keys
   ```

   It covers `project_llm_connections.llm_api_key_encrypted`,
   `eval_environments.api_key_encrypted` and `eval_experiments.secrets_encrypted`,
   commits per batch (`--batch-size`, default 200), skips values already on the
   current key (so it is safe to re-run) and prints JSON counts per column
   (`scanned`, `already_current`, `reencrypted`, `failed`, `failed_ids`,
   `skipped_changed`). It never prints keys. Exit code 1 means some values decrypt
   with no configured key (listed by row id in `failed_ids`); re-enter those keys.
   Exit code 2 means the current key is missing or malformed.
5. Wait until no job launched before step 3 is still `QUEUED`, `BLOCKED` or
   `SUBMITTING`, because their launch tokens still need the old key. Then remove the
   old key from `QYM_LLM_CONFIG_ENCRYPTION_KEYS_PREVIOUS` and deploy again. A job
   submitted after the old key is gone sends a token that doesn't match; the
   dispatcher logs `launch_token_hash matches no configured encryption key` (job id
   only) and the run is stored as **local**.

Per-environment settings (**Project Settings → Environments → Policies**, manager only):
`default_priority` and `max_priority` (default `NORMAL`), `allow_connection_keys`
(default off; reset when the URL changes). There is no per-environment in-flight cap:
the Evaluation Service limits concurrent runs and queues the rest itself (migration
`0080` drops the former `max_inflight_jobs` column).

### Deploying the release

The Evaluation Service tables come in migrations `0072`–`0082` on top of `0071`:

| Migration | Adds | Startup cost |
|---|---|---|
| `0072` | `eval_environments`, `eval_environment_schemas`, `eval_model_slots`; `project_llm_connections.available_for_experiments` | New tables and a constant-default column: instant |
| `0073` | `eval_experiments`, `eval_experiment_jobs`, `eval_remote_queue_snapshots`; `runs.origin` (default `local`, indexed) and `runs.experiment_job_id` | The `origin` column uses a constant default (no rewrite on PostgreSQL 11+), but its CHECK constraint and index scan `runs` once |
| `0074` | `eval_config_presets`, `eval_config_preset_versions` | New tables: instant |
| `0075` | `eval_experiment_jobs.attempt` and `retry_of_job_id`; per-attempt unique key | Small table |
| `0076` | `eval_run_scores` (best-run index, created empty); `eval_experiment_jobs.run_linked_at` | New table: instant |
| `0077` | `eval_experiments.qym_api_key_id` and `qym_api_key_encrypted` (the submitting user's key) | Nullable columns: instant |
| `0078` | `dashboard_run_versions` (filterable `versioning_metadata`, created empty) | New table: instant. The dashboard worker fills it: its shape reconcile requeues every run linked to a job, in batches of 100 back to back until none is left |
| `0079` | `datasets.private_test_set` (default false) | Constant-default column on the small datasets table: instant |
| `0080` | Drops `eval_environments.max_inflight_jobs` | Small table: instant |
| `0081` | `eval_model_slots.extra_field_maps` (existing slots get `[]`) | Small table: instant |
| `0082` | Empty `dataset_read_tokens` table (admin-issued per-project tokens, hash only) | New table: instant |

Steps:

1. Set `QYM_LLM_CONFIG_ENCRYPTION_KEY` on every API and worker process (if it isn't
   already set for LLM connections), plus any `QYM_EVAL_*` overrides.
2. Deploy the image. The API applies migrations up to `0085` before it reports ready,
   as for every release. A split worker starts after the API, with
   `QYM_SKIP_MIGRATIONS=1`. On a large `runs` table, time the `0073` scan on a
   populated copy before setting readiness deadlines.
3. Run the one-time score backfill once, from an API or worker pod or as a one-off Job
   with the same image and configuration:

   ```bash
   python -m qym_platform.tools.backfill_eval_run_scores [--project-slug SLUG] [--batch-size 200]
   ```

   It fills `eval_run_scores` for official runs scored before the table existed and
   repairs rows a failed completion hook missed. It is idempotent and safe to re-run
   at any time. It prints `{"runs", "scored_runs", "rows", "failed"}` and exits `0`
   on success, `1` when some runs failed, and `3` for an unknown project slug. On a
   fresh deployment there are no official runs yet and it does nothing.
4. Check the logs of the process that runs the loops for `Eval dispatcher started` and
   `Remote queue snapshotter started` (or `qym worker started`).
5. Ask a project manager to register an environment (next section) and launch one
   single-job experiment. Confirm the run arrives with the **Official run** badge.

Rollback: `alembic downgrade` below `0073` drops `runs.origin` and every experiment
row. `0075`'s downgrade keeps only the latest attempt of each combination. Prefer a
forward fix once experiments have run.

### Databases that ran the pre-merge eval branch (old revisions 0060–0070)

Before merging `main`'s `0060`–`0071`, this branch numbered its Evaluation Service
and dataset revisions `0060`–`0070`; they are now `0072`–`0082`. Alembic tracks only
the id, so a database stamped with an old id (for example preprod at the old `0070`,
`dataset_read_tokens`) would run the wrong revisions: `upgrade head` applies `0071`
and then fails in `0072` with a duplicate `eval_environments` table, and `main`'s
`0060`–`0070` never run. None of `main`'s `0060`–`0071` touch the eval or dataset
read token tables, so recover such a database (it must have reached the old `0070`;
upgrade it with the previous image first if not) with the API and worker stopped:

```bash
docker compose -f docker/docker-compose.yml run --rm --no-deps --entrypoint /bin/sh api -ec \
  'A="alembic -c packages/platform/qym_platform/migrations/alembic.ini"; $A stamp 0059 && $A upgrade 0071 && $A stamp 0082'
```

This applies `main`'s `0060`–`0071` on top of the eval tables and marks the eval
revisions as applied. Then start the API as usual.

### Environment setup and the ingest key

An environment needs two keys, going in opposite directions:

| Key | Where it is set | Used for |
|---|---|---|
| Service key (`EVAL_API_KEY` on the service) | Entered in qym when the environment is registered; stored encrypted | qym → service: submit, poll, cancel, list |
| Project API key (`QYM_API_KEY` on the service's workers) | Created in **Project Settings → API keys** of the project that owns the environment; configured on the deployment together with `QYM_BASE_URL` | service → qym: the SDK ingests runs into that project |

Setup, per deployment:

1. In the owning project, create a project API key.
2. On the Evaluation Service deployment, set `QYM_BASE_URL` to the public qym URL
   (including any `QYM_ROOT_PATH` prefix) and `QYM_API_KEY` to that project key.
   qym always sends `live_mode: platform`, so the worker's SDK streams to qym.
3. In qym, a project manager opens **Project Settings → Environments → Add environment**
   and enters the base URL (including the service's `EVAL_SERVER_PREFIX`, without
   `/evals`) and the service key. qym checks `GET /evals?limit=1`, fetches the
   env-overrides schema and the evaluator schema (`GET /evals/evaluator/schema`,
   guide v1.1), and proposes model slots. The URL must be `https://` unless
   `QYM_ALLOW_PRIVATE_LLM_BASE_URLS` is set.
4. Confirm the model slots (**Group LLM settings**) and, if the service may receive
   provider keys, turn on **Allow connection keys**.

**Schemas and refresh.** Each environment keeps two schema histories, each row
immutable and keyed by the sha256 of the canonical JSON: `eval_environment_schemas`
(env-overrides) and `eval_environment_evaluator_schemas` (evaluator, migration
`0086`). **Test**, environment creation and `POST …/eval-environments/{id}/schema/refresh`
re-read both; any project member may refresh (decision B18), and the new-experiment
page refreshes each selected environment once per visit. The refresh answer has
`changed` (either schema), `env_overrides_changed`, the env-overrides diff
(`added`/`removed`/`changed_types`) and an `evaluator` block with its own diff,
`supported` and `status`. On a change the launch form reloads the environment's form
and its Evaluation inputs card, and re-fetches the starting point with
`?remap=current` (B19), which also drops `evaluator.config` keys the new evaluator
schema rejects. The evaluator call never fails a refresh:

| `evaluator_schema_status` | Meaning | What qym uses |
|---|---|---|
| `unknown` | Not fetched since `0086` | The static `EvaluatorRequestConfig` (guide v1.0) |
| `available` | The service answered `GET /evals/evaluator/schema` | That schema: launch form, presets and launch validation |
| `unsupported` | The service answered 404/405 (older than v1.1) | The static `EvaluatorRequestConfig` |

A 401, timeout or 5xx on the evaluator call keeps the stored evaluator schema and
is returned as `evaluator.error`. New experiments refuse
`versioning_details` (422, QA round 2026-10): the service fills the run's versions itself.
Experiments created earlier keep theirs, merged at link time under the run's own values.

One environment URL belongs to one project. qym normalizes the URL (lower-case host,
no default port, no trailing `/` or `/evals`), and a platform-wide unique index refuses
the same URL in a second project ("already belongs to project X"). Use a separate
deployment per project.

**How official-run linking works** (`services/eval_run_linking.py`):

1. At launch, qym stores `sha256(token)` for each job. The token itself is derived from
   `QYM_LLM_CONFIG_ENCRYPTION_KEY` and the job id, and is never stored.
2. At submit, the dispatcher puts `qym_launch = {experiment_id, job_id, environment_id,
   combo_index, attempt, token}` and a secret-free `qym_config` into
   `evaluator.config.run_metadata`.
3. When the SDK creates the run, ingest looks up the job, verifies the token in
   constant time, requires that the job was never linked (`run_id` and `run_linked_at`
   empty, claimed with a guarded `UPDATE`), and requires that the run arrived in the
   experiment's project.
4. On success the run gets `origin = official`, `experiment_job_id`, and
   `owner_user_id` = the experiment's creator. `created_by_user_id` stays the ingest
   key's principal for audit.
5. The token is always stripped from stored metadata and event payloads. Later
   `run_started`/`metadata_update`/`run_completed` merges cannot change `qym_*` keys.

Any failed check stores the run as **local**, with a warning log line
`run <id>: … stored as local` (unknown job, token that did not verify, replayed token,
job already linked, or another project).

### Environment health

`health_status` is `ok`, `error` or `unknown`, shown as the health dot in Settings and
on the Queue page:

| Symptom | Cause | Fix |
|---|---|---|
| `error` with `Evaluation service rejected the environment API key` | The service answered 401 to a submit, poll, cancel or snapshot. The environment's queue pauses: new submits wait with `Environment unhealthy: API key rejected`, and polls say `Environment unhealthy; status may be stale` | Correct the key (`EVAL_API_KEY`) in qym, or restore it on the service. The dispatcher probes a paused environment every 5 minutes and resumes by itself when the probe passes; **Test** or a key change resumes it at once |
| `error` with a transport or 5xx message | The last **Test** or **Refresh schema** failed | Check the URL, DNS, TLS and the service, then **Test** |
| `unknown` | Never checked, or the URL or key changed | **Test** |
| `health_error = "runs arriving in project X"` | A run with a *valid* launch token arrived in project X, not the environment's project: the deployment ingests with another project's `QYM_API_KEY`. The run is stored local and the job stays unlinked | Set the deployment's `QYM_API_KEY` to a key of the owning project. `health_status` is not changed and dispatch continues, so this message stays until the next successful **Test** or **Refresh schema** clears it. Affected jobs finish from the service's status but never get an official run: **Retry** them after the fix |

A disabled environment (deleted while in use, or deactivated) blocks its queued jobs
with `Environment is disabled`. Jobs already on the service keep being polled.

### Dispatcher behaviour

**Claim and lease.** Each tick claims up to 20 due jobs in `QUEUED`, `SUBMITTING`,
`SUBMITTED`, `RUNNING` or `CANCELLING` whose `next_attempt_at` has passed and whose
lease is free or expired. The claim order is `COALESCE(next_attempt_at, created_at)`,
then `created_at`, then the job's own priority (HIGH, NORMAL, LOW), then `combo_index`; the Queue page shows jobs in exactly this order.
Across experiments qym does not order by priority, because the service enforces priority; the rank only decides which runs of one experiment (same `created_at`) are submitted first. The lease lasts
`LEASE_SECONDS` = 120s and is renewed before each step.

**No in-flight cap.** qym submits every queued job as soon as a dispatcher claims it:
the Evaluation Service bounds how many runs execute at once and queues the rest
(they show as `PENDING` remotely and `SUBMITTED` here). `QUEUED → SUBMITTING` is one
conditional `UPDATE` (still `QUEUED`, leased by this worker, no cancel requested), so
two pods never submit the same job. A job that loses that race waits with
`Waiting to submit to the evaluation service` and is rechecked after 10s.

**Submit.** `SUBMITTING` is committed before `POST /evals`, as the crash-safety marker.
Keys are decrypted in memory only. Outcomes:

| Answer | Result |
|---|---|
| `202` | `SUBMITTED` (or `RUNNING`), `remote_job_id` stored, first poll in 10s |
| `409`, HIGH job active | Back to `QUEUED` with `HIGH job <id> active`; retried after 30s, 60s, 120s, 240s, then every 5 minutes |
| `409`, other conflict | Back to `QUEUED` with `Evaluation service conflict: …`; retried after 15s doubling to 5 minutes |
| `422` or another 4xx | `BLOCKED` with `Rejected by the evaluation service`; the full message is in `error` |
| `401` | Back to `QUEUED`; the environment is marked unhealthy and paused |
| Timeout, transport error, 5xx, 429 | Stays `SUBMITTING` with `Evaluation service unreachable; checking before resubmitting`; reconciled after at least one lease length |

**SUBMITTING recovery (reconcile).** A `SUBMITTING` job whose lease expired (a pod
crashed mid-submit, or the answer was lost) is never resubmitted blindly. The dispatcher
lists `GET /evals?user_id=<experiment creator>` newest first, in pages of 500 (at most
20 pages, stopping at jobs created more than 10 minutes before the qym job). It matches
`eval_input.config.run_metadata.qym_launch.job_id`. It adopts the remote job when found
(`eval job … reconciled with remote job …`) and resubmits only when not. A failed list
keeps the job `SUBMITTING` and retries; a 401 during reconcile pauses the environment
and keeps the job `SUBMITTING`. If the log shows `reconcile gave up after N pages`, the
creator has more than 10,000 newer remote jobs, and a duplicate submit is possible.

**`LEASE_SECONDS` vs the client timeout.** The service client times out after 5s
connect plus 30s read, well under the 120s lease. Because a `SUBMITTING` job is only
reconciled after its lease expired, the original POST has certainly finished by then,
so reconcile sees its result. If the client timeout is ever raised, raise
`LEASE_SECONDS` with it; a POST that outlives the lease can be submitted twice.

**Poll backoff.** `SUBMITTED`/`RUNNING` jobs are polled every 10s for the first 5
minutes after submit, then every 30s until 30 minutes, then every 60s. A remote
`SUCCEEDED` stores the redacted `result` and `versioning_metadata` (falling back to the
legacy flat `agent_version`/`kb_version` keys). Remote `FAILED`/`CANCELLED` settle the
job. A remote 404 fails it (`The evaluation service no longer knows this job`).

**Merging with the linked run.** The service does not report `FAILED` reliably (D2), so
the linked qym run's status is merged in:

- a `FAILED` run fails the job; a `STOPPED` run fails it, or cancels it when it was
  cancelled from the queue or force-stopped by an admin;
- a `COMPLETED` run while the service still says `RUNNING` waits up to 10 minutes for
  the service's result (`Run completed; waiting for the service result`), then marks
  the job `SUCCEEDED`;
- a `RUNNING` job with no remote status change and no run activity for **2h15m**
  (`QYM_EVAL_JOB_TIMEOUT_SECONDS`; the service's 7200s hard limit plus margin)
  becomes `TIMED_OUT`. The clock only
  runs while the job is `RUNNING` and qym can observe it: a job still `PENDING` on
  the service (`SUBMITTED`) never times out, and neither does one whose service is
  unreachable or paused. Before the transition the dispatcher makes one best-effort
  `POST /evals/{id}/cancel` (as the experiment's creator). Its outcome is appended
  to the job's `error` (`… Remote job cancelled on the evaluation service`,
  `… already finished …`, `… unknown to the evaluation service`, or
  `… not cancelled: …` with the reason). A failed cancel is logged
  (`remote cancel after timeout failed`, redacted) and never blocks the timeout; a
  401 also pauses the environment.

When a job is terminal and its run completed, the completion hook writes the run's
`eval_run_scores` rows. After every status change, the experiment's aggregate status is
recomputed.

**Cancel and `CANCELLING`.** A queue or experiment cancel (the experiment's creator or
a project manager; audit action `eval_job.cancel`):

- cancels `QUEUED`/`BLOCKED` jobs that no dispatcher holds locally, at once;
- moves `SUBMITTED`/`RUNNING` jobs to `CANCELLING`, due now; the dispatcher calls
  `POST /evals/{id}/cancel` with the cancelling user's id on its next tick, so a bulk
  cancel never blocks the request;
- sets `cancel_requested_at` on a job being submitted right now; the dispatcher checks
  it before the submit, right after the `202` (then cancels remotely at once), after a
  reconcile, and on every poll.

`CANCELLING` outcomes: `200` → `CANCELLED`; `404` → `CANCELLED` with a note; `409`
(already finished) → back to `RUNNING`, polled at once to record the real outcome;
`401` → the environment pauses (`Cancelling; environment unhealthy: API key rejected`);
transport error or 5xx → retried with backoff from 15s to 5 minutes
(`Cancelling; evaluation service unreachable, retrying`). After **2h15m** of failed
attempts the dispatcher gives up and marks the job `CANCELLED`
(`… gave up after 2h15m`), because the service's hard limit has usually ended the
remote job by then. If the service still lists it, it becomes a stale remote job:
it keeps counting toward the cap and a manager can cancel it from the remote queue.
After a remote cancel, the
linked run is marked `STOPPED` with `status_reason = cancelled_by_user` (older runs:
`cancelled_from_queue`), unless it already ended; a killed worker never sends a
terminal event. The run page shows who cancelled it.

**Experiment-level Cancel** cancels queued jobs only. Jobs already running (status
`RUNNING` or with a linked run) keep going and are listed in `skipped_running`; send
`{"include_running": true}` (the UI does when nothing else is left) to stop them too.

**Settle sweep.** The experiment creator's qym API key stays valid for 10 minutes
(`KEY_REVOKE_GRACE`) after the last job finishes, so the SDK's last events
(`run_completed` included) still land. The dispatcher then revokes it, and first
closes out the run of any `SUCCEEDED` job that never got `run_completed`: `COMPLETED`
when every item arrived, otherwise `STOPPED` / `upload_incomplete`. A late
`run_completed` still replaces either inferred stop.

**Retry** clones the job into a new attempt row with a new launch token; the old row
stays in the history. A `BLOCKED` job is cancelled first. Retrying needs
`QYM_LLM_CONFIG_ENCRYPTION_KEY`, an active environment, and (at `HIGH`) the same
manager, cap and acknowledgement checks as a launch.

### TIMED_OUT and BLOCKED triage

Start on **Experiments → Queue** (or `GET /v1/projects/{pid}/eval-queue`): each
unfinished job shows `status`, `wait_reason`, `error`, `remote_job_id`,
`remote_status` and its linked run. Finished jobs show their `error` in the experiment's
job history.

**`BLOCKED`** jobs never move again without a retry. Fix the cause, then **Retry**.

| `wait_reason` | Cause | Action |
|---|---|---|
| `Rejected by the evaluation service` | The service answered 422 (or another 4xx). `error` holds its message, with `loc` paths | Usually schema drift: **Refresh schema** on the environment, fix the setting, retry. A 4xx other than 422 may be a service-side bug |
| `Model "X" no longer exists` | The bound project connection was deleted | Relaunch with another model (a retry reuses the same binding) |
| `Model "X" is no longer available for experiments` | **Available for experiments** was cleared on the connection | Re-enable it, then retry |
| `Model "X" uses an http:// base URL. Experiments need an https:// base URL…` (also for temporary models) | The model's base URL is plain `http://`, and `QYM_ALLOW_PRIVATE_LLM_BASE_URLS` is off | Change the connection to `https://` (or relaunch with an `https://` model), then retry |
| `Model "X" has no model name` | The connection has an empty model | Set the model on the connection, then retry |
| `Model "X" needs its API key, but this environment does not accept model keys` (also for temporary models) | **Allow connection keys** is off on the environment | A manager enables it, or relaunch with a keyless model |
| `The API key of model "X" could not be decrypted` | The connection's key was encrypted under a key that is neither `QYM_LLM_CONFIG_ENCRYPTION_KEY` nor listed in `QYM_LLM_CONFIG_ENCRYPTION_KEYS_PREVIOUS` | Add the old key to `QYM_LLM_CONFIG_ENCRYPTION_KEYS_PREVIOUS` and run `reencrypt_llm_keys`, or re-enter the connection key; then retry |
| `The API key of temporary model "X" is no longer stored; enter it again` | The experiment's temporary keys were cleared (every job settled) | **Retry** and enter the key when asked |
| `Model slot '…' has no binding` / `has an invalid binding` / `still holds a sweep` | A corrupt stored binding | Relaunch from the form |
| `Environment is disabled` | The environment was disabled | Re-enable it, then retry |
| `Experiment or environment no longer exists` | A parent row was deleted | Nothing to recover; relaunch |

**`TIMED_OUT`** (`No progress from the evaluation service or the linked run for 2h15m`)
means the service kept reporting `RUNNING` with no change and the linked run (if any)
sent no event for 2h15m. The service does not always write `FAILED` (D2), so this is
usually a worker that died.

1. Open the job's linked run. If it has events near the end, the worker died late;
   if there is no run, the worker probably never started the task. The service's logs
   for `remote_job_id` say which.
2. Read the end of `error`: the dispatcher already tried to cancel the remote job.
   `Remote job cancelled on the evaluation service` means the service worker was
   freed; nothing more to do.
3. Otherwise (`… not cancelled: …`), check the Queue page's **Remote queue**. If the
   remote job is still listed there, it carries a **Stale** badge: it still holds a
   service worker. The queue cancel
   no longer applies (the job is terminal, so it answers `already_terminal`); a
   project manager selects the stale job and uses **Cancel selected remote jobs**
   (or `POST /v1/projects/{pid}/eval-queue/remote/cancel` with its
   `remote_job_id`). The cancel is audit-logged. Fix the environment first if the
   note says the key was rejected or the service could not be reached.
4. **Retry** once the service is healthy.

The same applies to a job that the dispatcher cancelled after giving up on the remote
cancel (`… gave up after 2h15m`): if the service still lists it, it is stale.

**Jobs that do not move** (not blocked):

| `wait_reason` | Meaning | Action |
|---|---|---|
| empty on a `QUEUED` job | No dispatcher has claimed it | Check that a process with `QYM_ROLE=all` or `worker` runs, and its logs for `eval dispatcher tick failed` |
| `Waiting to submit to the evaluation service` | Another dispatcher pod took the job first, or it was cancelled meanwhile | None; rechecked after 10s |
| `HIGH job <id> active` | The service refused a submit while a HIGH job runs | Wait; retried with backoff up to every 5 minutes |
| `Environment unhealthy: API key rejected` / `Environment unhealthy` / `Environment has no API key` / `Environment API key cannot be decrypted` / `Environment unavailable: …` | The environment is paused or unusable | See "Environment health"; fix the key or URL |
| `Launch tokens need QYM_LLM_CONFIG_ENCRYPTION_KEY` | The dispatcher's process has no encryption key | Set it on that process |
| `Evaluation service conflict: …` | An unexpected 409 on submit | Retried with backoff; check the service if it persists |
| `Submitting to the evaluation service` | Mid-submit | Normal; if it lasts past 2 minutes, the pod likely died and reconcile runs next |
| `Evaluation service unreachable; checking before resubmitting` | The submit's outcome is unknown | Reconcile runs after at least 120s |
| `Queued on the evaluation service` | Accepted, `PENDING` on the service | The service's own queue is busy; this never times out. Cancel if it is no longer wanted |
| `Evaluation service unreachable; retrying` / `Environment unhealthy; status may be stale` | Polling fails | Check the service; the timeout clock is paused meanwhile |
| `Run completed; waiting for the service result` | The run finished before the service reported | Settles as `SUCCEEDED` within 10 minutes |
| `Already finished on the evaluation service; checking its final status` | A cancel found the job already terminal | Settles on the next poll |
| `Cancelling` / `Cancelling; …` | Remote cancel pending or retrying | Settles as `CANCELLED`, at the latest after 2h15m |

Useful log lines (logger `qym_platform.services.eval_dispatcher`):
`eval environment … rejected its API key; queue paused`,
`eval environment … is healthy again; resuming`, `eval job …: reconciled with remote job …`,
`eval job …: lease lost to another worker` (harmless), `eval job …: database busy,
retrying later` (lock contention; the lease expires and the job is retried),
`eval job …: dispatcher step failed` (the job backs off 5 minutes; investigate).

### Orphans and stale remote jobs

The **Remote queue** on the Queue page lists each active environment's `PENDING` and
`RUNNING` remote jobs from the latest snapshot. A remote job whose id matches no local
job of any status is an **orphan**. A remote job whose id matches a local job that is
already terminal (`TIMED_OUT`, `CANCELLED`, `FAILED` or `SUCCEEDED`) is **stale**
(`stale: true` with the local job in `match`, a **Stale** badge on the page): qym has
stopped tracking it, usually after a timeout whose remote cancel failed or a
`CANCELLING` give-up. A job that finished locally in the last 30s can show as stale
until the next snapshot. Stale jobs still occupy service workers. Common causes of
orphans:

- a job whose `POST /evals` answer was lost is `SUBMITTING` without a `remote_job_id`
  until reconcile adopts it. Its remote job shows as an orphan meanwhile. This clears
  itself within a few minutes;
- jobs submitted to the service by something other than this qym (see D8 below), or
  by a qym database that was since restored from a backup;
- jobs created before the integration.

Only project managers can cancel orphans and stale jobs (**Cancel selected orphans**,
or **Cancel selected remote jobs** when stale jobs are listed, or
`POST /v1/projects/{pid}/eval-queue/remote/cancel` with up to 200 ids). The call goes
straight to the service with the manager's user id. Ids that match a non-terminal
local job are refused (`refused_local_job`: cancel those through the normal queue
cancel, which keeps the job, run and experiment consistent), and ids that are not in
the latest snapshot are refused (`not_in_snapshot`). Every id sent is audit-logged as
`eval_remote_job.cancel`; for a stale job the entry has `stale: true`, the local
`job_id` and its `job_status`, and a successful cancel sets the job's `remote_status`
to `CANCELLED` (its status stays terminal). Cancelling the orphan of a job still being reconciled is safe:
reconcile adopts the remote job and the next poll records it as `CANCELLED`.

A snapshot shows "fetched … ago". `fetch_error` means the last refresh failed and the
items are from the last success. A paused (401) environment is not called; its snapshot
only records why.

### Assumption D8: qym is the service's only caller

The Evaluation Service has no job ownership: any holder of `EVAL_API_KEY` can list and
cancel every job. qym relies on being the **only** caller of each environment:

- the remote snapshot filters by status only, not by `user_id`, so every remote job is
  shown and any job qym doesn't know is an orphan that a manager may cancel;
- other callers' jobs share the service's own concurrency limit and queue with qym's;
- another caller's `HIGH` job preempts qym's running jobs.

Do not share an environment's `EVAL_API_KEY` with other clients. A deployment that has
other callers needs a separate deployment (or key-scoped ownership on the service) for
qym.

### Security notes

- Environment keys and temporary-model keys are Fernet-encrypted at rest, shown only as
  `••••last4`, never returned or logged, and never stored in `spec`, `params`,
  `qym_config` or copies of remote responses. 422 validation errors mask credential
  fields.
- Every remote response is redacted (`LLM_OVERRIDES.endpoints.*.api_key`) before it is
  stored or returned (D1); the remote snapshot keeps an allow-list of columns only.
- Environment URLs are `https://` only (unless `QYM_ALLOW_PRIVATE_LLM_BASE_URLS`), and
  every service call uses the SSRF-safe transport (pinned DNS, no redirects).
- Models used in experiments are `https://` only too (same exception): a temporary
  model with an `http://` base URL is refused at launch (`https_required`), an `http://`
  project connection is listed disabled in the model picker, refused per slot at launch,
  and blocks a queued job at dispatch, and it can't be marked **Available for
  experiments**. Root-cause-analyzer connections still accept public `http://`.
- Model keys only go to environments with **Allow connection keys**, which only a
  manager can enable and which resets when the URL changes.
- `HIGH` priority needs the environment's `max_priority`, a project manager, and an
  explicit acknowledgement, on launch and on retry (D9).
- Audit log actions: `eval_job.cancel`, `eval_job.retry`, `eval_remote_job.cancel`.

The full verification, with the enforcing code and tests, is in
[`EVAL_SECURITY_CHECKLIST.md`](EVAL_SECURITY_CHECKLIST.md).

### Multi-pod and load testing

[`EVAL_DISPATCHER_LOAD_TEST.md`](EVAL_DISPATCHER_LOAD_TEST.md) records the multi-pod
lease test and the 64-job load test on SQLite and PostgreSQL 16 (4 to 32 pods, with
injected timeouts, 5xx, HIGH conflicts and pod crashes): no double submit, no double
cancel. (Those runs predate the removal of the platform in-flight cap; the
harness no longer seeds or checks one.) Reproduce with
`python tests/platform/eval_dispatch_loadtest.py --workers 8 --faults` (set
`QYM_TEST_POSTGRES_URL` for PostgreSQL). The experiment status recompute is shared by
the API (cancel, retry) and the dispatcher and locks the experiment row on PostgreSQL,
so a queue cancel racing the dispatcher settling the last job still settles the
experiment (`test_eval_dispatcher_concurrency.py::test_queue_cancel_racing_a_dispatcher_settle_settles_the_experiment`).


### Estishraf Platform performance limits

Platform targets use the same Performance runner, project roles, production
confirmation, one-active-run rules and retention cycle. A process must register
`info.supported_target_kinds` containing `estishraf_platform`; missing capability
means chat only. qym never contacts the target. Platform Smoke and Breakpoint
plans have no dataset and keep a separate discovery result and dashboard steps.

The following settings apply only to platform payloads. Each defaults to its
structural ceiling and may be lowered, not raised. Setup and platform control
advertise the effective values; chat limits remain unchanged.

| Setting | Default / maximum | What it limits |
|---|---:|---|
| `QYM_PERFORMANCE_PLATFORM_PROGRESS_MAX_BYTES` | 262144 | Size of one progress report of a platform run |
| `QYM_PERFORMANCE_PLATFORM_SUMMARY_MAX_BYTES` | 16777216 | Size of a platform run's final summary |
| `QYM_PERFORMANCE_PLATFORM_DISCOVERY_MAX_BYTES` | 16777216 | Size of the discovery result (dashboards, charts, filters) |
| `QYM_PERFORMANCE_PLATFORM_MAX_DASHBOARDS` | 10000 | Dashboards one run may list |
| `QYM_PERFORMANCE_PLATFORM_MAX_CHART_ASSOCIATIONS` | 100000 | Dashboard-to-chart links one run may list |
| `QYM_PERFORMANCE_PLATFORM_STEPS_PER_RUN_MAX` | 50000 | Step records kept for one run |

An empty dashboard cap means all visible dashboards, subject to the explicit
resource ceiling. Overflow fails discovery and asks for a smaller explicit cap;
it never silently selects a smaller workload. Partial discovery and excluded
charts remain visible as incomplete coverage beside the native result.

The session cookie is encrypted as one jar; its hint shows only cookie count and
saved time. Deleted cookies retain a version/generation tombstone. Replaced jars
are retained encrypted for historical/late-result redaction and are covered by
`reencrypt_llm_keys` through `performance_target_tokens.history_encrypted`.
The step table is removed with detail retention, including manual child deletion
on SQLite. Discovery and summary persist until whole-run retention.

New ingest routes, under both normal and configured ingestion prefixes, require
a project API key and the claiming instance: PUT `.../runs/{run_id}/discovery`,
POST `.../runs/{run_id}/steps`. Reads remain project-member scoped; Viewers may
read but cannot start, stop, edit targets or supply sign-in. New page clients
send `X-Qym-Performance-Platform: 1`; old clients continue seeing chat only.
