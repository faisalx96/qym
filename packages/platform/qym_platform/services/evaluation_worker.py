"""Worker reconciliation. DB leases survive replica loss. Never replay product calls."""

from __future__ import annotations

import hashlib
import logging
import os
import secrets
import threading
from datetime import timedelta
from urllib.parse import urlsplit

from fastapi import HTTPException
from qym_platform.api.evaluation_builder import Attempt, runtime
from qym_platform.api.evaluation_exchange import authorize, finish
from qym_platform.datetime_utils import utc_now_naive
from qym_platform.services.execution_jobs import KubernetesJobs, Profile
from sqlalchemy import select, text

log = logging.getLogger(__name__)


def lifetime(kind: str) -> timedelta:
    return timedelta(seconds=8100 if kind == "run" else 90)


class EvaluationWorker:
    def __init__(self, sessions):
        self.sessions = sessions
        self.stop_event = threading.Event()
        self.thread = None
        self.namespace = os.getenv("QYM_EVALUATION_NAMESPACE", "qym-evaluations")
        self.jobs = KubernetesJobs(self.namespace)
        self.url = os.getenv("QYM_EVALUATION_CALLBACK", "").rstrip("/")
        self.runtime_class = os.getenv("QYM_EVALUATION_RUNTIME_CLASS", "")

    def is_alive(self):
        return bool(self.thread and self.thread.is_alive())

    def start(self):
        if not runtime():
            return
        url = urlsplit(self.url)
        if (
            url.scheme != "https"
            or not url.hostname
            or url.username
            or url.query
            or url.fragment
            or not self.runtime_class
        ):
            log.error("Evaluation worker requires an HTTPS callback and sandbox RuntimeClass")
            return
        self.thread = threading.Thread(target=self.loop, daemon=True, name="evaluation-jobs")
        self.thread.start()

    def stop(self):
        self.stop_event.set()
        if self.thread:
            self.thread.join(timeout=10)

    def loop(self):
        while not self.stop_event.wait(2):
            try:
                self.tick()
            except Exception:
                log.exception("Evaluation reconciliation failed")

    def close(self, key, reason):
        with self.sessions.begin() as db:
            job = db.get(Attempt, key, with_for_update=True)
            if job.status in ("running", "stopping"):
                if job.status == "stopping":
                    finish(db, job, "cancelled")
                else:
                    finish(db, job, "failed", reason)

    def tick(self):
        now = utc_now_naive()
        with self.sessions() as db:
            active = db.execute(
                select(Attempt.id, Attempt.status, Attempt.deadline, Attempt.kind).where(
                    Attempt.status.in_(["running", "stopping"])
                )
            ).all()
        for key, status, deadline, kind in active:
            name = "evaluation-" + key
            if status == "stopping" or deadline <= now:
                self.jobs.delete(name)
                self.close(key, "Execution deadline exceeded")
            elif now > deadline - lifetime(kind) + timedelta(seconds=35):
                if self.jobs.terminal(name):
                    self.close(key, "Runner stopped before reporting its result")
        with self.sessions.begin() as db:
            if db.get_bind().dialect.name == "postgresql":
                if not db.scalar(text("SELECT pg_try_advisory_xact_lock(715820143)")):
                    return
            live = db.execute(
                select(Attempt.id, Attempt.kind).where(Attempt.status.in_(["running", "stopping"]))
            ).all()
            if len(live) >= 4:
                return
            query = select(Attempt).where(Attempt.status == "queued")
            if sum(row.kind == "run" for row in live) >= 3:
                query = query.where(Attempt.kind != "run")
            job = db.scalar(
                query.order_by(Attempt.kind == "run", Attempt.created_at)
                .limit(1)
                .with_for_update(skip_locked=True)
            )
            if job is None:
                return
            try:
                authorize(db, job)
            except HTTPException:
                finish(db, job, "failed", "Access or runtime changed")
                return
            if job.created_at < now - timedelta(minutes=30):
                finish(db, job, "failed", "Queue timeout")
                return
            key = job.id
            token = secrets.token_urlsafe(32)
            seconds = int(lifetime(job.kind).total_seconds())
            job.status = "running"
            job.deadline = now + timedelta(seconds=seconds)
            job.token_hash = hashlib.sha256(token.encode()).hexdigest()
            profile = Profile(
                self.namespace,
                job.image,
                self.runtime_class,
                f"{self.url}/internal/evaluations/{key}/exchange",
                seconds,
            )
        try:
            self.jobs.create("evaluation-" + key, profile, token)
        except Exception:
            self.close(key, "Could not start the sandbox. Check the worker and Kubernetes events.")
            # A timeout or Secret failure can leave a Job waiting for a volume.
            self.jobs.delete("evaluation-" + key)
            raise
