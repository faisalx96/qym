"""Trusted worker-side Kubernetes transport. Profiles are operator supplied."""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import httpx

IDENTITY = Path("/var/run/secrets/kubernetes.io/serviceaccount")


@dataclass(frozen=True)
class Profile:
    namespace: str
    image: str
    runtime_class: str
    callback: str
    timeout: int


def manifest(name: str, profile: Profile):
    labels = {"app.kubernetes.io/name": "qym-execution"}
    container = {
        "name": "runner",
        "image": profile.image,
        "env": [{"name": "CALLBACK", "value": profile.callback}],
        "resources": {
            "requests": {"cpu": "250m", "memory": "256Mi", "ephemeral-storage": "64Mi"},
            "limits": {"cpu": "1", "memory": "768Mi", "ephemeral-storage": "256Mi"},
        },
        "securityContext": {
            "allowPrivilegeEscalation": False,
            "readOnlyRootFilesystem": True,
            "capabilities": {"drop": ["ALL"]},
        },
        "volumeMounts": [
            {"name": "lease", "mountPath": "/lease", "readOnly": True},
            {"name": "scratch", "mountPath": "/tmp"},
        ],
    }
    pod = {
        "restartPolicy": "Never",
        "runtimeClassName": profile.runtime_class,
        "automountServiceAccountToken": False,
        "enableServiceLinks": False,
        "serviceAccountName": "sandbox",
        "terminationGracePeriodSeconds": 5,
        "securityContext": {
            "runAsNonRoot": True,
            "runAsUser": 10001,
            "runAsGroup": 10001,
            "fsGroup": 10001,
            "seccompProfile": {"type": "RuntimeDefault"},
        },
        "containers": [container],
        "volumes": [
            {"name": "lease", "secret": {"secretName": name, "defaultMode": 288}},
            {"name": "scratch", "emptyDir": {"sizeLimit": "128Mi"}},
        ],
    }
    return {
        "apiVersion": "batch/v1",
        "kind": "Job",
        "metadata": {"name": name, "labels": labels},
        "spec": {
            "backoffLimit": 0,
            "activeDeadlineSeconds": profile.timeout,
            "ttlSecondsAfterFinished": 300,
            "template": {"metadata": {"labels": labels}, "spec": pod},
        },
    }


class KubernetesJobs:
    def __init__(self, namespace):
        self.jobs = f"/apis/batch/v1/namespaces/{namespace}/jobs"
        self.secrets = f"/api/v1/namespaces/{namespace}/secrets"

    def request(self, method, path, body=None):
        token = (IDENTITY / "token").read_text().strip()
        with httpx.Client(
            base_url="https://kubernetes.default.svc",
            trust_env=False,
            verify=str(IDENTITY / "ca.crt"),
            timeout=8,
        ) as client:
            response = client.request(
                method, path, json=body, headers={"Authorization": "Bearer " + token}
            )
            if response.status_code == 404 and method in ("GET", "DELETE"):
                return None
            response.raise_for_status()
            return response.json()

    def create(self, name, profile, token):
        # The pod blocks on its required volume until the owned Secret exists.
        job = self.request("POST", self.jobs, manifest(name, profile))
        owner = {
            "apiVersion": "batch/v1",
            "kind": "Job",
            "name": name,
            "uid": job["metadata"]["uid"],
        }
        self.request(
            "POST",
            self.secrets,
            {
                "apiVersion": "v1",
                "kind": "Secret",
                "metadata": {"name": name, "ownerReferences": [owner]},
                "immutable": True,
                "stringData": {"token": token},
            },
        )

    def delete(self, name):
        self.request("DELETE", self.jobs + "/" + name, {"propagationPolicy": "Foreground"})

    def terminal(self, name):
        job = self.request("GET", self.jobs + "/" + name)
        return job is None or any(
            c["type"] in {"Complete", "Failed"} and c["status"] == "True"
            for c in job.get("status", {}).get("conditions", [])
        )
