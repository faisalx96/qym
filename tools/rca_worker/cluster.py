"""Reach the OpenCode sandbox in another pod.

``RCA_TRANSPORT=kubernetes`` creates a one-shot Job per session, which calls
back over pinned TLS. ``RCA_TRANSPORT=pod`` uses standing agent pods that are
deployed and sized on their own: the worker dials one with a free session and
needs no Kubernetes API access.
"""

import datetime
import hashlib
import hmac
import json
import os
import queue
import random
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
context = None


def certificate():
    """A fresh self-signed identity per worker start. Peers pin its fingerprint."""
    global fingerprint, context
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
    fingerprint = cert.fingerprint(hashes.SHA256()).hex()


def serve():
    certificate()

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


def sign(token, *parts):
    return hmac.new(token, "|".join(parts).encode(), hashlib.sha256).hexdigest()


def addresses():
    """Every agent pod behind RCA_AGENT_HOST, a comma-separated list of
    ``host`` or ``host:port`` (a headless Service name resolves to all its pods)."""
    default = int(os.getenv("RCA_AGENT_PORT", "9443"))
    found = set()
    for entry in os.environ["RCA_AGENT_HOST"].split(","):
        host, _, port = entry.strip().rpartition(":")
        if not host or not port.isdigit():
            host, port = entry.strip(), default
        try:
            resolved = socket.getaddrinfo(host, int(port), type=socket.SOCK_STREAM)
        except OSError:
            continue
        found.update((item[4][0], int(port)) for item in resolved)
    return sorted(found)


def dial(address, port):
    """Open an authenticated session on one agent pod, or raise OSError."""
    token = os.environ["RCA_AGENT_TOKEN"].encode()
    raw = socket.create_connection((address, port), timeout=5)
    try:
        raw.settimeout(8)
        # A busy pod closes here, before the handshake.
        conn = context.wrap_socket(raw, server_side=True)
        reader = conn.makefile("rb")
        hello = reader.readline(300).decode().split()
        if len(hello) != 2 or hello[0] != "hello":
            raise ConnectionError("Unexpected agent greeting")
        nonce = secrets.token_hex(32)
        proof = sign(token, "worker", hello[1], fingerprint)
        conn.sendall((nonce + " " + proof + "\n").encode())
        answer = reader.readline(300).decode().strip()
        expected = sign(token, "agent", nonce, hello[1], fingerprint)
        if not hmac.compare_digest(answer, expected):
            raise PermissionError("Agent pod failed authentication")
        return conn, reader
    except Exception:
        raw.close()
        raise


def agents():
    """Connection check: an agent pod proves the token and reports on itself.

    Returns the summary and whether that pod could open an outbound connection,
    which a cluster that enforces the agent NetworkPolicy never allows.
    """
    found = addresses()
    if not found:
        raise ValueError("No agent pod address")
    # Every session may be taken for a moment. Give one time to free up.
    for _ in range(20):
        for address, port in found:
            try:
                conn, reader = dial(address, port)
            except PermissionError:
                raise
            except OSError:
                continue
            try:
                conn.sendall(b'{"probe":"egress"}\n')
                answer = json.loads(reader.readline(300))
            finally:
                reader.close()
                conn.close()
            pods = str(len(found)) + (
                " agent pod" if len(found) == 1 else " agent pods"
            )
            each = str(answer["sessions"]) + (
                " session each" if answer["sessions"] == 1 else " sessions each"
            )
            return pods + ", " + each, bool(answer["egress"])
        time.sleep(0.5)
    raise ValueError("No agent pod with a free session authenticated")


OPEN = (
    "Agent pods can open outbound connections. Apply the agent NetworkPolicy "
    "on a network plugin that enforces it."
)


class Link:
    """The connected sandbox, with the few process methods the runtime uses."""

    def __init__(self, name, timeout, stopped):
        self.name = name
        self.timeout = timeout
        self.stopped = stopped
        self.conn = None
        self.closed = False

    def attach(self, conn, reader=None):
        self.conn = conn
        conn.settimeout(self.timeout)
        self.stdin = conn.makefile("wb")
        self.stdout = reader or conn.makefile("rb")
        return self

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

    def __exit__(self, *args):
        self.kill()


class PodSession(Link):
    """One session on a standing agent pod. Closing the connection ends it there."""

    def __enter__(self):
        from .runtime import Failure

        # Every pod busy is normal under load: wait as long as one session may
        # take before giving up.
        deadline = time.monotonic() + max(90, self.timeout)
        rejected = False
        found = []
        while not self.stopped.is_set() and time.monotonic() < deadline:
            found = addresses()
            random.shuffle(found)
            for address, port in found:
                try:
                    return self.attach(*dial(address, port))
                except PermissionError:
                    rejected = True
                except OSError:
                    continue
            self.stopped.wait(1)
        if self.stopped.is_set():
            raise Failure("Cancelled")
        if rejected:
            raise Failure(
                "Agent pods rejected the worker. RCA_AGENT_TOKEN must match on both."
            )
        if not found:
            raise Failure(
                "No agent pod is ready. Check the agent pods and RCA_AGENT_HOST."
            )
        raise Failure(
            "Every agent pod stayed busy. Add agent pods or sessions per pod, or lower Parallel investigators."
        )


def session(name, timeout, stopped):
    kind = PodSession if os.getenv("RCA_TRANSPORT") == "pod" else Session
    return kind(name, timeout, stopped)


class Session(Link):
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
                    return self.attach(wait.get(timeout=1))
                except queue.Empty:
                    continue
            raise TimeoutError("Sandbox callback timed out")
        except Exception:
            self.kill()
            raise
        finally:
            with lock:
                pending.pop(token, None)

    def kill(self):
        if self.closed:
            return
        super().kill()
        try:
            api("DELETE", "/" + self.name, {"propagationPolicy": "Background"})
        except Exception:
            pass
