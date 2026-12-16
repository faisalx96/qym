# RCA runner

The RCA runner finds why items of a run failed. It runs your root cause analysis kit with OpenCode, one session per failed item, then one review over all findings, and sends the findings back to qym as issues pending review.

It follows the same pattern as the performance runner and the live worker. It is a separate image that you deploy in your namespace. It calls qym over HTTPS with a runner key, and qym never calls it. Deploy one runner per project.

## How it works

1. A member presses **Start investigation** in the run's Root cause section. qym queues an investigation.
2. The runner asks qym for work every 5 seconds (`POST /v1/projects/{id}/rca/runner/claim`) and gets tasks of 3 kinds:
   - **prepare** downloads the run, builds `source_report.json` with the kit's exporter, and lists the items at or under the threshold with `scope.py`.
   - **item** runs for each item in scope. It fetches the item's traces (`fetch_trace.py`), writes the brief (`item_brief.py`), runs one OpenCode session with `prompts/worker.md` and checks the result (`validate_item.py`).
   - **review** merges every finding (`merge_items.py`), runs one OpenCode session with `prompts/review.md`, checks the document (`validate_output.py`) and renders it (`render_rca.py`). The review can send items back once with `REWORK:` lines.
3. qym saves each finding on its item as an AI analysis with a pending review correction. A human diagnosis or an approved analysis is never overwritten. The report files (Excel, Markdown, JSON, review notes) can be downloaded from the run page.

Each task runs in its own copy of the kit under `RCA_WORK_DIR/<task id>`, so sessions can't see each other's files. The runner holds a lease on every task and renews it with a heartbeat every 15 seconds. If the runner dies, qym gives the task to the next runner that asks, up to 2 attempts in all. On a normal stop (SIGTERM), the runner gives its tasks back without using an attempt.

Each session runs under a memory cap (`RCA_SESSION_MEMORY_MB`) and the project's time limit, 45 minutes by default. When it goes over either one, the runner stops that session and nothing else.

## What the agent can see

The agent has bash, as it does on Coder. It can read these:

- the model key (`RCA_MODEL_API_KEY`)
- the Langfuse keys (use a Viewer key, which is read-only)
- the Dataiku key (use a user that can only read the approved views)

The qym runner key is not passed to sessions. Give each runner its own model key so you can revoke one without stopping the others.

## Build the image

You build on a machine with internet access, carry the tar file into the air-gapped network, and push it to your registry there.

```bash
runners/rca/build.sh --kit /path/to/your/root-cause-analysis --tag qym-rca-runner:1.0.0 \
  --opencode-version 1.19.6 --save qym-rca-runner-1.0.0.tar
```

- The kit is copied from your private folder at build time. It is **not** in this repository, because qym is public and the kit holds your prompts, taxonomy and examples.
- Pin `--opencode-version`. With `latest`, two builds can carry different OpenCode versions.
- The kit's git commit is written to `/opt/rca-kit/KIT_VERSION`. The runner reports it to qym, and Project settings shows it.

Then, inside the network:

```bash
docker load -i qym-rca-runner-1.0.0.tar
```

```bash
docker tag qym-rca-runner:1.0.0 <your-registry>/qym/rca-runner:1.0.0
```

```bash
docker push <your-registry>/qym/rca-runner:1.0.0
```

## Settings

`rca-runner.env.example` lists every variable with a note. In Kubernetes, put them in a Secret. The ones you must set:

| Variable | What |
|---|---|
| `QYM_URL` | qym's address from inside the namespace, for example `http://qym:8000` (add `/ingestion` in a split deployment) |
| `QYM_PROJECT_ID` | the project's ID, shown in Project settings → Root cause analysis |
| `QYM_API_KEY` | the runner key from the same page; it works only on this project's runner routes |
| `RCA_MODEL_BASE_URL`, `RCA_MODEL_NAME`, `RCA_MODEL_API_KEY` | the model through an OpenAI-compatible gateway |
| `LANGFUSE_HOST`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY` | to fetch each item's traces |

These are optional:

- `DATAIKU_HOST`, `DATAIKU_API_KEY`
- `RCA_MAX_SESSIONS` (default 10, the most this process accepts)
- `RCA_SESSION_MEMORY_MB` (default 1500)
- `RUNNER_CA_BUNDLE`
- `RCA_KEEP_WORKSPACES`

Everything else is set in qym under Project settings → Root cause analysis:

- on or off
- sessions at once (start at 5)
- time limit per session
- item limit
- threshold
- score metric
- project instructions for the agent

## The kit contract

`build.sh` refuses a kit that lacks one of these files:

- `AGENTS.md`
- `prompts/worker.md` and `prompts/review.md`
- `scripts/export_qym_run_report.py`, which must define `fetch_run(...)`, `fetch_run_passes(...)` and a `main()` that takes `--run-id`, `--out` and `--no-traces`. The runner replaces the two fetch functions with the JSON it downloaded with its key and calls `main()`.
- `scripts/scope.py`, `item_brief.py`, `validate_item.py`, `merge_items.py`, `validate_output.py`, `render_rca.py` and `fetch_trace.py`, called with the same arguments `parallel_rca.py` uses.

The runner fills these placeholders in the prompts:

- `worker.md`: `{run_name}`, `{item_id}`, `{version}`, `{brief_path}`, `{item_path}`, `{base_run_name}`
- `review.md`: `{run_name}`, `{version}`, `{n_items}`, `{notes_path}`

The project's instructions from qym are added at the end of each prompt. To send an item back, the review writes a line `REWORK: <item id> <what to fix>` in its notes.

The kit scores by a metric named `accuracy`. When the project scores by another metric, the runner copies it under that name. The kit treats a pass as correct only at 1.0 and as wrong only at 0.0, so the score metric must be pass/fail (0 or 1). A fractional metric puts no item in scope.

## Running OpenCode offline

On a network with no internet, OpenCode hangs at start unless its downloads are off. The runner sets these for every session (`OPENCODE_OFFLINE` in `tasks.py`):

- `OPENCODE_DISABLE_AUTOUPDATE`
- `OPENCODE_DISABLE_MODELS_FETCH`
- `OPENCODE_DISABLE_DEFAULT_PLUGINS`
- `OPENCODE_DISABLE_LSP_DOWNLOAD`
- `OPENCODE_DISABLE_CLAUDE_CODE`
- `OPENCODE_DISABLE_EXTERNAL_SKILLS`

Each session also gets its own `HOME` and XDG folders inside its workspace, because OpenCode keeps a SQLite database there.

## Check a new image before you deploy it

1. Start the container against a test qym with a test project, and press **Start investigation** on a run whose score metric is 0/1.
2. Project settings → Root cause analysis should show the runner online, with its model, kit version and OpenCode version.
3. The investigation should go through Reading the run, then the items, then Reviewing, and end as Done with the report files.

## Tests

```bash
python -m pytest -q tests/rca_runner
```
