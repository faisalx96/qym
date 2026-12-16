# November 2026 — Platform 2.2.0 (unreleased) / SDK 2.1.0

Projects gain a **Live** tab for real user turns reported by the evaluation worker, with daily health, searchable turns and evaluation evidence. The next SDK release makes repeat passes strictly sequential (below).

## Before you update

- **Automatic migration-order repair.** Image startup repairs PostgreSQL databases stamped by the pre-2026-11-12 Live head (`0100`, including those already advanced to `0102` with missing API-key/job-priority columns); see [Operations](internal/OPERATIONS.md#databases-migrated-by-an-image-from-before-the-2026-11-12-renumbering).
- **Migration `0094`.** Creates six empty `live_*` tables and their indexes. This is quick DDL with no backfill; existing evaluation runs are unchanged.
- **Six platform settings.** `QYM_LIVE_RETENTION_DAYS=180` keeps turns, scores and canary results for 180 days; `QYM_LIVE_CHART_IMAGE_RETENTION_DAYS=30` keeps chart screenshots for 30 days after their upload; `QYM_LIVE_STALE_AFTER_SECONDS=300` controls heartbeat staleness; `QYM_LIVE_TURN_BATCH_MAX=100` caps turns per ingest batch; `QYM_LIVE_DETAIL_MAX_BYTES=524288` caps a turn's opaque detail; `QYM_LIVE_TREND_MAX_DAYS=90` caps the trend window. These are the defaults.
- **Ingestion routing.** `/v1/projects/{project_id}/live/*` belongs on the ingestion surface and requires a project API key. The main app also serves it when `QYM_MAIN_INCLUDE_INGEST` is enabled. The ingestion alias uses `QYM_INGESTION_PREFIX` (default `/ingestion`); unprefixed ingestion paths depend on `QYM_INGESTION_LEGACY_PATHS`. In split deployments, include the rule from `docker/nginx.split.conf`: `location ~ ^/v1/projects/[^/]+/live/ { proxy_pass http://qym_ingestion; }`. UI reads under `/api/projects/{slug}/live` stay on main.
- **Optional compose `live` profile.** Both compose files provide `live-worker`. Configure the separate worker image with `QYM_LIVE_WORKER_IMAGE` and its credentials in `QYM_LIVE_WORKER_ENV_FILE` (default `./live-worker.env`), then run `docker compose -f docker/docker-compose.yml --profile live up -d` (or use `docker/docker-compose.split.yml`). The default image `qym-live-worker:unset` is a placeholder; the profile needs a supplied worker image. The worker sends reports to qym's ingest API; see [operations](internal/OPERATIONS.md) for deployment details.
- **Performance runner routing.** The runner routes `/v1/projects/{project_id}/performance/*` are ingest routes with a project API key, served like the Live ingest routes (main serves them while `QYM_MAIN_INCLUDE_INGEST` is on, and under `QYM_INGESTION_PREFIX`). Split deployments add the rule from `docker/nginx.split.conf`: `location ~ ^/v1/projects/[^/]+/performance/ { proxy_pass http://qym_ingestion; }`. The pages' routes under `/api/projects/{slug}/performance` stay on main.
- **Optional compose `performance` profile.** Both compose files provide `performance-runner`. Set the runner image in `QYM_PERFORMANCE_RUNNER_IMAGE` (the default `qym-performance-runner:unset` is a placeholder) and its four settings (qym address, project, API key, CA bundle) in `QYM_PERFORMANCE_RUNNER_ENV_FILE` (default `./performance-runner.env`, from `docker/performance-runner.env.example`), then run `docker compose --profile performance up -d`; see "Performance runner" in [operations](internal/OPERATIONS.md).
- **Migrations `0109` and `0110` (head `0110`).** `0109` creates six empty tables for root cause analysis by a project's RCA runner (`rca_settings`, `rca_runners`, `rca_investigations`, `rca_tasks`, `rca_artifacts`, `platform_controls`; quick DDL, nothing to backfill). `0110` creates two empty tables, `eval_launch_presets` and `eval_launch_preset_runs` (quick DDL, nothing to backfill), for ready-made evaluations that department users start from Run an evaluation.

## SDK (next release)

- **Repeat passes are strictly sequential.** With `samples=k`, pass n+1 starts no task until every item of pass n is scored and recorded (its `pass_completed` has been sent). Before, the next pass started as soon as the previous pass's tasks had run, so with slow metrics several passes ran tasks while an earlier pass was still being scored. Inside a pass nothing changes: task workers never wait on metrics. A run with slow metrics now takes longer (each pass waits for its own scoring tail); single-pass runs are unchanged. On the run page a pass in its scoring tail shows as running until it completes.

## What changed

### Run an evaluation

- **Ready-made evaluations for other departments.** A project Manager saves a launch preset: a name, a plain description, an environment and its official or saved config preset, the dataset, the metrics to summarise, and the few settings a department user may change (label, help, type, default). The product call limit (`evaluator.config.max_concurrency`) is set on the preset and never shown to the user.
- **The Run an evaluation page.** Members pick a preset, change only the settings it exposes and press Run. The page shows the place in the queue ("2 runs ahead of yours"), plain error messages instead of tracebacks, and a short results summary per metric (average, how many items passed) with a link to the full run. A second click while the same user's run of the same preset is queued or running shows that run instead of starting another one.
- **Routes.** `GET/POST /v1/projects/{project_id}/launch-presets`, `GET/PUT/DELETE .../launch-presets/{preset_id}` (writes: manager), `POST .../launch-presets/{preset_id}/run` (member) and `GET /v1/projects/{project_id}/launch-runs`. A run goes through the normal experiment launch, so it uses the experiment queue, priorities, rate limit and Evaluation Service as before.

### Performance

- **Estishraf Platform backend.** Performance also supports dashboard targets with encrypted session-cookie sign-in, Smoke and Breakpoint plans, discovery coverage, dashboard steps and separate summary measurements. Older runners remain chat-only unless they explicitly advertise platform support. New read clients opt in with `X-Qym-Performance-Platform: 1`; chat shapes stay unchanged. The undeployed `0108` migration now includes `performance_dashboard_steps`, target/run kinds, nullable platform dataset references, discovery and counters, and cookie history/version generations. Six bounded platform ingest settings are listed in Operations. Dashboard pages and the capable runner image are delivered separately.

- **Load tests from the browser.** Projects gain a **Performance** area directly under Live. A person picks a target and its sign-in, a test (**Breakpoint**: users go up in steps until a limit breaks; **Smoke**: one user for a few minutes; **Soak**: steady load for hours), the load plan, and the questions from a published dataset of the project or an uploaded file, sees the plan drawn and checked, and starts the run. The run page follows it live (users, answers in flight, p95 against the time limit, errors by kind), lists every question asked with its answer, shows the log, and can stop it. The result says why the run ended and, for Breakpoint, the safe load, where it breaks and the recommended maximum; the report file is a download. Home lists the runs and the latest capacity result per target.
- **The runner.** The tests run in a separate runner image that polls qym's runner routes ([Performance Runner Protocol v1.0](performance-runner-protocol-v1.0.md)); qym never connects to it or to a target. A run is claimed once and never resumes: a runner silent for 120 s, or restarted, ends its run as **interrupted**, and what it measured is still accepted for 10 minutes. **Performance → Runner** shows its status, the API key it must use and its problems.
- **Targets and sign-in.** A Manager adds, edits and archives targets (name, address, paths, highest number of users, production switch). Members start and stop runs and save a target's sign-in tokens; they are stored encrypted with `QYM_LLM_CONFIG_ENCRYPTION_KEY`, shown by their last 4 characters, masked in every stored log line and event, and sent only to the runner's chosen key. A run on a production target needs a Manager and the target's name typed. Viewers read everything.
- **Settings and retention.** `QYM_PERFORMANCE_ENABLED` (default true), `QYM_PERFORMANCE_STARTS_PER_HOUR` (20 per person, 0 disables), `QYM_PERFORMANCE_MAX_USERS` (200) and `QYM_PERFORMANCE_MAX_DURATION_SECONDS` (28800), the runner timings and the request caps are listed in [operations](internal/OPERATIONS.md). Maintenance deletes questions and log lines after 90 days, report files after 180, runs after 730 and runner events after 30. Migration `0108` adds the nine `performance_*` tables (quick DDL); `reencrypt_llm_keys` also covers `performance_target_tokens.token_encrypted`.

### Data factory

- **Connect a dataset to the factory.** The project's new **Factory** page connects a dataset (one factory per dataset, the modify level on the dataset needed). An **analysis** job reads the production (else newest published) version, groups the items by one **metadata key** chosen at connection or later, and asks the project's LLM connection, per group, for the business rules the inputs and expected outputs follow, each assigned to the **rule categories** that fit it (the first is the primary one; its schema binds the body). Categories are yours: a name, a description for the agent and an optional strict **JSON schema**; a **General** category is seeded. The agent sees the existing rules with their ids and marks a restated one as the same rule; a consolidation call per group then drops candidates that reword an existing rule or each other. A rule is a plain **rule** or a **bridge** (`kind`): a bridge extends an item into the other groups of the grouping key it names (a join to another table, a cross-sell into another product). Rules may also be written by hand.
- **List-valued grouping keys.** A grouping key whose value is a list (the tables a SQL query reads) now files the item in every group it lists instead of leaving it ungrouped: the analysis reads it in each of those groups, generation offers it the rules of all of them, and the Settings key picker lists list keys (marked `list`) next to the scalar ones.
- **Examples in generation prompts.** A generation call shows the agent, with the new rule, up to three source items the rule's evidence names (the item being varied left out, those sharing a group with it first), so the rule is applied the way the dataset applies it. Hand-written rules have no evidence and keep the rule-only prompt.
- **Bridges open groups, not categories.** A bridge's targets are now groups of the grouping key (`bridge_to_groups`: other tables a query joins, other products), not rule categories; categories only classify rules, and the earlier rule that the next layer's rule had to come from the categories already on the item is gone. The analysis is told the dataset's groups and proposes bridges between them; the rule editor offers the known groups as chips and takes more by name. Migration `0107` adds the column, drops the category targets bridges had and turns those bridges into plain rules (mark them again, or run the analysis).
- **Official rules.** Every proposed rule is non-official until someone with the factory's **approve** level makes it official; an official rule edited by someone without that level goes back to non-official. The factory's access is its own, like a dataset's: **Everyone in the project** or **Only people listed** with per-person **view**, **modify** or **approve** levels; managers and admins manage.
- **Generate data.** A **generation** job branches the base items by the rules of their group: layer 1 adds one rule to an item, layer 2 one more rule to a layer-1 item, up to **max layers** (5), with a number of variations per item and layer and an item cap. Each layer picks from the rules of the item's groups and the global ones; a bridge extends the item into the groups it opens for the layers after it (a list-valued grouping key gains them). The agent writes the new input and its expected output. The items land at once in a **new draft dataset** of the project (named after the source, tagged `factory`, with the source's access settings), each with `metadata.factory` naming the base item, the parent, the layer, the rules applied, the bridges and the item's groups, so they are reviewed and edited in the dataset pages; the factory's **Generation** tab lists the jobs and their datasets. Jobs run in the workers service in split mode (`factory_jobs`, leased like maintenance jobs); `QYM_FACTORY_LLM_CONCURRENCY` (default 4) caps the model calls in flight per job, `QYM_FACTORY_LLM_TIMEOUT_SECONDS` (default 180, one retry) bounds one model call, and `QYM_FACTORY_ANALYSIS_BATCH_ITEMS` (default 25) sets the items one analysis call reads. A heartbeat renews the job's lease, flushes its log and honours a cancel request every 40 s while calls are in flight, so the log shows each call as it is answered and a cancel no longer waits for the batch. Migration `0105` adds the six tables (quick DDL), `factory_rule_links` holding a rule's further categories and a bridge's targets.

### Bookmarks

- **Bookmark a run into a group.** The run page's **Bookmark** button saves the run with a markdown note into one of your **bookmark groups** (a new group can be typed in the dialog; a first bookmark goes to **General**), and the group can be changed later. A bookmark is **private** (yours alone) or **public** (every member of the project sees it, with your name). The project's **Bookmarks** page lists the groups: yours, pinned ones first, and the groups of others that hold a public bookmark. **Pin** is a group's, not a bookmark's. Opening a group shows its runs in the **same table as the Runs page** (columns, sort, filters, select and compare; a run opens the same way), with a **Notes** view for the bookmarks' notes. Migrations `0104` and `0106` add `run_bookmarks` and `bookmark_groups`. Viewers read public bookmarks and save none; an archived project keeps its bookmarks read-only.

### Live evaluation

- **Three new diagnoses.** Live now names and filters `needs_review` (Needs review / يحتاج مراجعة), `not_verified` (Not verified / لم يتم التحقق), and `not_judged` (Not judged / لم يُقيَّم), including when older worker metric definitions omit them. Tags, turn verdicts, conversations, evaluator scores and day/trend distributions share nine fixed colours from the existing palette; Manifest problem and System problem are coloured too, and only Inconclusive is gray. Counts, filters and CSV exports retain all labels; old turns keep their diagnosis until re-evaluated. The existing Not OK count includes Inconclusive and the three new labels; primary rates still use non-skipped worker numeric scores. See the [diagnosis vocabulary and colour table](live-evaluation-ingest-v1.0.md#diagnosis-labels).

- **Worker page.** Control state, choose the worker API key, save settings versions or restore an earlier version, manage encrypted tokens and the database connection, preview or run jobs, and investigate grouped problems.
- **Ingest contract v1.2.** Adds the control document with conditional polling, job progress, worker events and the heartbeat `control` block; existing v1.1 producers keep working.
- **Migration `0096`.** Adds worker settings versions, jobs, events and source control fields, including the selected worker key.
- **Production configuration.** Set `QYM_LLM_CONFIG_ENCRYPTION_KEY` (saving a token without it returns 409) and `QYM_ALLOW_PRIVATE_LLM_BASE_URLS=true` for the private cluster gateway.

- **Three pages under Live.** Overview combines the worker heartbeat, daily counters, diagnosis mix, metric means, service health, canaries, a 14/30/90-day trend and the Days table. Turns supports filters, search, sorting and CSV export. Turn detail brings together diagnosis, answers and SQL, judges, charts, services and tools, conversation and evaluator evidence. Pages adapt to narrow screens, keep Arabic text within LTR controls and support keyboard navigation.
- **Ingest guide v1.3.** The [Live evaluation ingest guide](live-evaluation-ingest-v1.0.md) documents source registration, heartbeats, metric definitions, daily counters, turn batches, chart screenshots and snapshots, canaries and reconciliation, including project-key authentication and per-turn rejection results.
- **Chart screenshots.** The turn page shows uploaded chart screenshots. Ingest contract v1.1 adds raw PNG uploads linked by chart ref; migration `0095` stores the images in `live_chart_images`. A screenshot is kept for 30 days after its upload; after that the turn page says it is no longer stored, and the chart's scores and reading stay with the turn.
- **Chart snapshots.** A worker can upload the drawn chart as text (its HTML and SVG, about 6 KB compressed) with the page stylesheet once per renderer build, and the turn page redraws it in a sandboxed frame under the caption "Redrawn from the saved chart." Ingest contract v1.3 adds the two uploads; migration `0103` stores them in `live_chart_snapshots` and `live_chart_styles`. A snapshot is kept as long as its turn. Charts that cannot be captured as text still arrive as PNG. `QYM_LIVE_CHART_SNAPSHOT_MAX_BYTES` and `QYM_LIVE_CHART_STYLE_MAX_BYTES` (2 MiB each) cap the two uploads.
- **Retention.** Maintenance deletes expired turns with their scores and canary results in batches (180 days by default), deletes chart screenshots 30 days after their upload, retains daily counter rows for 730 days and records an audit entry when data is removed. Sources and metric definitions remain.
- **Development seed.** `python frontend/scripts/seed_live.py --base http://127.0.0.1:8800 --slug demo --days 14` populates a development project through the ingest API with synthetic English and Arabic turns, diagnoses and evidence. The default is 14 days and 30 turns per day; the final heartbeat ages normally, so a seeded source becomes stale after the configured interval.

# October 2026 — Platform 2.1.0 / SDK 2.1.0

One evaluation can run over several datasets, and several versions of one dataset, at once. SDK 2.1.0 takes a list for `dataset=`, `qym run create` repeats `--dataset`, and the platform shows such a run (a union run) with a Datasets group in its header, a per-dataset score table and a Dataset column and filter on its items. A single dataset, written as before, behaves exactly as in 2.0.0: same item ids, same upload, same results file. Platform 2.1.0 still accepts SDK 2.0.0 runs; SDK 2.1.0 union runs reach a 2.0.0 platform as a plain run named by its label (the per-dataset view needs 2.1.0).

Experiments can run several datasets, each at several versions, and can choose the task an Evaluation Service runs.

Feedback gets an assistant: anyone signed in describes a need, the assistant collects the business case and proposes a prioritised request, and administrators triage and export the list (new Admin tab, Feedback agent; `openpyxl` joins the platform dependencies). Both need the Evaluation Service integration guide v1.4 (`docs/evaluation-service-change-request-v1.4.md`); services on v1.3 keep working and receive one job per dataset version.

## Before you update

- **Migrations `0089`–`0108`.** `0108`: eight empty performance tables (`performance_runners`, `performance_targets`, `performance_target_tokens`, `performance_runs`, `performance_questions`, `performance_log_lines`, `performance_reports`, `performance_events`; quick DDL, nothing to backfill). `0107`: `factory_rules.bridge_to_groups` (quick DDL); the category targets of bridge rules are dropped and those bridges become plain rules. `0106`: `bookmark_groups` and `run_bookmarks.group_id` (quick DDL plus a small data step: every existing bookmark is filed in a `General` group of its author, and a pinned bookmark pins that group; `run_bookmarks.pinned` is dropped). `0105`: six empty data factory tables (`data_factories`, `factory_grants`, `factory_rule_categories`, `factory_rules`, `factory_rule_links`, `factory_jobs`; quick DDL, nothing to backfill). `0104`: an empty `run_bookmarks` table (quick DDL) for run bookmarks. `0103`: two empty tables for live chart snapshots and their stylesheets (quick DDL). `0102`: the project role `VIEWER` (enum value, quick DDL) (C033). `0101`: covering indexes on `run_item_pass_scores` and on every `spans` partition, so the numbers of a run read from the index alone; over 256 MB a maintenance job builds them CONCURRENTLY and vacuums finished span partitions (C073). `0100`: an empty `run_create_keys` table (quick DDL); `POST /v1/runs` accepts an `Idempotency-Key` header and returns the first run for a repeated key, and the SDK sends one and retries a timed-out create once (C190). `0099`: an empty `run_step_latency_summaries` table (quick DDL); the run page stores its step-latency summary there on first read (C022). `0098`: a partial index for outbox retention on `dashboard_change_events`; on a table over 256 MB a maintenance job builds it CONCURRENTLY (C074). `0097`: data only, pins the `production` analysis rule alias of every project that has published rule versions but no alias to the version that was live, because a publish with "Set as production" off no longer goes live (C016). `0096`: the worker-control tables `live_worker_settings`, `live_jobs`, `live_worker_events` and six `live_sources` columns (quick DDL, no backfill). `0095`: the empty `live_chart_images` table for screenshots attached to live turns (quick DDL, no backfill). `0094`: six empty `live_*` tables for Live evaluation (quick DDL, no backfill). `0093`: `eval_experiment_jobs.priority` (nullable `VARCHAR(10)`); every existing job gets the priority of its stored request body, else its experiment's. Runs of one experiment may now have their own Low / Normal / High priority (`job_priorities` on launch, `priority` on each job, `priorities` counts on the experiment); within one experiment High runs are submitted first. `evaluator.task` is now one task id per experiment (the per-environment object is still read); a ticked environment that does not offer the task is a launch error, never a silent Worker default. `0092`: `api_keys.kind` (default `user`) and `api_keys.experiment_id` (nullable, indexed); quick DDL. Existing keys named `Evaluation Service · …` that an experiment references become experiment keys and get the scopes `runs:write` and `datasets:read`; no other key changes. `0091`: four empty tables for AI-assisted feedback (quick DDL), nothing to backfill. `0089`: Quick DDL: the `run_datasets` table, `runs.dataset_count` (default 1) and `run_items.dataset_position` (nullable). There is no backfill: existing runs read as single-dataset runs, and no index is added to `run_items`. `0090`: `eval_experiment_jobs.dataset_index` (default 0) and a unique job key widened by it. Existing jobs get 0. The downgrade refuses while a per-dataset fan-out exists. New setting `QYM_EVAL_MAX_DATASETS` (default 20).
- **Union runs are not ranked.** The best-run index, best-run bases and a dataset version's trend ignore union runs (their scores cover different items than a single-dataset run's). They form their own combo in the dashboard, named by the run's label.

## SDK 2.1.0

- **Metrics default to "higher is better".** A metric that declares no `direction` is classified as `maximize` again: custom metrics passed as functions, metrics registered without a direction and `Metric(fn, score_type=...)` get the score ramp, Pass/Fail bars and verdicts on the platform. Pass `direction=None` explicitly for a metric that has no good or bad side (shown neutrally, as every undeclared metric was between SDK 1.8.0 and 2.0.0). Runs already uploaded keep their stored direction.
- **Several datasets in one evaluation.** `Evaluator(task, dataset=[...])` takes names, `DatasetRef(name, version=None, alias=None)` and dataset objects in any mix (`Evaluator(task, "support-tickets", ...)` and a one-entry list are the same call). Items load in list order; item ids become `name@version/raw-id` (the raw id stays in `item_metadata.qym_item_id`), and every item is tagged `qym_dataset`, `qym_dataset_version`, `qym_dataset_index`, `qym_dataset_version_id`. At most 50 datasets per run; the same dataset version twice is an error.
- **CLI.** `--dataset` is repeatable: `--dataset support-tickets@v3 --dataset billing-faq@alias:production --dataset ./local.csv`. `--dataset-version` / `--dataset-alias` stay as defaults for values without a suffix. One `--dataset` without a suffix is the same command as before.
- **Files.** A union results file (csv, xlsx) has `dataset` and `dataset_version` columns after `item_id`; resume checks every dataset's resolved version and stops with a message that names the pinned spelling when an alias moved.
- **Local viewer.** A union file or run shows its datasets in the header, a per-dataset score table computed from the rows, a Dataset column and a Dataset filter (`?dataset=name@version`).

## What changed

### Experiments

- **Customize bar: navigation at the far right, no launch shortcut.** The bottom bar of Customize and of the default preset editor reads **Skip to review** and **Cancel** at the far left, the run count and the first problem in the centre, and **Back** and **Continue** at the far right. The launch is the last step's button in Continue's place (**Launch N runs**, or **Publish vN** in the editor); the earlier steps no longer carry a Launch button, and Continue is never blocked by a problem. The home view keeps **Customize** and **Launch as is**.
- **Swept settings are columns in the review.** The review's run table has one column per swept setting, named as the form names it (Primary model, Milvus Search Threshold, Timeout), with the value you picked in each cell (the model connection's name, not the model id); linked settings share a "Linked: vary together" band. The Summary gains a **Swept settings** row and Changes names the swept settings instead of counting them. The `#` column is 48 px wide (a table header's minimum width is now measured on the header shown, not its accessible name).
- **Versions as the Evaluation Service reports them.** The Versions line of an environment box and the review's Versions row show every key of `versioning_details` in the service's order, the key as written, the value as reported (strings as tags, numbers as text, objects as compact JSON); a key the service no longer reports (such as a deprecated `image_version`) is not shown, and an empty answer reads "No versioning details reported". The best-run header and table, drift lines, the Experiments list's versioning filters and the best-run scope selects also name each key as reported ("All values", "Any value").
- **No empty band above the bar.** The bottom bar sits 14 px under the last card when the page is shorter than the window and rides at the window's bottom only while the page is longer (it used to stay at the bottom and leave up to 735 px of empty space on a tall screen).
- **Evaluation Service keys are scoped.** The API key the platform mints for an experiment can only upload runs and read dataset items (`runs:write`, `datasets:read`); other routes answer 403 with `X-Qym-Key-State: scope_denied`. Keys users create are unchanged (still unscoped). Settings, API keys now lists the experiment keys (and the experiment dataset read tokens, for admins) in a closed group under your own keys, with a link to each experiment.
- **Several datasets and versions per experiment.** The launch form's Datasets card takes any number of datasets, each with any number of versions or aliases, and a run shape: **One run each** (the default: one run per dataset version, grouped under the experiment) or **Combine into one run** (one run over every dataset version). A request to `POST /v1/projects/{id}/experiments` that names several dataset versions without `run_shape` gets `one_each`. An Evaluation Service whose evaluator schema does not declare `datasets` gets one job per dataset version even when you combine; the environment box says so. A launch is capped at `QYM_EVAL_MAX_DATASETS` dataset versions and, with fan-out, at `QYM_EVAL_SWEEP_MAX_JOBS` jobs.
- **"Latest version" and aliases are pinned at launch.** A job used to carry no `dataset_version` for "Latest version" and only `config.dataset_alias` for an alias, and a worker configured with `EVAL_DATASET_VERSION` ran both on that default (v1 on one deployment). The platform now resolves the entry when the experiment is launched (newest published version, or the alias's current version) and writes it into every job body; the job history shows `latest (v7)` / `production (v2)`, a retry keeps the pinned version, a clone resolves again. A project dataset the platform cannot resolve (unknown alias, no published version) is sent as chosen with a `dataset_version_unresolved` warning; a name that is not a project dataset is sent as chosen, silently.
- **Task per environment.** A ticked environment whose service declares `task` shows a **Task** control listing the tasks the service reports live (`GET /evals/tasks`, new platform route `GET /v1/projects/{id}/eval-environments/{env_id}/tasks`). The default is the worker's own task.
- **Experiment page.** A **Datasets and task** card, one matrix row per dataset version, job history grouped by dataset version and a **Task** column.

### Runs

- **A live repeat run no longer replays its whole event log on every page request.** The platform read the log whenever a pass had not started yet or no attempt was executing (the normal state while metrics are scored), which cost about one second per request for a run of 100 items, 30 metrics and 20 passes and made a watched run's page slow until it completed. Passes above the highest started pass are not gaps, and a live run between attempts reads only the lifecycle events of its current pass, never the metric events that make up most of the log.
- **Live refresh every 15 s, per deployment.** The run page probes a live run every `QYM_RUN_LIVE_REFRESH_SECONDS` (default 15, was 3) and reloads its rows no more often than that; the page reads the value from the platform.
- **An open item keeps its outputs when the rows refresh.** On a repeat run, a refetch of the run's rows (the page revisited after ten seconds, a live reload, an analysis finishing) replaced the per-pass outputs with their stripped index form while the item still counted as loaded, so every pass column read "No output was recorded." until the item was reopened. The loaded bodies now carry over as long as the server's digests agree; when an output changed, the item reloads its details instead.
- **Datasets group.** The run header's fact strip reads **Datasets** with a count tag that jumps to the new **Datasets** section; the first group of the chip band lists every dataset with its version, alias and item count (a deleted dataset stays, marked, without a link).
- **Per-dataset scores.** `GET /api/runs/{id}/datasets` (and the Datasets section) give each dataset's items, errors and mean per metric next to the run's own mean; the item-weighted mean of the rows equals the run's. Items have a Dataset column and a Dataset filter; **Show N** in the section sets it.
- **Runs list and compare.** A union run shows `3 datasets` in the Dataset column; the Dataset filter and the search match any of its datasets. Compare shows a notice when the compared runs evaluated different sets of dataset versions, and "What differs" lists them.
- **Upload.** `POST /v1/runs` accepts `datasets: [{dataset, dataset_id, dataset_version_id, version, alias, items, disabled_items}]` (1 to 50 entries; a repeated version is 422); `run_started` carries the same list; `POST /v1/runs:upload` takes an optional `datasets` form field. A run without the field is processed as before.
- **Access.** A run is restricted when any of its datasets is restricted or private for the reader: scores and the per-dataset table stay visible, item contents are hidden.
- **The runs table fills the page.** The runs list table reaches the bottom of the content area and scrolls inside, instead of stopping at a viewport-based cap that left empty space below its footer (132 px at 1440 x 900).
- **Task column 86 px (was 90).** The Dataset column grew to 120 px for the union count tag, which pushed the Date column, the default sort, 4 px under the frozen Actions column at 1280. Task gives those pixels back; saved column widths are untouched.
- **A frozen flex column never outgrows its table's scroller.** In a table wider than its scroller (the experiments, environments and queue lists have a minimum width of about 1000 px) the flexible name column took all the slack, and at tablet widths it grew wider than the scroller itself; a sticky cell cannot leave its row, so the frozen name scrolled away with the content. It is now capped at the freeze share (60% of the scroller) and the other columns share the rest.
- **The local viewer's bundle is self-contained again.** The per-dataset score table of the SDK viewer had been built on the app's data table, which pulled the router and the menu library into the offline bundle (745 KB, with external URLs); it is a plain table again (398 KB, no external references).

### Feedback

- **AI-assisted feedback.** Everyone signed in can describe a need (about qym itself or about a product they evaluate) and chat with an assistant that asks for the business need, who is affected, the workaround, the expected outcome, urgency and scope, searches existing requests and proposes a description, a priority (low to critical) and a complexity (S, M, L, XL) with its reasoning. Duplicates and conflicts are real requests; a possible duplicate is flagged on the card. You confirm or change the proposal before anything is submitted; the conversation stays on the request. Drafts are private and deleted after 30 days (a setting). Administrators set the status, revise priority and complexity with a note, link duplicates and decline with a reason; every action is in the history and the audit log. The list groups confirmed duplicates and, for administrators, exports the filtered rows as CSV, Excel, JSON or JSON Lines.
- **New Admin tab, Feedback agent.** One platform-level OpenAI-compatible connection (base URL, model, key encrypted like project connections, a test button) and two numbers (draft retention days, most messages per request). Feedback shows "not set up" until it exists. New variables `QYM_FEEDBACK_MESSAGES_PER_HOUR` and `QYM_FEEDBACK_DRAFTS_PER_DAY` (rate limits, 0 disables); `openpyxl` joins the platform dependencies.


# October 2026 — Platform 2.0.0 / SDK 2.0.0

Datasets get per-dataset access, disabled items and batch edits by metadata; experiments get a per-experiment dataset read token and a latency-sensitive queue option; the SDK ships the rebuilt local viewer and skips disabled items. Platform 2.0.0 still accepts SDK 1.9.0 and 1.8.0 runs, but only SDK 2.0.0 leaves disabled items out of a run.

## Before you update

- **Migrations `0087`–`0088`.** Both are quick DDL. `0087` adds per-dataset access (`datasets.access_mode`, the `dataset_grants` table) and the disabled-item columns on `dataset_items` (`disabled_at`, `disabled_by_user_id`, `disabled_reason`). `0088` adds the per-experiment dataset read token and the latency-sensitive flag to `eval_experiments`, the environments' `latency_sensitive_min_role`, the token `kind` / `experiment_id` on `dataset_read_tokens`, and the admission columns (`admitted_at`, `deferrals`, `deferral_reason`, `contaminated_attempts`) on `eval_experiment_jobs`. Existing datasets stay visible to the whole project (`access_mode = project`); existing items stay active.
- **Evaluation Service integration guide v1.3.** Per-experiment dataset read tokens are sent as `env_overrides.QYM_DATASET_READ_TOKEN` only when the environment's settings schema declares that key, and `latency_sensitive` is sent only when set. The platform's own address is sent as `env_overrides.QYM_BASE_URL` under the same rule. Presets that set `env_overrides.QYM_DATASET_READ_TOKEN`, `env_overrides.QYM_BASE_URL` or `latency_sensitive` themselves fail validation until edited: all three are platform-owned now (`docs/evaluation-service-api-integration-v1.3.md`, `docs/internal/EVAL_OPEN_QUESTIONS.md` D-B11).
- **Dataset item reads default to active items.** `GET …/items` returns active items unless `state=disabled` or `state=all` is passed; published versions report `disabled_count`. Clients that paged a version's items by count should pass `state=all`.

## SDK 2.0.0

- **Disabled items stay out of runs.** The dataset client asks the platform for the active set (`state=active`) and exposes `disabled_count` on the loaded version.
- **Rebuilt local viewer.** One `UIServer` serves the live viewer (`qym run create … --local-ui [--ui-port N] [--no-open]`) and saved results (`qym ui [FILE.csv|FILE.xlsx] [--port N] [--results-dir DIR]`), built from the same React app as the platform. A busy `--local-ui` port warns and the previous viewer is replaced; `qym ui` rejects files that are not CSV or XLSX and shows "Trace available" when only a trace URL exists.

## What changed

### Datasets

- **Per-dataset access.** A dataset is visible to the whole project by default. A manager, admin or the dataset's creator can restrict it to listed people with **View** or **Modify** (`GET`/`PUT /v1/datasets/{ref}/access`, Settings → Access). Users without access get 403 everywhere and no longer see the dataset in the catalog (`GET /v1/datasets?include_inaccessible=true` lists it with a `Restricted` badge); runs on it stay listed with item contents redacted ("Hidden: you don’t have access to this dataset’s items.").
- **Disabled items.** An item in a draft can be disabled with a reason (`POST …/items/{id}:disable`, `:enable`); the change takes effect on publish and is carried into later drafts, published versions stay immutable. The items table has an **Active / Disabled / All** control, badges, a banner on the version and history entries.
- **Batch edits by metadata.** `GET …/items:metadata-facets` lists the metadata paths and values of a version (dotted nested paths up to three levels), the items table filters on them (`meta=path:value`), and **All matching** disables, enables or deletes every matching item through `POST …/items:batch` (dry run by default; the confirm dialog shows the affected count and the request carries `expected_affected`).

### Experiments

- **Per-experiment dataset read token.** Launching mints a dataset read token for the experiment, sent to the Evaluation Service as `env_overrides.QYM_DATASET_READ_TOKEN` when the environment declares it, revoked ten minutes after the experiment settles and re-minted on retry. Any member can launch on any dataset; the token reads it. The experiment page shows the token under **Credentials**, the API keys tab lists experiment tokens, and a dry run warns `dataset_token_not_declared` when the environment does not accept the key.
- **Platform address on every submit.** A job whose environment schema declares `QYM_BASE_URL` receives this platform's `QYM_BASE_URL` in `env_overrides`, so an Evaluation Service shared by several qym instances reports the run to the instance that submitted it (guide v1.3 §4.3). Environments that do not declare the key keep reporting to the worker's own instance. The key is platform-owned: the launch form hides it and a configuration that sets it fails validation.
- **Latency-sensitive runs.** The launch form has a **Latency sensitive** checkbox that asks the service for its stricter queue; the review step and the experiment header show it, jobs show their admission line (deferrals with the service's reason, admission time, re-queued attempts) and the experiments list and queue filter on it. Each environment has a **Minimum role for latency-sensitive runs** (`latency_sensitive_min_role`, default `member`; managers can raise or lower it) and the dry run warns `vllm_ceiling_unset` when the service's post-run request ceiling is unset. New read-only route `GET /v1/projects/{id}/experiments/launch-datasets`.
- **Environment and Evaluation configurations steps.** The Customize wizard on the new-experiment page, and the default preset editor, has six steps: after **Models** come **Environment configurations** (environment and role overrides, sweeps) and **Evaluation configurations** (evaluation inputs), and **Raw JSON** sits on the final review step. Each configuration step shows how many values changed from the starting point.
- **Current versions inside the environment box.** On the new-experiment home view and on Customize step 1, a ticked environment's box shows the `agent`, `image` and `kb` versions a run started now would record, read live from the Evaluation Service's `GET /evals/versioning-details/current` (integration guide v1.2), with its own **Refresh**; an unticked environment shows none, and there is no separate versions block any more. Older services show "Not supported"; a service that cannot read its KB shows the reason. New read-only route `GET /v1/projects/{id}/eval-environments/{env_id}/versioning-details`.

### Runs

- **Column drag in the Columns menu works downward and past the fold.** Dragging a column's handle downward dropped nothing in Chrome, because the browser released the pointer capture when React re-inserted the dragged row to show the new order; the drag now listens on the document and captures on the list. Holding the pointer at the top or bottom edge of the list scrolls it, so a column can be dragged to the end of a long list.
- **JSON metadata chips open their viewer.** In the run header, a config or metadata value that is an object or array ("{ 3 keys }") is a button that opens the JSON viewer whether or not the chip band is expanded. Before, it opened only after "+ N more", which a run with few chips never shows.

### Operations

- **The `[async]` extra installs `greenlet`.** SQLAlchemy 2.1 stopped installing `greenlet`, which its asyncio extension runs on, so an image with `asyncpg` but without it failed with "The SQLAlchemy asyncio module requires that the Python 'greenlet' library is installed". The extra now includes `sqlalchemy[asyncio]`, and a deployment without `greenlet` no longer errors: the async engine is skipped with a warning and the async handlers use the thread pool.
- **Trigram index jobs install `pg_trgm` into `public`.** `backfill_dataset_search_text` and `build_runs_search_index` ran `CREATE EXTENSION IF NOT EXISTS pg_trgm` without a schema, so on a session scoped to its own schema (a per-tenant `search_path`, the test suite) the extension landed in that schema and vanished with it, and another session then failed its index build with `operator class "gin_trgm_ops" does not exist`. The jobs now name `SCHEMA public` (falling back to the server's default when there is no `public`); a database that already has the extension is unchanged.
- **Live dashboard refresh no longer waits on busy rows.** The summary worker's live rebuild of a running run used to wait up to `QYM_DB_LOCK_TIMEOUT_MS` (5 s) for a bucket or summary row held by another transaction, then log "Dashboard live summary refresh failed … ShareLock" and stall every other partition meanwhile. It now takes those rows with `NOWAIT`, skips the tick when a row is busy (debug log, `live_refresh_busy` counter) and retries after the interval, which is now `QYM_DASHBOARD_LIVE_REFRESH_SECONDS` (default 2). Frequent collisions at low load mean two loop processes are running; see "Several web processes in one pod" in `docs/internal/OPERATIONS.md`.
- **Stale bundle after a deploy.** A tab opened before a deploy used to show "Something went wrong: Unable to preload CSS for …" on its next lazy route (seen on the dataset page). The app now reloads itself once in that case; see "Serving the UI" in `docs/internal/OPERATIONS.md`.

# October 2026 — Platform 0.6.0 / SDK 1.9.0

Evaluation Service experiments get a schema-driven launch form, runs carry free-form versioning details, stops show within seconds, and the platform logs every error with its traceback. SDK 1.9.0 scores metrics in their own queue. Platform 0.6.0 still accepts SDK 1.8.0.

## Before you update

- **Migrations `0072`–`0086` (the head of that release).** Evaluation Service environments, experiments, presets and best-run scores, filterable run versioning, admin-only private test sets and dataset read tokens. All are quick DDL. These revisions were numbered `0060`–`0070` before `main`'s `0060`–`0071` were merged; a database stamped with one of the old ids needs the one-time re-stamp in `docs/internal/OPERATIONS.md` ("Databases that ran the pre-merge eval branch"). `0083` adds the job queue columns to `background_jobs` and the empty `service_heartbeats` table for the optional service split (main / ingestion / workers); the single-server layout is unchanged. `0084` adds the nullable `versioning_details` JSON column to `runs` and `eval_experiments` (metadata-only). `0086` adds the environments' evaluator schema history (`eval_environment_evaluator_schemas`) and two `eval_environments` columns.
- **Daily span partitions (`0085`).** Raw traces (`spans`) are now partitioned by day instead of by month, so `QYM_SPAN_RETENTION_DAYS` frees disk a day at a time. Existing monthly partitions keep their data and are dropped once their whole month expires; `0085` drops the still-empty monthly partitions pre-created for future months and creates daily ones 14 days ahead (`QYM_SPAN_PARTITION_DAYS_AHEAD`). See "Span partitions" in `docs/internal/OPERATIONS.md`.
- **New platform env vars:** `QYM_LOG_LEVEL` (default `INFO`), `QYM_LOG_FORMAT` (`text` | `json`, default `text`) and `QYM_SPAN_PARTITION_DAYS_AHEAD` (default 14). See "Logging" and "Span partitions" in `docs/internal/OPERATIONS.md`.
- **Timing logger renamed.** The per-request timing line now comes from `qym_platform.middleware.timing` instead of `qym.timing`; update any log filter that matches the old name.

## SDK 1.9.0

- **Metrics run in their own queue.** Task workers hand each output to a metric queue and move straight on to the next item, so a slow metric no longer holds up tasks. `QYM_METRIC_CONCURRENCY` (or `config["metric_concurrency"]`, default `max_concurrency`) sets how many items are scored at once. An item still completes, and reaches the platform with its scores, only after it is scored; the run ends once the queue drains.
- **`versioning_details` on runs.** Attach free-form keys with `EvaluatorConfig.versioning_details`, `qym run create --versioning-detail KEY=VALUE` or `--versioning-details JSON`. They show on the run page and in `qym run get` / `qym run list --json`. 1.9.0 sends them only when set, so it works with platform 0.5.0 too.

## What changed

### Experiments

- **Evaluation config tab.** Environment and role overrides, sweeps, evaluation inputs and Raw JSON have their own tab on the new-experiment page and in the default preset editor. Presets now show, save and restore every value: evaluation inputs, `run_metadata` and `report_k` are visible and can be cleared, edits survive leaving Customize, and a preset is applied only after every environment's form has loaded and again after a schema refresh.
- **Evaluation inputs from the service's evaluator schema.** qym reads `GET /evals/evaluator/schema` (Evaluation Service integration guide v1.1) next to the settings schema, on **Test**, schema refresh and when an environment is selected on the new-experiment page. The **Evaluation inputs** card, presets and launch validation follow it, so new `evaluator.config` keys such as `metric_concurrency` appear without a qym update and keys the service dropped are removed from presets on load. Services older than v1.1 keep the standard inputs, with a note on the card. On v1.1 services the experiment's **Versioning details** are also sent as `evaluator.config.versioning_details`.
- **Any schema shape.** Settings without a declared type, unions, open objects and mixed enums are detected and shown; nothing is dropped. A value that doesn't fit its field is edited as JSON, extra keys can be added and removed, and values no field covers appear under **Other values**.
- **Global model.** The Models step has a global model that sets every LLM endpoint at once (roles follow their endpoint). Endpoints changed afterwards are marked custom; a later global change overwrites all of them. A global model sweep is one axis, so two models give two runs.
- **Versioning details.** The launch form has a **Versioning details** box; the keys are stored on the experiment, kept by Rerun and merged into each linked run.

### Runs

- **Stops show within seconds.** Cancelling a job or force-stopping a run shows **Stopping…** on the runs list and run page within about 1–3 seconds, and other open tabs are told at once.
- **Every runs column can be hidden,** frozen ones included; the frozen block closes up without gaps.
- **JSON run metadata** opens in a collapsible viewer with expand/collapse all and copy.
- **Item metrics stay beside the item** after its dropdown is closed.

### Operations

- **Central logging.** One logging setup for every platform process, with request ids, tracebacks for every caught or unhandled error, redaction of keys, tokens, passwords and Authorization headers, and optional JSON output.
- **Daily span partitions** (see Before you update).

# October 2026 — Platform 0.5.0 (SDK 1.8.0 unchanged)

Fixes the P1 issues of the September design review: a run page you can read and filter without the page moving, a Reviews queue with project approval rules, faster dataset search and comparisons, and safer admin and sign-in. It needs no SDK update: SDK 1.8.0 works as is.

## Before you update

- **Migrations `0066`–`0071` (head then `0071`).** `0066` adds `background_jobs`, `0067` the project review rules (defaults keep today's behaviour), `0068` dataset search text and stored lineage counts, `0069` each run's stored overview inputs and the overview cache shared by every pod, `0070` the Runs search index job, `0071` each run's stored search text. All are quick DDL. `0068` queues the `backfill_dataset_search_text` job on every database: it fills search text, stores lineage counts, then builds the search indexes (the trigram index needs the privilege to create `pg_trgm`; without it search stays correct, only unindexed). `0069` queues `backfill_dashboard_overview`, which stores the overview inputs of existing runs (until it reaches a run, the overview reads that run as before, with the same numbers). `0070` and `0071` queue `build_runs_search_index` (one job runs), which fills each run's search text and builds the Runs search's trigram index over it CONCURRENTLY (without `pg_trgm` it logs that the index was skipped and finishes; the search stays correct, only unindexed). See `docs/internal/OPERATIONS.md`.
- **Scores of reviewed runs are locked.** Score edits and resets on a SUBMITTED or APPROVED run answer 403 ("Scores are locked…"); deleting passes of such a run answers 409. Reject or unapprove the run first. Scripts that override scores on reviewed runs need that step.
- **Dataset rights.** Moving the `production` alias and changing a dataset's slug need a project manager (or admin); members create, publish and delete their own datasets. Renaming a dataset's display name is audited (`dataset.renamed`); SDK/CI uploads that still use the old name keep failing with `409`, and the error now names the new name.
- **Paged dataset compare.** `GET …:compare` with `include_diffs=1&limit=N` now returns `summary`, `page` and that page's rows only; the full `added` / `removed` / `changed` / `unchanged` lists and `timestamps` come only without `limit`, as before.
- **Proxy trust for password sign-in.** With `QYM_AUTH_LOCAL_ENABLED=true` behind an ingress, set `FORWARDED_ALLOW_IPS` (or `--forwarded-allow-ips` in `QYM_UVICORN_ARGS`) so the sign-in limits see real clients; the API warns at startup when it is missing. Five wrong passwords pause sign-in for that email only from the client that sent them; one email allows 50 failures from all clients together in 15 minutes (`QYM_AUTH_LOGIN_EMAIL_CEILING`, `QYM_AUTH_LOGIN_EMAIL_CEILING_WINDOW_SECONDS`).
- **Optional `QYM_WEB_WORKERS`** (default 1) runs several web processes per pod; see the sizing notes in `OPERATIONS.md`.

## What changed

- Run page: a sticky section nav with counts and the item Filters, one header recipe for every section, filters and view changes that keep the reader's place, the reason each failing item failed, item deep links (`?item=`), the item view (filters, search, sort, page, layout, columns) in the address, previous / next run arrows in the order of the Runs list you came from, collapsed step latency and live updates while a run is running. The Overview trend keeps its range and task in the address.
- Reviews: opens on the Pending queue with progress, sorting and keyboard review; bulk actions refuse a stale selection and return the decided rows. Approve and reject decide only pending corrections and reset only approved or rejected ones (`409` otherwise, on Reviews, the run page and the API, checked under a row lock); in the All tab each bulk button acts only on the rows it fits and names how many it skipped. The run page shows each root-cause issue with its correction's status (older data could say pending in the issue while the correction was decided), so it offers Approve only where it applies.
- Approval rules per project: who may approve corrections (all members by default, or managers) and an optional "different reviewer" rule, enforced for approve, reject, reset, delete and bulk, with Self-approved shown.
- Submitting a run asks for confirmation with an optional comment; several runs submit in one request; managers and admins submit on behalf of the owner and can transfer a run to another active member, or all of a member's runs from the member-removal dialog.
- Datasets: indexed search over IDs, inputs, outputs and metadata; stored lineage counts; compare ordered by time with timestamps and paged diffs; Deleted datasets with restore.
- Runs list: keyed rows, stable menus, a run search (served by a trigram index), a custom date range; Deleted Runs lists every deleted run, page by page.
- Runs list: runs checked for Compare stay checked after Back and on return to Runs until you clear them or sign out, and the pager stays beside the selection actions; frozen columns that would cover more than about half the table scroll with it until they fit (date first, never the run name), and the Columns menu names them; your saved choice is kept.
- Runs list: Columns shows and hides every Runs column (Run name, Status, Task, Model, Dataset, Owner, Date, Analysis, Experiment, Version, Duration), frozen ones included; the frozen columns close up around a hidden one, a hidden Run name keeps its checkbox while selecting, and the table always keeps at least one column. A column choice saved earlier still applies, with every Runs column shown.
- Runs, Charts and Models: the project overview is aggregated in the database from each run's stored inputs and shared by every web process and pod, once per published change, with the same numbers as before.
- Admin: confirm-and-undo when disabling users, never zero active admins, no self-disable or self-demotion.
- Compare and Models: a baseline with noise bands, short labels, server-side model stats.

---

# September 2026 — SDK 1.8.0 / Platform 0.4.0

Fixes every P0 issue from the September design review: scores mean the same on every page, big runs open fast, reviews and archived projects stay as decided, and access ends when it should. The platform now requires `qym>=1.8.0`.

## Before you update

- **Everyone signs in once.** Sessions now live on the server (sign-out, password changes, resets and disabling a user end them everywhere). Cookies issued before the update carry no session and are refused. During a rolling deploy, users who sign in through an old pod are asked again by a new one.
- **Some API keys stop working at deploy.** Keys of archived projects answer 409 (`project_archived`); keys whose owner is no longer a member of the key's project (and is not an admin) answer 403 (`owner_removed`), including members removed before this release. `docs/internal/OPERATIONS.md` has a query that lists them.
- **Background work starts by itself after migrating to `0065`.** Every dashboard summary is republished once from its numeric records (`0060`, summary shape 5). `reclassify_metric_errors` (`0063`) and `project_item_failure_events` (`0064`) rebuild only the runs they find affected. `publish_ingest_flags` is manual: start it from Admin → Maintenance so runs finished before the update show the Incomplete tag in the runs list. The runbook lists each migration and job.
- **Metric errors change meaning for old SDKs.** Only `meta.status` (error, failed, timeout) marks a scorer error now. Judge failures from SDK 1.7.0 and older carried only `metadata.error`, so they read as a reason with a score of 0, also for history once the reclassify job has run.
- **Directions matter.** A metric with `direction="minimize"` leaves task and scorer errors out of its mean (0 is its best value) and never counts them as passes. Other metrics count errors as 0, but an errored pass never counts as a pass, also at a `pass_threshold` of 0 or below. A metric without a direction is shown neutrally (no red/green, no Pass/Fail). On the Datasets page, a score that spans runs is coloured only when all those runs declare the same direction.
- **Local summaries follow the same rule.** `get_metric_stats()`, `group_stats()`, `summary()`, `to_dict()` and the summary panel now read the same means and Pass@k as the platform. Scripts that gate on them can see different numbers than with SDK 1.7.0: a scorer error or failed task now lowers a higher-is-better mean (it was skipped), a lower-is-better metric no longer counts an errored pass as its best score 0, and its Pass@k passes lower scores (default threshold: its `pass_threshold`, else 0.2). A lower-is-better metric on which every item errored has no mean (`None`).
- **Repeat-run means change where a pass failed.** A repeat run judges task errors per pass: each item is the mean over its passes, a failed pass counting as 0 (left out when lower is better). Before, the pass that arrived last decided for the whole item, so the same passes gave a different mean when the last one failed.
- **Runs with rejected events complete, flagged Incomplete, with SDK 1.8.0.** Older SDKs hold `run_completed` when a refused event was the only line in its request (in practice a slow LLM-judge `metric_scored` the platform refuses), so such a run ends STOPPED instead.
- **A rejected outcome is not a clean result.** When the platform rejects an item's `item_failed`, its failed final attempt makes it a task error (a failed pass, in a repeat run). A completed run's item with no outcome at all shows as **Not received**: counted apart (`not_received_count`), and left out of Execution success and of the means.

## What changed

- Run means, pass means and error counts agree on the runs list, run page, Compare, Models, Overview, Charts and Insights. A reviewer's score counts everywhere it was given: on a pass, on a failed task, or on a repeat item as a whole.
- Execution success counts every pass of a repeat run; the KPI strip (Execution success, Runs with errors, Models, Items) covers the whole project or the active filter.
- Reviews: approved runs are locked against late data, each run keeps a review history, and withdrawing a decision restores the real execution outcome.
- Archived projects are read-only: they leave the project list, but admins and members still open their runs, dashboard, datasets and settings from Admin → Projects or a link, under a read-only notice. Every change answers 409, except revoking API keys, removing members and deleting the project. Archiving stops the project's running product evals and analyses, and the Archive dialog lists runs still in progress. Unarchive asks first and names the API keys that start working again. Trash purging of an archived project's deleted runs pauses until it is unarchived (migration `0065`).
- An admin password reset signs the user out of every browser, and its confirmation says so.
- Ingest judges each line on its own: one refused event no longer fails its batch, and the response lists `rejected_events`. A request whose every line is refused answers 422.
- Run and Compare text shows exactly as stored by default, with a Raw/Rendered switch; the Runs table lets you choose frozen columns.
- SDK 1.8.0: `direction` and `primary_metric`, verdict reasons under `metadata.reason`, rejected-event reporting and completion flagged incomplete. The local summary uses the platform's error rule and reports `error_count`, `task_error_count`, `metric_error_count` and `errors_left_out` per metric; metrics that return a `MetricResult` (LLM judges) count in it (they read 0.0 before). A metric that returns its own `metadata.status` of error, failed or timeout is recorded with score 0, like one that raises, so the error never lifts a mean or counts as a pass.

---

# September 2026 — SDK 1.7.0 / Platform 0.3.0

- Runs distinguish task failures from failed metric checks with the original ⚠ symbol: red for tasks, yellow for metrics. Retries use blue ↻. Counts open a breakdown; affected metric scores carry a warning.
- Counts include every pass and exclude metrics skipped after a task failure. Ordinary zero scores remain scores. Existing combined execution-error counts and score aggregation are unchanged.
- Migration 0058 queues existing dashboard summaries for background refresh from numeric projection records; it does not replay run event history.
- SDK 1.7.0 includes the public `BusinessRuleError` and `NonRetryableError` exceptions and the error-handling, streaming, and finalization changes merged since 1.6.0.
- Platform 0.3.0 includes the analysis/review, storage, and worker changes merged since 0.2.6.

---

# 🚧 qym — Since v0.9.0

**📅 August 2026**

---

The entries below cover the shipped work after `e2fda02` through `067cc6e`. The current consolidated entry is followed by the preserved historical commit notes.

---

### August 2026 — Estimator-aware repeats, balanced cohorts, and unified item review

- 🎯 **Collected n, reported k** — repeat experiments remain one logical `samples=n` run, while optional `report_k=k` publishes unbiased Pass@k and Pass^k from every possible k-pass subset of the larger stored pool; Avg, Max, Consistency, and Reliability continue to use all n executions
- 📐 **Uncertainty that matches the experiment** — repeat means use item-clustered bootstrap intervals, platform curves persist deterministic 95% item-bootstrap bands when at least 20 items are eligible, and score edits invalidate the cached analysis
- ⚖️ **Noise-aware decisions** — cohort comparisons now report metric deltas with execution-luck bands, two-sided p-values, and **Improved / Regressed / Within noise** verdicts; the Sweep view labels estimated Pass@k values and explains that “within noise” is insufficient evidence, not equality
- 🧮 **Execution-balanced cohorts** — cohort sides balance executions rather than rows: an ordinary run counts as one, a repeat run counts as its `samples`, and a completed pass can be selected independently through a `<file_path>::passN` reference
- 🧭 **Current repeat workflow** — the Runs table keeps each repeat experiment as one ordinary `×n` row and expands to group metrics plus real pass rows; completed passes deep-link into detail and can join cohorts directly
- 🔎 **Unified item review** — item rows stay compact until expanded, then expose independently toggleable output cards per pass or compared run, execution-level verdicts and traces, editable metric scores, and aligned per-execution judge details; nested AND/OR filters support multi-metric investigation

---

## Unreleased — LLM analyzer context and rule lifecycle

- **Evaluator traces** — optionally send the Live worker’s turn evaluation traces to a separate Langfuse project from Live → Worker settings.

The `llm_analyzer` branch extends the existing playground into a project-scoped,
metric-aware analysis workspace. The complete developer/operator record is in
[LLM analyzer branch changes](BRANCH_CHANGES_LLM_ANALYZER.md).

- **Metric-aware analysis** — analyze selected item/metric targets, persist
  independent diagnoses under `item_metadata.metric_analyses`, expose metric-scoped
  review candidates, and switch run/compare root-cause breakdowns by metric.
- **Project context** — add bounded reference-document libraries, nested
  field/custom-variable mapping, useful trace projection, secret
  redaction, reasoning-model parsing, confidence calibration, and prompt/test
  previews.
- **Versioned analyzer rules** — generate draft rules from project material and
  approved corrections, compare rule lineage, publish immutable snapshots, and move
  the `production` alias with guarded lifecycle operations.
- **Project LLM connections** — manage named encrypted provider configurations with
  default selection, connection testing, URL validation, DNS pinning, redirect
  blocking, and an explicit opt-in for trusted private endpoints.
- **Safe document extraction** — support text, DOCX, HTML, and PDF reference files
  with upload, expansion, page, character, CPU, and memory bounds; add `pypdf`.
- **Review semantics** — preserve append-only correction history, support metric
  scope, retain removed candidates as rejected history, and keep approved examples
  for rule inference rather than injecting them into every item prompt.
- **SDK/CLI and examples** — point `qym analyze` at the implemented `/api` route,
  report item-metric summaries, and expand the Text-to-SQL example with business
  context and judge metrics.

---

### `d226993` — Repeat runs: samples=k, pass@k, and per-pass views *(July 2026)*

- 🔁 **Native repeat runs** — `Evaluator(..., samples=8)` (or `qym run create --samples 8`) evaluates every dataset item 8 times as **one logical run**: k sequential passes with progressive per-pass metrics in the live TUI, per-(item, pass) checkpointing and resume, and the group set — **Pass@k, Pass^k, Avg@k, Max@k, Consistency, Reliability** — reported automatically
- 🎯 **Any k after the fact** — all passes are stored, so `result.pass_at(3)` / `result.pass_hat(3)` compute unbiased Pass@k/Pass^k for any k ≤ samples without re-running; `get_metric_stats()` gains bootstrap 95% CIs when sampling
- 🗄️ **Pass-aware platform storage** — migration `0023_repeat_runs` adds `runs.samples`, pass-scoped attempts (with per-pass outputs), and the `run_item_pass_scores` table; `run_item_scores` keeps one reduced-mean row per item/metric so every existing view keeps working, and old SDKs ingest unchanged
- 📊 **Repeat-run UI** — the runs list keeps one row per repeat run with an `×k` tag and expandable pass rows; run detail provides estimator-labelled group tiles, Pass@k/Pass^k curves, pass-count distributions, sweep rows, and pass-aware item outputs
- 🧹 **Duct-tape retired** — duplicating a run spec k times for pass@k is deprecated (the SDK warns "did you mean samples=k?"), and product-eval presets run one `samples=k` experiment instead of k parallel runs (API contract unchanged)

---

### `bd7759a` — AI evaluator playground

- 🤖 Added an **AI Evaluator Playground** modal to single-run and compare views, opened from **Auto-Analyze**, with filter-aware matched-item previews, pagination, live prompt preview, debounced auto-refresh, and one-click test runs on matched items
- ⚙️ Added playground controls for **system prompt editing**, **variable mapping**, **additional fields**, **correction-bank toggles**, **temperature**, and reusable category editing so reviewers can tune analysis before running it
- 🧪 Playground test results now expose the generated item context and few-shot examples so reviewers can inspect exactly what the analyzer will see before running it
- 🔌 Added `/api/runs/{run_id}/analyze-preview` and `/api/runs/{run_id}/analyze-test` plus config translation in the analyzer service so custom playground settings affect prompt generation and live analysis

### `b734338` — Shareable HTML exports and stricter domain drill-down

- 📄 Added **self-contained HTML export** for run pages via `/api/runs/{run_id}/export-html`, with CSS, data, and assets inlined for offline sharing
- ✍️ Run pages now expose **Share** and **Download with Changes** actions; exported HTML stays editable locally, preserves annotation edits in browser storage, and can be re-downloaded with changes baked into a new file
- 🏷️ Domain filtering now supports **AND matching** plus an **exclusive second-click mode** for sole-domain items, and performance breakdown cards now stay aligned with current item-level filters
- 📊 Breakdown cards got clearer click affordances and now sort non-root-cause groups by score instead of alphabetically

### `feb76e9` — Solution analysis

- 💡 AI analysis now suggests **solutions** alongside root causes, storing `solution`, `solution_note`, and source metadata on items and review corrections
- 🧩 Added **solution categories**, **solution notes**, and inline solution assignment/editing in run and compare views, including color-coded badges and a root-cause-to-solution Sankey view
- 🛝 Expanded the playground with **solution categories**, **additional instructions with custom-variable interpolation**, syntax-highlighted prompt previews, richer test-result inspection, and selected-item testing
- 🗃️ Added migration `0004_add_solution_fields` so AI and human solution corrections are persisted separately

### `ed12883` — Root cause details and notes

- 🔎 AI analysis now outputs **`root_cause_detail`** and **`root_cause_note`**, and both AI and human versions are stored on run items and review corrections
- 🏷️ Run and compare views now separate the **broad root-cause category** from the **specific issue detail**, with dedicated badges, shared notes, inline editors, and run-level detail cleanup flows
- 📊 Root-cause summaries became more hierarchical and filter-aware, compare view gained detail-aware category cards and solution flow visualizations, and the playground gained a reusable **detail catalog** for known sub-issues
- 🛡️ Partial saves for notes/details/solutions now preserve unrelated fields instead of clearing other analysis metadata

### `35ad025` — Corrections review UI foundation and overflow fixes

- 🧱 Added the initial **Corrections Review** UI shell with searchable correction cards, status statistics, source/confidence filters, bulk selection, and review action controls
- 🪟 Fixed long root-cause details, categories, and solution badges so they wrap correctly in single-run and compare views instead of causing horizontal overflow

### `232ca1a` — Corrections approval workflow

- 🗂️ Exposed a dedicated **Corrections Review** page from the dashboard navigation
- ✅ Added a full correction approval workflow with **pending / approved / rejected** statuses, reviewer attribution, review comments, bulk actions, and CRUD endpoints for review candidates
- 🔎 The review page now supports task search, source filters, confidence filtering, inline human edits, and bulk moderation flows for large correction queues
- 🧠 Only **approved** corrections now feed the few-shot correction bank used by AI analysis
- 🔄 Editing a correction from `/reviews` now syncs the corresponding run item metadata so review, run, and compare views stay consistent
- 🏷️ Run payloads now expose per-item **review correction status** so the rest of the dashboard can render approval state inline

### `d55dda6` — Approval filters and append-only revision history

- 🔍 Added **Approved / Not Approved** filtering to root-cause analysis in single-run and compare views, plus clearer approved-state pills and filter reset behavior
- 🕘 Introduced append-only **`root_cause_revisions`** history with numbered revisions, before/after states, actor source, and linked review candidates
- 📸 Reviews now preserve snapshots of **input**, **expected output**, **output**, and **scores** at correction time and display per-item revision timelines with review comments and statuses
- 🔒 Approval logic now **supersedes older approved candidates** for the same run item and keeps historical rows immutable, so the correction bank has one active approved example per item

### `310e6c4` — Metric visibility and stable item identity

- 👁️ Added a **metric visibility** dropdown on the runs dashboard with select-all/select-none controls and persisted preferences so users can hide noisy metrics without affecting others
- 🧬 CSV ingest and compare alignment now use deterministic **item fingerprints** when `item_id` is missing or positional, stabilizing cross-run matching for CSV datasets, imported runs, and run discovery
- 🧾 SDK CSV datasets now generate repeatable `csv_<fingerprint>__NNNN` item IDs from input, expected output, and immutable metadata, and the platform returns `compare_item_id` plus `compare_alignment_source` for transparency in comparisons and imported runs
- 🧪 Added platform and SDK test coverage around the new identity rules and CSV handling paths

### `df6d437` — Metric-driven drill-down

- 🎯 In compare view, clicking winner or pass-rate distribution segments now switches the item grid to the same metric used by the overview card before applying the filter
- 📈 In single-run view, clicking pass/fail bars on metric cards now selects that metric and filters the items table to passing or failing rows
- ✨ Added hover affordances on these metric segments so the drill-down behavior is discoverable

### `13e8dc4` — Header user menu and smarter root-cause catalogs

- 👤 Added a header **user dropdown** across run, compare, and reviews pages for quick access to **Profile** and **Admin**
- 🗃️ Analyzer root-cause catalogs now combine built-in defaults, current-run values, and approved task history, so playground suggestions reflect real reviewer vocabulary across runs
- 🔁 Approving a stale correction ID now promotes the active candidate for that run item instead of failing, and the few-shot loader can return the full approved bank when needed
- 📊 Approval-based counts and filters were tightened so approved vs not-approved items are tracked more accurately in run and compare views

### `2b2416c` — Category-to-detail maps and OTEL tracing

- 🗂️ Reworked root-cause catalog management from flat lists to **category → detail maps**, so the playground can add/remove categories and nested details and send that structure to the analyzer
- 🧠 Analyzer prompts can now bias each broad category toward the right known sub-issues from approved corrections
- 📡 Added optional **OpenTelemetry / OpenLLMetry** support in the SDK (`qym[otel]`) with spans linked to Langfuse traces, configurable OTLP export, and explicit tool-call spans between LLM calls
- 🔄 Evaluator and adapter execution now preserve tracing context across async paths so instrumented runs stay connected end to end

### `7828d5d` — Agent-native CLI package

- 🖥️ Replaced the old monolithic CLI with a Typer-based **agent-native CLI package** and noun-verb command groups: `run`, `metric`, `analyze`, and `config`
- 📦 Added structured `--json` output, standardized exit codes, shared output/error helpers, and platform API wrappers for automation-friendly use
- 🛠️ Added `qym run create/list/get/failed/compare`, `qym metric list`, `qym analyze run/summary`, and `qym config show/check`, while keeping `qym dashboard` and `qym submit` as top-level conveniences
- ♻️ Legacy invocations are auto-rewritten, including bare `--task-file ...` and `qym resume --run-file ...`

### `787144e` — Task listing and hidden tasks

- 📋 Added `qym run tasks` to list distinct task names from the platform
- 🙈 Added `hidden_tasks` platform settings support so operators can hide specific tasks from run listings and task discovery
- 🌐 The runs API now omits hidden tasks from grouped task payloads, so both CLI and dashboard listings stay focused on relevant work
- 📚 Updated operator and CLI docs, plus Docker configuration, for the new task-visibility flow

### `9353a7c` — Paginated runs loading

- ⚡ Runs API now supports **`limit` + `offset` pagination** and returns `total_count`, backed by a new run `created_at` index for faster large-list queries
- 🖥️ The dashboard renders the first page immediately, then fetches remaining pages in the background and merges them into state without discarding already-rendered data
- 🏷️ Group titles on the runs dashboard now prefer the resolved API `run_name` instead of reconstructing names from raw config
- 📈 This makes large installations feel much faster while still converging to the full run list

### `596fe81` — `PENDING` and `STOPPED` run states

- 🟡 Added **`PENDING`** and **`STOPPED`** to the run workflow status model and database
- ⛔ The SDK now sends **`STOPPED`** when a single run or multi-run session is interrupted with `Ctrl+C`, instead of leaving runs stuck in `RUNNING`
- 🔄 Dashboard status filters, auto-refresh logic, polling, and badges now treat `PENDING` as active and display `STOPPED` explicitly
- 📌 The runs table gained **sticky first columns** and sticky group headers so wide tables remain usable while scrolling
- 🧯 Event ingestion now dispatches status payloads by explicit type, fixing parsing issues around final status events

### `b1a7c80` — Version tracking

- 🌿 The SDK now auto-detects **git branch** and **git commit** for each run, with CLI overrides via `--git-branch` and `--git-commit`
- 🏷️ The runs API exposes version metadata from `run_config`, and the runs dashboard now shows a dedicated **Version** column with branch/commit search and sorting
- 🏆 Added a **Version Leaderboard** that aggregates performance by git commit, including run counts and the best-performing model per version
- 🔎 Added a version filter plus richer tooltips and badges so model comparisons can be tied back to code revisions

### `cae762d` — LLM-as-judge metric system

- ⚖️ Added **7 built-in LLM judge metrics**: `relevance`, `faithfulness_llm`, `correctness_llm`, `hallucination`, `toxicity`, `conciseness`, `tool_calling` — use them as metric names like any built-in metric
- 🏭 Added `create_judge()` **factory** for custom judges with binary or multi-level grading scales (e.g. excellent/good/poor/bad → 1.0/0.7/0.3/0.0)
- 📊 Introduced **`MetricResult`** dataclass carrying `score`, `label`, `explanation`, and `kind` for structured metric output
- 🔧 **`JudgeConfig`** with env var cascade (`QYM_JUDGE_MODEL`, `QYM_JUDGE_API_KEY`, `QYM_JUDGE_BASE_URL`) and clear error messages when not configured
- 🔁 LLM judge calls include **exponential backoff with jitter** (3 attempts) and safe prompt template substitution
- 🏷️ Platform now stores **`label`** and **`explanation`** on each metric score (new DB columns via migration `0010`), surfaced in the run detail view alongside numeric scores
- 📖 Updated **METRICS_GUIDE.md** and **USER_GUIDE.md** with built-in judge reference, custom judge examples, per-judge model overrides, and structured result documentation

### `afac91d` — Charts view redesign, dataset tabs, and retries

- 🗂️ Redesigned the charts view to render **one card per task** with **dataset tabs** inside each card, so teams can switch datasets without losing the task-level grouping
- 🧭 Added an inline **Run / Version / Model** segmented control in chart tables, including collapsible grouped rows, version-aware grouping, and consistent latency-last column layout
- 🔎 Extended dashboard filtering and presentation around datasets and versions, including version multi-select filters, better wide-table scrolling behavior, and unified **Select All / None** controls across multi-select dropdowns
- ✅ Simplified the approval filter in run and compare views to a single **All / Approved / Not Approved** select instead of the older multi-select pattern
- ⏱️ The SDK now retries failed item execution with **exponential backoff + jitter**, defaults `timeout` to **300s** and `max_retries` to **2**, and records `retry_count` per item
- 📥 Platform ingest now persists each item’s **`retry_count`** in metadata so retries remain visible after streaming to the dashboard

### `15c460b` — OTEL span capture and auto-instrumentation foundation

- 📡 Added **`span_completed` event type** and `SpanCompletedPayload` so the SDK can stream completed OTEL spans to the platform in real time alongside other run events
- 🗃️ Added a **Spans table** (migration `0011`) with `trace_id`, `span_id`, `parent_span_id`, `name`, `kind`, `start_time_ns`/`end_time_ns` (nanosecond precision), `duration_ms`, `status`, `attributes`, `events`, and `links` columns, indexed on `(run_id, trace_id)`
- 🔌 Added **trace API endpoints**: `GET /api/runs/{run_id}/spans`, `GET /api/runs/{run_id}/items/{item_id}/spans`, and `GET /api/runs/{run_id}/items/{item_id}/trace` returning spans, trace summary (span count, error count, duration), and item metadata
- 🔧 Span ingestion uses **savepoint transactions** so a span write failure never rolls back item data
- 🤖 **Auto-instrumentation** via `qym[otel]` — the SDK’s `QymSpanProcessor` captures completed OTEL spans from OpenInference instrumentors and streams them to the platform, with **deduplication** to prevent double-tracing when both a framework (e.g. LangChain) and a provider (e.g. OpenAI) instrumentor fire for the same call
- 🔇 Noise filtering removes low-value spans (`connect`, `dns.resolve`, `tls.handshake`) before storage
- 📖 Added comprehensive **AUTO_INSTRUMENTATION_GUIDE.md** covering setup, supported providers (OpenAI, Anthropic, Google, AWS Bedrock, Cohere, Mistral, Groq, Ollama, and more), frameworks (LangChain, LangGraph, LlamaIndex, CrewAI, Haystack), vector DBs (Pinecone, Chroma, Qdrant, Weaviate, Milvus), agent patterns, custom trace ID injection, privacy controls, and troubleshooting

### `ceff4fc` — Trace viewer integration into dashboard

- 🖥️ Embedded the **Trace Viewer** directly into single-run and compare pages, accessible per-item alongside existing Langfuse trace links
- 🌳 Trace viewer renders a **span tree** with typed SVG icons for each span kind — LLM (chat bubble), TOOL (wrench), AGENT (person), CHAIN (link), EVALUATOR (star), RETRIEVER (search), EMBED (matrix) — color-coded by type
- ⏱️ **Waterfall duration bars** show each span’s relative timeline position and duration within its parent
- 📋 **Detail panel** with tabbed interface: Messages (LLM input/output chat bubbles), Response (model, tokens, cost), Input/Output (tool arguments and results), Metrics, Scores, Raw attributes — tabs appear dynamically based on span type
- 🔎 Real-time **span search** with keyboard navigation (j/k, arrow keys, `/` to focus, Enter/Escape to expand/collapse)
- 📊 **Header metadata chips** showing span count, total duration, total tokens, total cost, error count, and score pills
- 🎨 CodeMirror 6-powered JSON syntax highlighting with modal expand views for large payloads

### `869d9b5` — Trace viewer styling and functionality polish

- 🎨 Major CSS and layout overhaul for the trace viewer — cleaner tree rendering, better spacing, and responsive panel sizing
- 🔄 Improved span attribute extraction and display across all tab types

### `6f19e0a` — Tree connectors, icon badges, and resizable panels

- 🌿 Added **SVG tree connectors** linking parent and child spans with clean line paths
- 🏷️ **Icon badges** with span-type coloring in the tree gutter
- ↔️ **Resizable divider** between the span tree and the detail panel — drag to adjust the split

### `a3097a8` — Event handling, span links, and ingest hardening

- 🔗 Added **span links** support (migration `0012`) for storing cross-trace references
- 🛡️ Platform span ingestion now handles **sanitization** of oversized attributes and malformed payloads, with test coverage for edge cases
- 📡 SDK platform client gained **span streaming** capabilities — completed spans are batched and sent alongside item events
- 🧪 Added platform ingest sanitization tests and SDK platform client tests for span streaming paths

### `7a38f3c` — Dashboard styling for trace viewer

- 🎨 Enhanced dashboard CSS with trace-viewer-aware styling, improved panel layouts, and refined typography for span detail views
- 📐 Trace viewer tree interactions became smoother with better expand/collapse animations and click targets

### `caa98a4` — Reasoning and message enrichment

- 💭 LLM spans now display **"Show Thinking" expandable sections** for assistant reasoning content, extracted from span attributes or structured `input.value`/`output.value` JSON
- 💬 **Message enrichment** reconstructs LLM chat histories from flat OTEL attributes into structured message bubbles with role, content, tool calls, and tool results
- 🔧 Reasoning is matched to assistant messages via smart indexing, so multi-turn conversations show thinking alongside the correct response
- 🧪 Added `test_otel_message_normalization.py` for message extraction and enrichment paths

### `f56e391` — Category chip selector for metadata breakdown

- 🏷️ Added an interactive **category chip selector** to metadata breakdown cards in both run and compare views — click chips to filter items by metadata category (e.g. complexity, domain) without opening dropdowns
- 📡 Enhanced OTEL instrumentation with improved span attribute handling and SDK dependency updates

### `5e08a1d` — Dashboard and trace viewer styling refinements

- 🎨 Refined dashboard CSS for trace viewer panels, improved responsive behavior and visual consistency
- 🔧 OTEL module refactored for cleaner span processing and attribute extraction

### `548e15a` — Trace viewer tree layout redesign, error connectors, and detail panel

- 📐 Redesigned the tree layout so span **icons sit in the gutter** with perfect pipe-to-icon centering at all nesting depths
- 🔴 **Red L-shaped error connectors** now extend from error spans up to the parent branch, making error paths immediately visible in the tree
- 🔇 **Framework noise auto-collapse** — pass-through wrapper spans from LangChain/LangGraph internals (ChannelRead, ChannelWrite, RunnableLambda, routing nodes) are automatically collapsed while preserving meaningful user-defined graph nodes
- ❌ Error spans **auto-expand** on load — the first error span and all its ancestors are expanded automatically so users land on the problem immediately
- 🔗 **Shareable trace URLs** via `?trace=itemId` query parameter for direct linking to a specific item’s trace
- 🏷️ Error detail box in the detail panel shows error type, message, and stack trace with copy buttons

---

# 🚀 qym v0.9.0 — Release Notes

**📅 March 2026**

---

## 🤖 Auto Root Cause Analysis

- 🤖 **LLM-powered auto-analyze** — one-click "Auto-Analyze" button on run and compare views pre-populates root causes using an LLM, with configurable filters (pass/fail, score threshold, skip already analyzed)
- 🔄 **Correction bank** — every human root cause assignment (with feedback notes) is stored and used as few-shot examples for future analyses, so the LLM improves over time as reviewers correct it
- ⚙️ **Per-user LLM configuration** — configure any OpenAI-compatible provider (OpenAI, OpenRouter, Azure, Ollama, vLLM) from the Profile page with connection testing
- 🧠 **Reasoning model support** — handles reasoning models like Kimi K2.5 and DeepSeek-R1 that separate thinking from output
- 🏷️ **AI vs Human badges** — AI-suggested root causes show a 🤖 prefix with confidence indicator; human-confirmed ones show ✓
- 💬 **Toast notifications** — clear guidance when LLM is not configured, directing users to the Profile page

---

# 🚀 qym v0.8.5 — Release Notes

**📅 February 2026**

---

## 📊 Compare View

- 📊 **Avg@K & Pass@K breakdown** — Performance by Category cards now show both average score and pass-at-K as big color-coded numbers, with a count toggle for root causes (All Runs vs Unique Items)
- 🏷️ **Multi-value domains** — list-valued fields like domain are unnested into individual badges, breakdown cards, and filter entries
- 💬 **Feedback on root causes** — add free-text feedback to any root cause assignment with inline editing, cancel/save actions, and visual save confirmation
- 🔍 **(No Root Cause) filter** — find items that haven't been triaged yet
- 📥 **Column selector on export** — a modal lets you pick which columns to include, with object fields (input, output, expected) expanded into selectable sub-fields

---

## 🖥️ Single & Compare Views

- 📊 **Tabular data rendering** — list-of-lists in metric metadata render as HTML tables with "Show all N rows" for large ones
- 📐 **Collapsible expected output** — long expected outputs start collapsed with a "Show more" toggle
- 🔧 **Smarter root cause dropdown** — flips above when near the page bottom, dismisses on scroll, stays open when scrolling within it
- 📥 **Richer CSV exports** — now include item metadata, metric metadata, root causes with feedback, trace URLs, and per-run status

---

## 🌐 Platform — CSV Upload

- 📋 **Full metadata ingestion** — `item_metadata` and `{metric}__meta__json` columns are now properly parsed and stored, so uploaded CSVs display metadata in the dashboard just like live runs
- 🔧 **Robustness fixes** — large fields (>128KB) and `NaN` values in metric metadata no longer cause upload failures

---

---

# 🚀 qym v0.8.4 — Release Notes

**📅 December 2025 – February 2026**

---

## 📢 Big News

**qym is now a fully deployed platform!** Evaluations are no longer confined to local machines — everything runs through a centralized web dashboard accessible to the entire organization. Run evaluations from the SDK, and results stream live to the platform where teams can review, compare, and approve them together. The local dashboard has been retired in favor of this new shared experience.

---

## 🌐 Platform

- 🆕 Centralized web platform for managing and collaborating on evaluations in one place
- 📡 Real-time streaming — results flow in live as evaluations run
- 🔄 Structured approval workflow with clear status lifecycle:
  - 🔵 RUNNING → 🟣 COMPLETED / 🔴 FAILED → 🟡 SUBMITTED → 🟢 APPROVED / ⛔ REJECTED
- 🔐 Role-based visibility:
  - 👨‍💼 **Managers** see all evaluations across the team
  - 🏢 **GMs & VPs** see only **approved** evaluations — leadership always views validated results
- 🏗️ Organization management — define **Sectors → Departments → Teams** from a full admin panel with user management, role assignment, and platform settings
- 🔑 Profile page — securely generate and manage API keys

---

## 📋 Runs View

- 📁 Smart run grouping — identical configurations are grouped with collapsible sections and a **"Compare All"** shortcut
- 👤 Owner column with color-coded avatars — see who ran what at a glance
- 🏷️ Readable run names instead of cryptic IDs
- ⋯ Role-aware action menu — Submit, Approve, Reject, or Delete in one click
- 📊 Live progress column — real-time completion percentages and item counts
- 🔗 Langfuse integration — one-click jump to the trace
- 🔎 Filter status bar — active filters for task, dataset, model, status, and search always visible

---

## 📊 Compare View

- 🛠️ Rebuilt from the ground up with 15+ new capabilities
- 🔍 Instant search across all items
- 🏷️ Metadata filters — slice by complexity, domain, or any custom field
- 📈 Score range filters — greater-than / less-than on any metric
- 📊 Interactive charts — click bar segments to filter the view
- 📥 One-click CSV export with active filters applied
- 🧩 Metadata breakdown cards — color-coded by complexity (🟢 easy → 🔴 hard → 🟣 expert) and domain, showing scores and latency
- 🏷️ Per-item metadata badges — complexity and domain displayed as styled badges on each item for quick visual context
- 📋 Per-item metadata display with configurable field selector
- 📝 Markdown rendering for inputs, outputs, and expected answers
- 📋 Hover-to-copy on any field
- 🏆 Winner badges — gold star on the best-performing run per item
- 📐 Aligned outputs — responses height-matched across runs
- ✅ Pass/Fail badges — each item shows a clear green Pass or red Fail indicator based on the selected metric's threshold
- 🔬 Root cause analysis — assign root causes to underperforming items directly from the compare view, with built-in categories (Hallucination, Reasoning Error, Context Missing, Knowledge Gap, and more) or custom values
- 📊 Root cause breakdown — aggregate cards show root cause distribution across runs, with a dedicated filter to drill down by cause
- 📊 Results and metadata are rendered as readable HTML tables when they are list-of-lists

---

## 🖥️ Single Run View

- 🎨 Completely redesigned — cleaner typography, better spacing, cohesive visual experience

---

## 📊 Models View

- 📉 Consistency and Reliability show "N/A" when data is insufficient instead of a misleading "0%"

---

## ⚡ Performance

- 🚀 Parallel metric execution — run multiple metrics simultaneously with `max_metric_concurrency`
- 🔔 Smart blocking detection — warns when code accidentally slows down the event loop, with fix suggestions right in the terminal

---

## 🛠️ SDK Enhancements

- 🔄 Zero-config platform streaming — set an API key and evaluations stream automatically
- 🏷️ `--task-name` flag — label evaluations with a custom name
- ⏱️ Accurate TUI timing — shows pure task duration, excluding metric overhead
- 💬 Friendlier error messages — clear guidance on file parsing issues
- 📁 Smarter file naming — results use the custom run name without redundant timestamps

---

## ⚠️ Breaking Changes

- 🖥️ `qym dashboard` now opens the platform instead of a local server
- 📄 Confluence publishing has been retired — use the platform or CSV export

---

Happy evaluating! 🎉
