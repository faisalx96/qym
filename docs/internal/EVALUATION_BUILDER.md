# Evaluation Builder rollout

**Release gate** — keep execution off until the staging checks below pass. A QYM image update alone supports authoring. Running Python also needs a separate runtime image, the split workers service, a sandboxed Kubernetes RuntimeClass, enforced network policies and an internal HTTPS route. This repository contains reference manifests. The team's Helm release values live elsewhere.

## What runs where

| Component | Responsibility | Credentials |
| --- | --- | --- |
| Main | Project permissions, syntax analysis, immutable revisions, queue admission, ordered item exchange, Run and score storage | Existing platform credentials |
| Existing workers | Claim queued attempts across replicas, create and monitor Kubernetes Jobs, cancel or time out attempts | Dedicated workers identity with limited rights in the execution namespace |
| Disposable Job | Run Python against one preview or one dataset, serially | One short-lived attempt token. No database, Kubernetes, registry or Nexus credentials supplied to the process |
| Internal gateway | Route the attempt exchange to main and approved product calls to fixed upstreams | TLS and any approved product credentials live here |
| GitLab packaging | Build the frontend, platform and evaluation runtime from internal sources | Nexus index passed as a build secret to the runner build |

Only the job transport in `services/execution_jobs.py` is shared infrastructure. An RCA integration can use the same transport with a separate profile, namespace, image, quotas and routes. RCA still needs its own session protocol and interactive streaming. This change does not deploy RCA or grant it access to evaluation datasets.

## One-time infrastructure request

1. Create or select a dedicated service account for the **workers** deployment. Substitute its actual name and namespace in [evaluations.yaml](../../deploy/execution/evaluations.yaml). Apply this through the infrastructure release. Keep main and ingestion off that identity. Ensure the workers can use their projected Kubernetes token and reach the API server.
2. Use a dedicated empty namespace with the restricted Pod Security profile. Supply a sandboxed RuntimeClass approved for untrusted code, for example a locally supported gVisor or Kata profile. Verify node PID limits, storage limits, sandbox overhead and network enforcement. Use admission policy to constrain jobs to the approved image digest, runtime, sandbox service account, volume types and resource ceilings. Restrict secret creation to opaque attempt leases. Never place unrelated secrets or privileged identities in this namespace. Prefer node-managed registry pulls.
3. Deploy the [gateway routes](../../deploy/execution/gateway.conf) on an existing internal TLS gateway or dedicated listener. Substitute DNS names and port, install the internal CA and certificate, and map the gateway pod selector in NetworkPolicy. Limit inbound access to the execution pods. Only forward the lease bearer header on the exchange route. Block that route from public ingress. Do not pass trusted user headers, browser cookies or arbitrary target URLs. Keep any product authorization at the gateway. Configure separate trust boundaries if projects may call different products. Every enabled author can issue requests to any route this profile allows.
4. Restrict DNS to the local resolver and internal zones. Verify the network plugin enforces the policy, including denial of direct platform, database, metadata, registry and Internet connections. Check the cluster's actual DNS and gateway labels. Keep pod logs out of shared log readers. Treat task output, metadata, logs and SSE samples as project data.
5. Use an authenticated QYM deployment. The release assumes a trusted evaluation team sharing the approved products. Task and score code share a Python process inside one attempt. Expected values are excluded from task arguments, but code running inside the sandbox can inspect its own process, read its own lease or fabricate its own scores. Never use this execution mode for hidden answers or independent certification.

## GitLab and Nexus

Set `QYM_BUILD_EVALUATIONS=1` in the GitLab packaging job, `QYM_EXECUTION_BASE` to a clean, approved internal CPython 3.12 slim image by digest, and `CUSTOM_PIP_INDEX_URL` to a masked HTTPS Nexus simple index. The base must trust the internal CA at `/etc/ssl/certs/ca-certificates.crt`. The packaging runner must support Podman build secrets and have access to the internal mirrors for the regular platform and frontend builds too.

The evaluation image builds from [docker/evaluation](../../docker/evaluation). Its build downloads the pinned wheel list from Nexus, records SHA-256 checksums, installs locally without network resolution and runs pip check. The recorded checksum list is provenance, not independent signature verification. Use the organization's immutable, scanned repository and image signing gate. Inspect the clean final image for inherited credentials. No runtime pip traffic is allowed.

The GitLab job prints the digest reference to use for `QYM_EVALUATION_IMAGE`. Enabling this build also forces a fresh frontend. Add a library by reviewing and pinning its entire wheel dependency set in `requirements.txt`, rebuilding and testing the new digest. Already published versions require the original digest. Drain active attempts before changing it, then fork, preview and republish affected evaluations.

## Release sequence

1. Back up the database. Apply migration `0109` on the normal migration path. Wait for main to report healthy before starting the new workers. The migration creates two empty tables.
2. Deploy the same QYM release to main and workers. Keep ingestion on the normal release. Use the following environment values with your own digest and gateway. No new long-running QYM worker deployment is required.

```yaml
# main and workers
QYM_EVALUATIONS_ENABLED: "1"
QYM_EVALUATION_IMAGE: "harbor.internal/qym/evaluation@sha256:<approved digest>"
# workers only, alongside QYM_SERVICE=workers
QYM_EVALUATION_NAMESPACE: "qym-evaluations"
QYM_EVALUATION_RUNTIME_CLASS: "<approved sandbox class>"
QYM_EVALUATION_CALLBACK: "https://qym-execution-gateway.qym.svc:8443"
```

3. Confirm the worker status reports a live evaluations loop and the expected digest. Without a current matching heartbeat, execution is disabled. A heartbeat proves the dispatcher is alive. The following test proves the end-to-end route.
4. In **Experiments → Evaluations**, use a published project-wide dataset with two enabled items. Run the default task, then use the streaming template with the approved gateway URL in place of the example. Check Unicode, a multi-line SSE message, an incomplete stream, a custom item and the first 20 preview events. Change only the metric, rescore and confirm the product received no extra call.
5. Test a manager publish, member variable change, fork, viewer refusal and a private dataset refusal. Run the two-item version. Open its run and compare outputs, scores and version metadata. These are local-origin QYM runs with builder attempt history. They do not appear as official Evaluation Service jobs.
6. With two workers, test concurrent previews and batches, terminate a worker, cancel a running attempt, and verify that a closed lease stops working. Check that the Job and its owned secret disappear after TTL. Test an unavailable upstream, unavailable runtime, blocked egress and an exceeded resource limit. Run the PostgreSQL migration and concurrency tests against staging before increasing capacity.

## Operating envelope

| Pilot limit | Starting value |
| --- | --- |
| Live attempts across workers | 4 total, at most 3 full runs |
| Admission | 8 unfinished per project, 60 submissions per user per project per hour |
| Per Job | Request 250m CPU and 256 MiB. Limit 1 CPU and 768 MiB. Temporary directory 128 MiB |
| All four Jobs | Request 1 CPU and 1 GiB. Limit 4 CPU and 3 GiB, plus sandbox, gateway and control-plane costs |
| Deadlines | 30 minutes queued, 90 seconds for preview, 8,100 seconds for a full run. Job cleanup TTL 300 seconds |
| Result budgets | 4,096 log characters, 20 SSE events, 500 characters per event payload, roughly 200 KB per item |

These are starting settings, not measurements. A full run processes rows sequentially. At 1,147 rows, a 2 h 15 min deadline allows about 7 seconds per item including exchange overhead. Benchmark a representative sample before using a large agent dataset. Measure queue and image-pull time, p95 item latency, CPU throttling, memory, callback rate and product saturation. Tune the deadline and quota together. Kubernetes overhead can require extra quota for the fourth pod. A failed attempt is never automatically replayed by the dispatcher. Check partially completed runs before resubmission.

**Storage** — database revisions, preview inputs, output and logs outlive Jobs. Agree retention and purge procedures with the data owner before general availability. Keep credentials out of code and variables. The editor supports one Python task, three built-in metrics, one custom metric, scalar variables and repeated launches. It uses the fields of the first enabled item for the contract and the chosen row for the custom form. Use homogeneous published datasets. Non-identifier keys and scalar inputs are exposed through `item`.

**Rollback** — stop accepting new work by disabling the flag on main, stop remaining jobs through the builder or the execution namespace, verify no active attempt remains, then disable the workers flag. Revoked callbacks fail closed. Remove the role binding if retiring execution. Keep the additive migration for rollback to the previous application image. Downgrading the migration deletes revisions and attempt history.
