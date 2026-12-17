# Project-configured root cause analysis

One worker Deployment serves enabled Qym projects. It runs a reserved single-item lane and a batch lane, plus connection checks. OpenCode never runs in the worker pod: each investigator and reviewer session runs in a separate agent pod, either a standing pod of the agent Deployment (default) or a temporary Job (see [Where OpenCode runs](#where-opencode-runs)). Model calls and approved tools go through the worker. The agent has no Kubernetes token, product credentials, Docker socket, or direct service access.

## Project settings → Root cause analysis

1. In **LLM connections**, register the OpenAI-compatible HTTPS gateway, including its API prefix (often `/v1`), and exact model ID. Select the investigator connection under **Agents**. The reviewer can use a different model. Leave reasoning at the model default unless the provider supports `reasoning_effort`. Both roles require tool calling.
2. In **Tools**, choose native Qym spans, Langfuse, Datadog APM and Dataiku. Enter the connection details here. Test IDs are used only to verify the selected integrations. The two built-in Qym tools, **Run details** and **Commit results**, are enabled here too (see [Built-in Qym tools](#built-in-qym-tools)).
3. In **MCP servers**, add a named [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) endpoint with an optional bearer token. Choose the role. Save and **Test connections**, select the discovered tools and save again. No tools are granted by default. Use trusted servers and accounts limited to safe, read-only actions. MCP annotations alone cannot guarantee safety. The worker never launches an uploaded command.
4. In **Knowledge**, edit the shared method, import text or CSV examples and provide one `Category > Subcategory` per line. **Copy project categories** takes an editable snapshot. Unclassified / Indeterminate remains reserved. SQL projects can enable rule-transfer checks for a literal retrieval output and a complete rules array on generation input. The platform enforces the evidence contract and failed-pass coverage independently of the prompts.
5. In **Limits**, set parallelism, item and review group limits, model turns, session time, context and output tokens, evidence retention and legacy binary accuracy handling. Start with two investigators. Blank reasoning uses gateway defaults.
6. Save with the project switch off for initial setup. **Test connections** uses the worker's network to check model function calls, sample traces, the first SQL view and MCP discovery. Select the OpenCode workspace test to launch a real disposable session with synthetic data. It must read a random marker. No production items or external tools are used in this session.
7. Enable the project and save. Open **Items → failed item → Root causes → Analyze item** on a completed, writable run as the owner or a project manager. Inspect Evidence, pending issues and the refreshed run report. For a batch use **Root cause analysis → Analyze failures**. Confirm scope, independent review and the Excel export. Existing human decisions are protected. Missing evidence can leave passes unresolved.

### Evidence mapping

- Qym uses native attempt trace IDs. Langfuse accepts a per-pass output `langfuse_url`, last-attempt trace URL, or a configured bare ID field. Set browser origin to match stored links and enter the evaluated product’s Langfuse project. Use the API base without `/api/public`.
- For [Datadog APM span search](https://docs.datadoghq.com/api/latest/spans/search-spans/), enter the API origin or reachable internal equivalent without `/api/v2`. Configure an API and application key with span read access. Set the trace ID field relative to each pass output, e.g. `telemetry.dd_trace_id`. Use a decimal 64-bit ID or 32-digit hex ID as returned by Datadog. The lookback is relative to the investigation time. Supply a service to narrow the results. Only retained spans are available. An air-gapped deployment requires an internal endpoint or relay.
- Dataiku uses its DSS Impala API. Specify approved schema-qualified views and enforce read-only grants, data limits and resource pools on the service. Anyone who can analyze a run can influence queries. MCP results cannot satisfy a required Dataiku check.
- Evidence handles are P for Langfuse, D for Datadog, N for native traces, Q for approved SQL, M for external MCP and R for Qym run details. The trace suffix is the pass number. File read, search and case inspection stay local to the workspace. Python is off by default. Enabling it permits code execution in the isolated investigator.

### Built-in Qym tools

Two switches gate each tool. A platform admin first allows it for the platform in **Admin → Maintenance → Root cause agent tools** (both are off on a new installation). A project manager then enables it in **Tools** and saves. A tool the admin later withdraws stops being offered to agents in every project, and its project switch can only be turned off. The agent never reaches the Qym database: the worker runs each call for it and returns the result. The tools are not offered in the OpenCode workspace test or to a legacy deployment configured through `QYM_RCA_PROJECT`.

| Tool (name the agent sees) | What it does | Settings |
| --- | --- | --- |
| Run details (`qym_run_details`) | Reads the run on request: `summary` (task, dataset, model, status, samples, item count, score count and mean per metric with its threshold, and the allowed versioning and config keys), `items` (25 items per call from `offset`, with their scores per pass) and `item` (one item's input, expected, output, error, allowed metadata keys and scores, each clipped). Up to 12 distinct calls per session, 16 KB per result. Each result gets an `R` handle the agent may cite. | **Available to** both agents, the investigator or the reviewer. **Runs it can read**: the investigated run (default), or any run of the same project. **Run config and metadata keys it may read**: top-level keys, comma-separated; empty (default) withholds run config, versioning and item metadata entirely. |
| Commit results (`qym_commit_results`) | The investigator writes its findings to the `rca_results` table while it works. Investigator only. | **Records per item** (1 to 100, default 20): the most records one investigation may hold for one item, and the most in one call. |

Run details reads with the access of the person who started the investigation, checked again on every call: a run that person cannot open, or a run whose item contents are restricted for them, is refused. Earlier diagnoses stored on an item are left out. Values under the allowed keys are still masked when the key name looks like a credential. With **Any run of this project** and an enabled MCP server the agent can pass what it reads from other runs to those MCP tools; the settings page warns about this combination.

Commit results accepts `{"records": [...]}`, each record with the fields of an issue in the final answer (`category`, `sub_category`, `summary`, `where`, `why`, `findings`, `reasoning`, `fix`, `affected_passes`, `evidence`, optional `domain`). Before anything is written Qym checks every record:

- every text field is present and at most 4000 characters, the summary at most 40 words, no unknown field;
- `category` and `sub_category` are a pair of the project's taxonomy (or Unclassified > Indeterminate);
- `affected_passes` are failing passes of this case, and each still fails the metric in the database at write time;
- `evidence` names only handles that exist in this session (traces with observations and results of tools the agent actually called), and a classified record cites a trace handle (P, D or N) for each of its passes;
- the investigation is still running under this worker's lease, on the settings version it started with, and the run and item still exist in the project.

One call writes all its records or none; the error names the record to correct. A record repeated within an investigation is counted as a duplicate, not written twice. An investigator that returns without committing is run again, up to **Retries per failed item**, with a note that says so; after the last attempt its result is accepted without a committed record.

Each row carries the project, run, item, metric, investigation ID, category, subcategory, summary, passes, details, evidence, the settings version and a status:

| Status | Meaning |
| --- | --- |
| `committed` | Written by the investigator; the investigation has not finished (or it failed or was cancelled). Not reviewed. |
| `reviewed` | The investigation finished and the independent review accepted an issue with the same category, subcategory and passes. The row then carries the text the review accepted. |
| `superseded` | The investigation finished, and a rework replaced this record with a different finding. |

`GET /api/investigations/results?run_id=<id>[&item_id=<id>][&status=<status>]` returns them newest first, up to 500. Without `status` only `reviewed` rows are returned; pass `committed`, `superseded` or `all` for the others. Everyone who can read the run's items can read its results, also after investigations are switched off for the project. The run item's analysis panel lists every record of the item with its status under **Committed results**. Committed records do not replace the normal flow: the final answer is still validated, reviewed and sent to the review queue as pending issues. Rows are deleted with their run or project and are not removed by the evidence retention setting.

**Test connections** checks each enabled tool: Run details reads the project's newest run with the access of the person who started the test, and Commit results verifies a sample record against the taxonomy without writing it.

### Retries and re-runs

**Retries per failed item** (Limits, 0 to 5, default 1) is the number of further attempts for an item whose session failed, whatever the cause: the model gateway, the agent pod, the turn budget, or a missing commit. Each attempt reuses the traces already collected. An item that still fails is marked **Failed** with its error and no longer stops the batch: the other items are reviewed and saved, the investigation ends as Ready, and its summary counts the failed items. The investigation fails as a whole only when no item could be completed, or when it is cancelled.

Project managers and platform admins can run a finished, failed or cancelled investigation again from the item panel or the batch dialog, with optional **Instructions for the investigator** (up to 2000 characters). A batch with failed items re-runs only those. The API is `POST /api/investigations/{id}/retry` with `{"instructions": "...", "failed_only": true}`. The new investigation belongs to the person who started the re-run and reads with their access; it may be another member's investigation that they re-run.

Saving settings still cancels the project's running investigations. The settings page now names how many are running and asks before saving.

## Where OpenCode runs

OpenCode always runs outside the worker process and, on Kubernetes, outside the worker pod. `agentMode` in the worker chart's values selects how:

| | `agentMode: pod` (default) | `agentMode: job` |
| --- | --- | --- |
| Agent workload | Standing agent pods that you deploy and size yourself with the [agent chart](agent-chart) | One Job and pod per session, created and deleted by the worker |
| Worker setting | `RCA_TRANSPORT=pod`, `RCA_AGENT_HOST` | `RCA_TRANSPORT=kubernetes` |
| Kubernetes API access | None. The worker's service account token is not mounted and no Role is created | Role and RoleBinding: `create` and `delete` on `batch/jobs` in the agent namespace |
| Connection | The worker opens TCP 9443 to an agent pod with a free session | The agent pod calls back to the worker pod on TCP 9443 |
| Agent network policy | Ingress from the worker only; no egress at all, not even DNS | Egress to the worker only; no ingress |
| Session start | Immediate when a session is free | Pod scheduling and image start per session |
| Capacity | Fixed: `replicas` × `sessions` concurrent sessions | Limited by the namespace quota |
| Isolation between sessions | Own user and own directory per session in a shared pod (below) | A fresh pod per session |

Without Kubernetes (`RCA_TRANSPORT` unset, local development) the worker starts a `docker run --network none` container per session.

### Standing agent pods (`agentMode: pod`)

The agent pods are a separate Helm release of [`docker/rca/agent-chart`](agent-chart), in a namespace of your choice. The worker chart deploys no agent and only needs their address. Install the agents first.

Required configuration:

1. **Shared token.** Generate 32 or more random characters (`openssl rand -hex 32`). Add it as `RCA_AGENT_TOKEN` to the worker's `existingSecret`, and create a Secret named by the agent chart's `tokenSecret` (default `qym-rca-agent`) with the same key and value in the agent namespace. The agent pod reads no other secret.
2. **Agent release.** `helm install <name> docker/rca/agent-chart -n <agent namespace>` with at least `image`, `workerNamespace` and `workerLabels`. `workerLabels` are the labels of the worker pod; the worker chart sets `qym-rca-worker: <worker release>-rca`. Only pods with those labels in that namespace may connect.
3. **Worker address.** Set the worker chart's `agentHost` to `<agent release>-rca-agent.<agent namespace>.svc`, the agent chart's headless Service, which resolves to every ready agent pod. `agentHost` also accepts a comma-separated list of `host` or `host:port`, for agents in several namespaces or outside the chart.
4. **Capacity.** Concurrent sessions are `replicas` × `sessions`. Size the product as the largest **Parallel investigators** of any project, plus one for the interactive single-item lane and one for a connection test. The default of 4 pods with 2 sessions each gives 8. When every session is taken a new one waits, for as long as one session may take (**Seconds per session**, at least 90 seconds), then that item's attempt fails with "Every agent pod stayed busy" and is retried like any other failure.
5. **Privileges.** With `sessions` above 1 the agent container runs as root with all capabilities dropped except `SETUID`, `SETGID`, `CHOWN` and `KILL`, which it needs to give each session its own user and to clear it. Privilege escalation is off and the root filesystem is read-only. A namespace that enforces the restricted Pod Security Standard refuses this: set `sessions: 1` there, which runs the container as user 10001 with no capability, and scale with `replicas` instead.
6. **Network.** The agent chart's policy allows only the worker pods to reach agent pods on `port` and gives agent pods no egress. It needs a network plugin that enforces NetworkPolicy. **Test connections** and the worker preflight ask an agent pod to open an outbound connection and report "Agent network" as failed when it succeeds; set `RCA_AGENT_EGRESS_CHECK=0` on the worker (`extraEnv`) to drop that report on a cluster where you accept it. If the worker's own egress is restricted by a site policy, allow it to the agent pods on TCP `port` and to cluster DNS. A service mesh sidecar must not be injected into agent pods, and `shareProcessNamespace` must stay off: the sandbox refuses to start unless it is the container's first process, and the pod has no egress for a mesh control plane.
7. **Resources.** The defaults (request 400m CPU and 768 MiB, limit 3 CPU and 2600 MiB) are sized for two sessions; scale them with `sessions`. Session files live in `/tmp`, an in-memory volume of `scratchSize` (1 GiB) that counts toward the memory limit. These pods are reserved whether or not an investigation runs.

Agent chart values:

| Value | Default | Meaning |
| --- | --- | --- |
| `image` | | The agent image |
| `replicas` | `4` | Agent pods |
| `sessions` | `2` | Sessions one pod runs at the same time, 1 to 16 |
| `tokenSecret` | `qym-rca-agent` | Secret with `RCA_AGENT_TOKEN` in the agent namespace |
| `port` | `9443` | Port the agent pods listen on |
| `workerNamespace`, `workerLabels` | required | The only pods allowed to connect |
| `sessionUser` | `20000` | First of the per-session user IDs (`sessions` above 1) |
| `scratchSize` | `1Gi` | In-memory volume for all session directories of a pod |
| `resources` | see above | Requests and limits of one agent pod |
| `debug` | `false` | Write OpenCode's own output to the pod log |

Worker chart values for this mode: `agentMode: pod`, `agentHost` (required) and `agentPort` (default 9443, used for hosts without a port).

| Variable | Set on | Meaning |
| --- | --- | --- |
| `RCA_TRANSPORT` | worker | `pod`, `kubernetes` (Jobs) or unset (local Docker) |
| `RCA_AGENT_HOST` | worker | Comma-separated `host` or `host:port`; each name may resolve to many pods |
| `RCA_AGENT_PORT` | worker, agent | Session port, default 9443 |
| `RCA_AGENT_TOKEN` | worker, agent | The shared token, 32 or more characters, from a Secret |
| `RCA_AGENT_EGRESS_CHECK` | worker | `0` drops the "Agent network" report |
| `RCA_AGENT_SESSIONS` | agent | Sessions per pod, 1 to 16 |
| `RCA_AGENT_UID` | agent | First per-session user ID, default 20000 |
| `RCA_AGENT_DEBUG` | agent | `1` writes OpenCode's output to the pod log |
| `RCA_AGENT_PROMPT` | agent | `stdin` pipes the prompt to OpenCode instead of passing it as an argument (see below) |
| `RCA_RETRIES` | worker | Retries per failed item for a legacy `QYM_RCA_PROJECT` deployment, default 1 |

How a session works: the worker resolves every agent address, picks one at random and connects. A pod with no free session closes the connection at once and the worker tries the next. The worker is the TLS server on the connection it opened, with a certificate it generates at start; both sides then prove they hold the token with an HMAC over fresh nonces and the certificate the pod saw, so a pod without the token, a worker without it, or a relay between them is refused. The case files, model calls and tool calls then flow over this one connection, as in the other modes. Closing it ends the session.

Isolation between the sessions of one pod (`sessions` above 1):

- **Own user.** Session slot *n* runs as user and group `sessionUser + n`, with no capability. The supervisor, which holds the token, is a different user that a session cannot read or signal.
- **Own directory.** The session's home and case files are in `/tmp/s<n>`, owned by that user with mode 0700. `/tmp` itself lists nothing to a session, `/dev/shm` is closed, and the rest of the filesystem is the read-only image. A session can read the image (OpenCode, Python, ripgrep, `sandbox.py`) but can write nowhere outside its directory and cannot open another session's directory.
- **Own bridge.** Model and tool calls go through a loopback port chosen per session and require a random key that exists only in that session's directory, so one session cannot use another's bridge.
- **Cleared after the session.** The supervisor kills every process of the session's user, removes the directory with everything in it, and creates an empty one before the slot is offered again. A slot whose cleanup does not complete is never reused; when no slot is left the container exits and Kubernetes restarts it.

Two things are shared and cannot be hidden without extra privileges: the process list, and each process's command line. OpenCode receives the prompt (the task text and the case brief, never trace files, tool results or credentials) as a command-line argument, so a concurrent session in the same pod could read another session's prompt from `/proc`. `RCA_AGENT_PROMPT=stdin` pipes it instead; this depends on the OpenCode build reading its message from standard input and has not been verified here, so test one investigation after setting it (a build that ignores it fails every session at once with "Agent did not produce a draft"). Where prompts of different projects must not be visible to each other at all, use `sessions: 1` or `agentMode: job`.

With `sessions: 1` the pod serves one session at a time as an unprivileged user and, after it, kills every other process in the pod and empties `/tmp` and `/dev/shm`.

OpenCode's own output is no longer written to the pod log, where it would accumulate case excerpts of every project. A failed session reports its last lines to the worker, which shows them on that investigation only. Set `debug: true` on the agent chart to write the output to the pod log while diagnosing.

Operations: **Test connections** reports "Agent pods" with the number of resolved pods and their sessions per pod after one authenticated handshake, and "Agent network" when a pod can open outbound connections. Restarting or rolling the agent Deployment ends the sessions in progress; those items are retried. Rotate the token by updating both Secrets and restarting both Deployments. A worker restart needs no agent restart.

### What the agent pod contains

The same in every mode, and pinned by `tests/platform/test_rca_settings.py`:

- **Image.** `python:3.11-slim`, the OpenCode binary, ripgrep and one file, `sandbox.py`, which uses the Python standard library only. No Qym package, no worker code, no pip packages.
- **Environment.** No `QYM_*` platform variable, no database URL, no encryption key, no model or connector credential. A standing pod holds only `RCA_AGENT_TOKEN` and its own `RCA_AGENT_*` settings; a Job pod holds the worker address, a single-use ticket and the certificate fingerprint of its one session. OpenCode starts with a fixed environment of `HOME`, `PATH` and the OpenCode switches, under a user that cannot read the supervisor, so a session cannot read even those. The pod has no service account token and no service links.
- **A session.** The worker sends the case files (case, passes, traces, the project's method, instructions, examples and taxonomy), the prompt, the token limits and, for each granted tool, its name, description and argument schema. That is what a model needs to call a tool and nothing else: no endpoint, URL, credential, server address or query connection, and none of the code that runs the tool. The worker runs every tool call and every model call and returns only the result.
- **What it does see.** Tool names, descriptions and argument schemas, and every tool result and model reply, pass through the pod, because OpenCode holds the conversation. Grant tools with that in mind.

### Jobs (`agentMode: job`)

Use a pre-created isolated Job namespace and configure the same image pull secret there. Grant Argo permission to manage the supplied Job Role, binding and network policy there. Creating workloads is a [privileged capability](https://kubernetes.io/docs/concepts/security/rbac-good-practices/). Enforce admission controls if sharing a namespace. Require an enforcing CNI, IPv4 pod addresses and TCP 9443 from agents to the worker only. Check broader allow policies and mesh rules. Protect Job specs and logs. No ingress is required. Each Job requests 200m CPU and 384 MiB RAM, capped at 1.5 CPU and 1300 MiB. Budget for batch parallelism plus one interactive Job, an optional smoke test and terminating pods.

## Controller contract

Use the [chart](chart) with [site values](values-site.example.yaml). The project, model, credentials for external tools and investigation behavior are managed in Qym. No project-specific environment variables are needed on the web deployment. Schema head `0111` adds the `rca_results` table to the investigation release (`0110`: project settings and an asynchronous test queue). Keep the worker and Qym on the same version. A legacy deployment with `QYM_RCA_PROJECT` is scoped to that project. Remove this variable from both services when switching to the shared worker.

- The worker's existing Secret supplies `QYM_DATABASE_URL` and the same `QYM_LLM_CONFIG_ENCRYPTION_KEY` as Qym. Use the same previous keys during rotation. Re-save connector credentials under the current key before retiring old keys. The worker needs Qym read/write access. Connection keys are encrypted in Qym. They are never sent back to the editor or serialized into investigation inputs.
- Private endpoints require the worker's `allowPrivateEndpoints` setting and trusted network policy. Allow only DNS, Qym PostgreSQL, approved model and tool destinations, and the agent pods (pod mode) or the Kubernetes API (job mode). The chart's default blocks private addresses. The internal site example enables them. Mount a PEM trust bundle as `ca.crt` via `caConfigMap` when needed. Restrict manager access and worker egress, especially when allowing private addresses.
- The agent side is described in [Where OpenCode runs](#where-opencode-runs). In pod mode the agent pods are their own release of the [agent chart](agent-chart), the worker's Secret also carries `RCA_AGENT_TOKEN`, and `agentHost` is required.
- The worker defaults to one replica. Reports and excerpts expire after 14 days by default. Native issues retain Qym's normal review history.
- Disable the switch to stop project analysis. A settings revision change invalidates queued or running work before publication. Cancel or complete work before editing. Keep migrations 0110 and 0111 and saved review history on rollback. An older worker or API rejects settings that enable a built-in Qym tool or change **Retries per failed item** from 1: turn both tools off, set retries to 1 and save before rolling back.

## Offline build

Build the regular platform and the two controller images on an approved Linux amd64 builder with Python, Docker, ripgrep and the verified OpenCode binary. Runtime requires no internet or model download.

```sh
docker build -f docker/Dockerfile.frontend -t qym-frontend:rca-0111 .
docker build --build-arg FRONTEND_IMAGE=qym-frontend:rca-0111 -f docker/Dockerfile -t qym-platform:rca-0111 .
python3 docker/rca/build.py /secure/opencode
helm package docker/rca/chart
```

The generic image includes a built-in workbook renderer. For an existing reviewed SQL kit, pass the approved ZIP before the OpenCode path to the build command to include its pinned validator, judge replay and Excel template. To import private prompts and examples into a specific project, run the following offline and choose **Knowledge → Import SQL profile**. Keep the source, generated files and private image outside source control.

```sh
python3 tools/rca_worker/import_standard.py /secure/standard-profile.zip /secure/reviewed /secure/profile.json
```

The importer keeps the investigation method, verification checklist, taxonomy and example data. It drops terminal commands for orchestration, file validation and publishing, which Qym now performs. Review both roles before saving. Settings replace the old deployment profile for that project. Only the optional build step loads reviewed Python. The UI accepts text data only.
