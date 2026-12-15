# Project-configured root cause analysis

One worker Deployment serves enabled Qym projects. It runs a reserved single-item lane and a batch lane, plus connection checks. The worker launches a temporary OpenCode Job per investigator and reviewer. Model calls and approved tools go through the worker. The agent has no Kubernetes token, product credentials, Docker socket, or direct service access.

## Project settings → Root cause analysis

1. In **LLM connections**, register the OpenAI-compatible HTTPS gateway, including its API prefix (often `/v1`), and exact model ID. Select the investigator connection under **Agents**. The reviewer can use a different model. Leave reasoning at the model default unless the provider supports `reasoning_effort`. Both roles require tool calling.
2. In **Tools**, choose native Qym spans, Langfuse, Datadog APM and Dataiku. Enter the connection details here. Test IDs are used only to verify the selected integrations.
3. In **MCP servers**, add a named [Streamable HTTP](https://modelcontextprotocol.io/specification/2025-06-18/basic/transports) endpoint with an optional bearer token. Choose the role. Save and **Test connections**, select the discovered tools and save again. No tools are granted by default. Use trusted servers and accounts limited to safe, read-only actions. MCP annotations alone cannot guarantee safety. The worker never launches an uploaded command.
4. In **Knowledge**, edit the shared method, import text or CSV examples and provide one `Category > Subcategory` per line. **Copy project categories** takes an editable snapshot. Unclassified / Indeterminate remains reserved. SQL projects can enable rule-transfer checks for a literal retrieval output and a complete rules array on generation input. The platform enforces the evidence contract and failed-pass coverage independently of the prompts.
5. In **Limits**, set parallelism, item and review group limits, model turns, session time, context and output tokens, evidence retention and legacy binary accuracy handling. Start with two investigators. Blank reasoning uses gateway defaults.
6. Save with the project switch off for initial setup. **Test connections** uses the worker's network to check model function calls, sample traces, the first SQL view and MCP discovery. Select the OpenCode workspace test to launch a real disposable session with synthetic data. It must read a random marker. No production items or external tools are used in this session.
7. Enable the project and save. Open **Items → failed item → Root causes → Analyze item** on a completed, writable run as the owner or a project manager. Inspect Evidence, pending issues and the refreshed run report. For a batch use **Root cause analysis → Analyze failures**. Confirm scope, independent review and the Excel export. Existing human decisions are protected. Missing evidence can leave passes unresolved.

### Evidence mapping

- Qym uses native attempt trace IDs. Langfuse accepts a per-pass output `langfuse_url`, last-attempt trace URL, or a configured bare ID field. Set browser origin to match stored links and enter the evaluated product’s Langfuse project. Use the API base without `/api/public`.
- For [Datadog APM span search](https://docs.datadoghq.com/api/latest/spans/search-spans/), enter the API origin or reachable internal equivalent without `/api/v2`. Configure an API and application key with span read access. Set the trace ID field relative to each pass output, e.g. `telemetry.dd_trace_id`. Use a decimal 64-bit ID or 32-digit hex ID as returned by Datadog. The lookback is relative to the investigation time. Supply a service to narrow the results. Only retained spans are available. An air-gapped deployment requires an internal endpoint or relay.
- Dataiku uses its DSS Impala API. Specify approved schema-qualified views and enforce read-only grants, data limits and resource pools on the service. Anyone who can analyze a run can influence queries. MCP results cannot satisfy a required Dataiku check.
- Evidence handles are P for Langfuse, D for Datadog, N for native traces, Q for approved SQL and M for external MCP. The trace suffix is the pass number. File read, search and case inspection stay local to the workspace. Python is off by default. Enabling it permits code execution in the isolated investigator.

## Controller contract

Use the [chart](chart) with [site values](values-site.example.yaml). The project, model, credentials for external tools and investigation behavior are managed in Qym. No project-specific environment variables are needed on the web deployment. Schema head `0110` adds project settings and an asynchronous test queue to the investigation release. Keep the worker and Qym on the same version. A legacy deployment with `QYM_RCA_PROJECT` is scoped to that project. Remove this variable from both services when switching to the shared worker.

- The worker's existing Secret supplies `QYM_DATABASE_URL` and the same `QYM_LLM_CONFIG_ENCRYPTION_KEY` as Qym. Use the same previous keys during rotation. Re-save connector credentials under the current key before retiring old keys. The worker needs Qym read/write access. Connection keys are encrypted in Qym. They are never sent back to the editor or serialized into investigation inputs.
- Private endpoints require the worker's `allowPrivateEndpoints` setting and trusted network policy. Allow only DNS, the Kubernetes API, Qym PostgreSQL and approved model and tool destinations. The chart's default blocks private addresses. The internal site example enables them. Mount a PEM trust bundle as `ca.crt` via `caConfigMap` when needed. Restrict manager access and worker egress, especially when allowing private addresses.
- Use a pre-created isolated Job namespace and configure the same image pull secret there. Grant Argo permission to manage the supplied Job Role, binding and network policy there. Creating workloads is a [privileged capability](https://kubernetes.io/docs/concepts/security/rbac-good-practices/). Enforce admission controls if sharing a namespace. Require an enforcing CNI, IPv4 pod addresses and TCP 9443 from agents to the worker only. Check broader allow policies and mesh rules. Protect Job specs and logs. No ingress is required.
- Each Job requests 200m CPU and 384 MiB RAM, capped at 1.5 CPU and 1300 MiB. Budget for batch parallelism plus one interactive Job, an optional smoke test and terminating pods. The worker defaults to one replica. Reports and excerpts expire after 14 days by default. Native issues retain Qym's normal review history.
- Disable the switch to stop project analysis. A settings revision change invalidates queued or running work before publication. Cancel or complete work before editing. Keep migration 0110 and saved review history on rollback.

## Offline build

Build the regular platform and the two controller images on an approved Linux amd64 builder with Python, Docker, ripgrep and the verified OpenCode binary. Runtime requires no internet or model download.

```sh
docker build -f docker/Dockerfile.frontend -t qym-frontend:rca-0110 .
docker build --build-arg FRONTEND_IMAGE=qym-frontend:rca-0110 -f docker/Dockerfile -t qym-platform:rca-0110 .
python3 docker/rca/build.py /secure/opencode
helm package docker/rca/chart
```

The generic image includes a built-in workbook renderer. For an existing reviewed SQL kit, pass the approved ZIP before the OpenCode path to the build command to include its pinned validator, judge replay and Excel template. To import private prompts and examples into a specific project, run the following offline and choose **Knowledge → Import SQL profile**. Keep the source, generated files and private image outside source control.

```sh
python3 tools/rca_worker/import_standard.py /secure/standard-profile.zip /secure/reviewed /secure/profile.json
```

The importer keeps the investigation method, verification checklist, taxonomy and example data. It drops terminal commands for orchestration, file validation and publishing, which Qym now performs. Review both roles before saving. Settings replace the old deployment profile for that project. Only the optional build step loads reviewed Python. The UI accepts text data only.
