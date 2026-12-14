"""Launch one-shot Kubernetes Jobs with resource caps and pinned TLS callbacks."""

import datetime
import hashlib
import os
import queue
import secrets
import socket
import ssl
import tempfile
import threading
import time
from pathlib import Path

import requests
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec

pending = {}
lock = threading.Lock()
fingerprint = None


def serve():
    global fingerprint
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(x509.NameOID.COMMON_NAME, "qym-investigator")])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - datetime.timedelta(minutes=1))
        .not_valid_after(now + datetime.timedelta(days=30))
        .sign(key, hashes.SHA256())
    )
    fingerprint = cert.fingerprint(hashes.SHA256()).hex()
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
    with tempfile.TemporaryDirectory() as d:
        path = Path(d) / "tls.pem"
        path.write_bytes(
            key.private_bytes(
                serialization.Encoding.PEM,
                serialization.PrivateFormat.PKCS8,
                serialization.NoEncryption(),
            )
            + cert.public_bytes(serialization.Encoding.PEM)
        )
        context.load_cert_chain(path)

    def accept(raw):
        try:
            raw.settimeout(8)
            conn = context.wrap_socket(raw, server_side=True)
            token = conn.makefile("rb").readline(100).decode().strip()
            with lock:
                waiting = pending.pop(token, None)
                if waiting is not None:
                    waiting.put(conn)
                    return
            conn.close()
        except Exception:
            raw.close()

    server = socket.create_server(("0.0.0.0", 9443), backlog=24)

    def listen():
        while True:
            raw, _ = server.accept()
            threading.Thread(target=accept, args=(raw,), daemon=True).start()

    threading.Thread(target=listen, daemon=True).start()


def manifest(name, token, timeout):
    env = {
        "QYM_BROKER": os.environ["RCA_POD_IP"],
        "QYM_TICKET": token,
        "QYM_CERT_SHA256": fingerprint or "dry-run",
    }
    labels = {
        "app.kubernetes.io/name": "qym-rca-agent",
        "qym-rca": os.environ["RCA_INSTANCE"],
    }
    container = dict(
        name="agent",
        image=os.environ["RCA_AGENT_IMAGE"],
        imagePullPolicy="IfNotPresent",
        env=[dict(name=k, value=v) for k, v in env.items()],
        securityContext=dict(
            allowPrivilegeEscalation=False,
            readOnlyRootFilesystem=True,
            capabilities={"drop": ["ALL"]},
        ),
        resources={
            "requests": {"cpu": "200m", "memory": "384Mi"},
            "limits": {
                "cpu": "1500m",
                "memory": "1300Mi",
                "ephemeral-storage": "512Mi",
            },
        },
        volumeMounts=[dict(name="scratch", mountPath="/tmp")],
    )
    pod = dict(
        automountServiceAccountToken=False,
        enableServiceLinks=False,
        restartPolicy="Never",
        terminationGracePeriodSeconds=5,
        securityContext=dict(
            runAsNonRoot=True,
            runAsUser=10001,
            runAsGroup=10001,
            fsGroup=10001,
            seccompProfile=dict(type="RuntimeDefault"),
        ),
        containers=[container],
        volumes=[
            dict(name="scratch", emptyDir={"sizeLimit": "500Mi", "medium": "Memory"})
        ],
    )
    if os.getenv("RCA_PULL_SECRET"):
        pod["imagePullSecrets"] = [dict(name=os.environ["RCA_PULL_SECRET"])]
    return {
        "apiVersion": "batch/v1",
        "kind": "Job",
        "metadata": {"name": name, "labels": labels},
        "spec": {
            "backoffLimit": 0,
            "activeDeadlineSeconds": timeout + 90,
            "ttlSecondsAfterFinished": 60,
            "template": {"metadata": {"labels": labels}, "spec": pod},
        },
    }


def api(method, path, data):
    root = Path("/var/run/secrets/kubernetes.io/serviceaccount")
    ns = os.getenv("RCA_JOB_NAMESPACE") or (root / "namespace").read_text().strip()
    url = (
        "https://kubernetes.default.svc/apis/batch/v1/namespaces/" + ns + "/jobs" + path
    )
    with requests.Session() as s:
        s.trust_env = False
        resp = s.request(
            method,
            url,
            headers={"Authorization": "Bearer " + (root / "token").read_text().strip()},
            json=data,
            verify=str(root / "ca.crt"),
            timeout=12,
            allow_redirects=False,
        )
        if resp.status_code not in (200, 201, 202) and not (
            method == "DELETE" and resp.status_code == 404
        ):
            raise RuntimeError("Job API returned " + str(resp.status_code))


class Session:
    def __init__(self, name, timeout, stopped):
        self.name = name
        self.timeout = timeout
        self.stopped = stopped
        self.conn = None
        self.closed = False

    def __enter__(self):
        token = secrets.token_urlsafe(36)
        wait = queue.Queue(1)
        with lock:
            pending[token] = wait
        try:
            api("POST", "", manifest(self.name, token, self.timeout))
            for _ in range(90):
                if self.stopped.is_set():
                    break
                try:
                    self.conn = wait.get(timeout=1)
                    self.conn.settimeout(self.timeout)
                    self.stdin = self.conn.makefile("wb")
                    self.stdout = self.conn.makefile("rb")
                    return self
                except queue.Empty:
                    continue
            raise TimeoutError("Sandbox callback timed out")
        except Exception:
            self.kill()
            raise
        finally:
            with lock:
                pending.pop(token, None)

    def wait(self, timeout=None):
        return 0

    def poll(self):
        return 0 if self.closed else None

    def kill(self):
        if self.closed:
            return
        self.closed = True
        if self.conn:
            try:
                self.conn.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass
            self.stdin.close()
            self.stdout.close()
            self.conn.close()
        try:
            api("DELETE", "/" + self.name, {"propagationPolicy": "Background"})
        except Exception:
            pass

    def __exit__(self, *args):
        self.kill()
