# Qym root cause analysis for Harbor and Argo CD

This is an opt-in release for **one Qym project per installation**. It replaces the run analyzer entry points for that project with item and batch analysis. Other projects retain their existing analyzer. The existing review workflow, manual editor and run report remain authoritative. Starting analysis uses Qym's existing run owner or project manager permission. Viewers cannot run it. Only the requester can open a private investigation or cancel it.

## What to deploy

| Image | Where it runs | Responsibility |
| --- | --- | --- |
| qym-platform | Your existing Qym web deployment and migration job | Drawer, run report, permissions and durable PostgreSQL queue |
| qym-rca-worker | One new Deployment managed by the supplied Helm chart | Prepare evidence, call internal services, start OpenCode, validate results and save pending issues |
| qym-rca-agent | A short-lived Kubernetes Job for each investigator or independent reviewer | OpenCode, Python and file search. Only the assigned workspace and a one-use connection to the worker |

Keep the existing evaluation service. The chart adds the RCA worker to its namespace and creates the service account, Role, RoleBinding and two network policies. No ingress or Docker daemon is needed. GLM stays behind your existing internal gateway. The images are Linux amd64. The agent image includes OpenCode 1.18.31. No model weights or internet downloads are required at runtime.

## Transfer and register the images

Keep the transfer archive and worker image private. The worker contains the supplied profile, including prompts, examples and the reviewed validation and workbook code. Use your approved internal transfer and image scanning process. From the extracted transfer directory on a machine that can reach Harbor, replace the registry path below and use an authenticated Docker session.

```sh
set -eu
sha256sum -c SHA256SUMS
docker load -i qym-rca-0109-linux-amd64.tar
registry=harbor.example.invalid/evaluation
for image in qym-platform qym-rca-worker qym-rca-agent
do
  docker tag "$image:rca-0109" "$registry/$image:rca-0109"
  docker push "$registry/$image:rca-0109"
done
```

Use immutable release tags or the digests returned by your Harbor registry. Match the pull secret name in the worker and Job namespaces. There is no reason to upload the local Qwen model, fixtures or a production database.

## Configure the GitLab Helm release

1. Update the existing Qym web image. Keep its current authentication, service prefixes, secrets and PostgreSQL configuration. Make a backup and use its normal single migration job with `alembic -c packages/platform/qym_platform/migrations/alembic.ini upgrade head`. Keep `QYM_SKIP_MIGRATIONS=1` on migrated replicas. Wait for revision **0109**. From 0108 this adds one table and two indexes without a backfill. If starting earlier, review the intervening Qym release notes too.
2. Create the worker secret using the same secret management system as Live evaluation. The chart reads an existing Secret named `qym-rca` by default. Never store cleartext keys in GitLab values.
3. Put `docker/rca/chart` in your GitLab release repository or unpack `qym-rca-0.1.0.tgz` there. Configure a Helm source in Argo CD pointing at the directory containing Chart.yaml. Target the Qym namespace and set a release name, for example `pilot`. Copy `values-site.example.yaml` into that chart as `values-site.yaml`, edit the internal addresses and use it as the Helm values file. The worker Deployment will be `pilot-rca`.
4. Sync the worker after the database migration. Run the checks below. Then merge the entries from `platform-env.yaml` into the existing Qym web container environment in GitLab and sync that deployment. The same Qym **project ID** must be present on both sides. Use the database ID, which may differ from the URL slug. Leave the project variable absent to keep the feature off.

| Secret key | Required value |
| --- | --- |
| QYM_DATABASE_URL | SQLAlchemy PostgreSQL URL to the same Qym database. The worker must read runs, scores, spans and permissions and write the queue, pending issues, corrections and audit log. |
| RCA_MODEL_KEY | Internal GLM bearer token when required by the gateway |
| LANGFUSE_PUBLIC_KEY and LANGFUSE_SECRET_KEY | Read access to traces and observations in the evaluated product's Langfuse project |
| DATAIKU_API_KEY | A dedicated, restricted account for the approved Impala views when probes are enabled |

| Helm value | How to choose it |
| --- | --- |
| workerImage, agentImage, imagePullSecret | Internal Harbor references and the existing registry pull secret |
| projectId, parallel | Match QYM_RCA_PROJECT and QYM_RCA_PARALLEL on the web deployment. Start with 2. The web-only QYM_RCA_MAX_ITEMS caps a batch, e.g. 60. |
| baseURL, model | OpenAI-compatible URL including /v1 and the exact served ID for GLM 5.3 Flash. The worker appends /chat/completions. Test tool calls, contextTokens and outputTokens. No reasoning override by default. Only add RCA_REASONING via extraEnv if the gateway supports reasoning_effort. |
| langfuse.host, langfuse.linkHost, langfuse.projectId | API origin, browser link origin and exact Langfuse project ID. Use the same origin twice if appropriate. HTTPS is the default. The API must support public traces by ID and paginated observations by traceId. |
| dataiku.host, dataiku.database, dataiku.allowedViews | DSS origin, Impala database and comma-separated approved names as used in SQL, including schema prefixes. The site example requires a successful probe for every classified finding. To run without SQL, clear host and views and set requireProbe to false. |
| caConfigMap | Optional ConfigMap with a ca.crt PEM bundle trusted for all private HTTP services. Verify the PostgreSQL certificate separately using your database settings. |

The worker resolves per-pass `langfuse_url` from a structured or serialized output or the final attempt's trace URL. It recognizes project-specific /traces/ID and /traces?peek=ID links. A single-pass item can also use external_trace_url in metadata or its item trace URL. Qym native spans use the attempt's trace ID. Inspect a real failed pass before rollout. An arbitrary bare external ID, different metadata key or custom link format needs a mapping change. A Qym client-side span alone cannot establish product behavior when requireProductTrace is on.

Qym uses the stored metric threshold and direction. Only set QYM_RCA_LEGACY_BINARY=1 on the web deployment if older accuracy metrics use 1 for pass and 0 for failure with no metric spec. Errors and unjudged passes do not count as failures.

## Check cluster access and capacity

- The worker uses its service account to create and delete batch/v1 Jobs. Those rights are powerful across the target namespace. Prefer a dedicated pre-created Job namespace in `jobNamespace` when allowed, or constrain Job admission in the shared namespace to the trusted image, service account, volumes and pod security settings. Do not allow arbitrary pods to mount privileged secrets. Restrict who can read Job specs or logs. Follow [Kubernetes RBAC good practices](https://kubernetes.io/docs/concepts/security/rbac-good-practices/).
- The Job runs as UID 10001 with a read-only root, no service-account token, no inbound access and a temporary memory-backed workspace. Allow TCP 9443 from that Job to the worker pod IP. Use a CNI enforcing [NetworkPolicy](https://kubernetes.io/docs/concepts/services-networking/network-policies/) and check for broader allow policies, sidecars or service mesh rules. Test a blocked connection outside that path. Restrict worker egress to DNS, the Kubernetes API, PostgreSQL, the model, Langfuse and approved DSS. This release expects IPv4 pod addresses.
- Leave `enableCode: false` for the initial rollout. OpenCode can still inspect the case, search files and run approved probes. Switching it on permits writing and running Python in the agent container. Treat that as arbitrary code execution and require appropriate workload isolation. The credentialed worker mediates every model and database request. Enforce SELECT-only permissions, row and column access, query limits and resource pools at the data service. A SQL parser is an extra check. Anyone allowed to start analysis in the project can influence queries against these views. Limit data access accordingly.
- One worker requests 300m CPU and 768 MiB. Limits are 2 CPUs, 3 GiB and 4 GiB ephemeral storage. Each Job requests 200m CPU and 384 MiB and has limits of 1.5 CPUs, 1300 MiB and 512 MiB ephemeral storage. Its 500 MiB in-memory workspace counts toward memory. With parallel=2, allow for a batch of two and one interactive job concurrently, about 0.9 CPU and 1.9 GiB requested, up to 6.5 CPUs and about 6.8 GiB combined limits, plus rollout and terminating pods. The GLM server uses its own resources.
- There is one interactive lane and one batch lane per worker. Keep replicas at one for these bounds. The model and DSS quotas also matter. Each case can prefetch four distinct traces concurrently. Each OpenCode session has a 90-second startup allowance and a 300-second execution budget by default. [Job cleanup](https://kubernetes.io/docs/concepts/workloads/controllers/job/) has a 60-second TTL fallback. A worker that loses its lease can restart the investigation once after 120 seconds.
- The job queue and report contain private data. Source payloads are cleared at completion. Brief excerpts, model tool events, SQL results and the workbook persist for 14 days by default, including failed attempts where available. The worker prunes terminal jobs hourly. Native issues, reviews and audit records follow the existing Qym retention policy. Restrict database backups and access to the internal GLM service. Do not set RCA_DEBUG in production.

## Check before enabling a project

Use the actual namespace, release name and a retained product trace ID. Run these against the release in your network.

```sh
helm lint ./qym-rca -f ./qym-rca/values-site.yaml
helm template pilot ./qym-rca -n qym -f ./qym-rca/values-site.yaml > rendered.yaml
kubectl -n qym rollout status deployment/pilot-rca
kubectl -n qym exec deployment/pilot-rca -- python -m tools.rca_worker.preflight check KNOWN_TRACE_ID
```

Look for successful project/migration, profile, Job admission dry run, model tool call, Langfuse observations and first approved view checks. A dry run cannot test image pulls, actual scheduling, callback connectivity or queries against every view. Watch the first real Job using `kubectl -n qym get jobs,pods -w` in the Job namespace. On a callback timeout inspect admission, scheduling, Harbor pull events and the TCP policy. On missing traces compare one stored pass link to linkHost and the project ID. On a missing probe check DSS permissions and whether the query used a configured view. A missing button usually indicates a mismatched project ID, permissions, a passing item or no threshold.

## Acceptance and rollback

1. In Qym open a completed pilot run, Items, a failed item, **Root causes**. Choose a metric if needed. Use **Add a question** to focus the analysis. **Analyze item** considers all failed passes for that metric, independent of the displayed pass. Review the saved issues by choosing a pass. Inspect **Evidence** for actual SQL results, trace references, reviewer response, the brief and the activity log. Edit or approve with the existing controls.
2. Under the run's **Root cause analysis** choose **Analyze failures**. Set minimum failed passes to 4 on a ten-pass run and use two workers. Close the dialog during processing. The run updates when analysis finishes. Reopen to download Excel. Missing evidence stays unresolved. Reruns keep prior issues and human decisions. The new analysis is available under Evidence and in the exported workbook.
3. Before wider use compare the same labeled failures and passing controls with the terminal workflow. Include missing traces, partial failures, all-pass failures, judge errors and a known change between retrieval and generation. Record agreement on mechanism and affected passes, unsupported claims, abstentions, p50 and p95 wall time including queue and transport, and SQL query count. Increase concurrency only after checking those results and service quotas. Local fixture timing does not measure GLM, Langfuse or Dataiku performance.
4. To roll back, stop new requests by removing QYM_RCA_PROJECT on the web deployment. Stop the worker and revert images in GitLab. Keep the additive table and native review history. Inspect outstanding jobs before re-enabling the project. A schema downgrade deletes the queue and reports.

## Profile and rebuild

The worker imports the private **standard** kit with a pinned digest for each reviewed source script. It extracts selected definitions, taxonomy v2, per-item checks, judge replay, theme checks and the Excel renderer. It stages AGENTS.md, worker.md, method_standard.md, review.md, a verification case and prior examples. The runtime supplies selected instructions plus the original files as references. A brief contains every pass, expected data, metrics, attempts, SQL variants and trace handles. The model can open full observations and use bounded SELECT probes. The worker verifies cited handles, failed-pass coverage, observed step names and configured probe requirements. A fresh reviewer checks small groups after the investigators finish, with one correction round. Final rendering checks workbook coverage. Repeated identical summaries in the same classification form themes.

This implementation uses the profile's vocabulary and examples. It does not ingest new guidance documents from the legacy one-shot prompt editor, run cross-version regression mode or give the agent an unrestricted terminal. Different products can change the tools, links and profile through the worker. For a different taxonomy or non-SQL methodology supply and evaluate a matching profile implementation. Qym's manual issue editor remains available.

For a source rebuild from the repository root, use an approved Linux amd64 build machine with Docker, Python 3.11, ripgrep and the verified Linux OpenCode binary. The regular Qym build needs its dependency mirrors or connected build environment. Keep the archive and build directories outside the repository. The generated worker is private.

```sh
docker build -f docker/Dockerfile.frontend -t qym-frontend:rca-0109 .
docker build --build-arg FRONTEND_IMAGE=qym-frontend:rca-0109 -f docker/Dockerfile -t qym-platform:rca-0109 .
python3 docker/rca/build.py /secure/standard-profile.zip /secure/opencode
docker save -o qym-rca-0109-linux-amd64.tar qym-platform:rca-0109 qym-rca-worker:rca-0109 qym-rca-agent:rca-0109
helm package docker/rca/chart
```
