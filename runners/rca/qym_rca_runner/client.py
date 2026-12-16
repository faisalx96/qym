"""qym's runner routes over HTTPS (docs/rca-runner-protocol-v1.0.md)."""

from __future__ import annotations

import time
from typing import Any, Optional

import requests

from .config import Config


class Refused(Exception):
    """qym answered with a refusal the runner must act on (4xx)."""

    def __init__(self, status: int, code: str, message: str) -> None:
        super().__init__(f"{status} {code}: {message}")
        self.status = status
        self.code = code
        self.message = message


class Client:
    def __init__(self, config: Config, instance: str) -> None:
        self.base = f"{config.qym_url}/v1/projects/{config.project_id}/rca/runner"
        self.session = requests.Session()
        self.session.headers.update(
            {
                "Authorization": f"Bearer {config.api_key}",
                "X-Qym-Runner-Instance": instance,
                "User-Agent": "qym-rca-runner",
            }
        )
        if config.ca_bundle:
            self.session.verify = config.ca_bundle

    def _call(
        self,
        method: str,
        path: str,
        *,
        json_body: Any = None,
        data: Optional[bytes] = None,
        timeout: float = 60,
        attempts: int = 5,
    ) -> requests.Response:
        """One request; connection errors, 5xx and 503 (maintenance) are retried with backoff."""
        last: Optional[Exception] = None
        for attempt in range(attempts):
            try:
                response = self.session.request(
                    method, self.base + path, json=json_body, data=data, timeout=timeout
                )
            except requests.RequestException as exc:
                last = exc
            else:
                if response.status_code < 500:
                    if response.status_code >= 400:
                        raise self._refusal(response)
                    return response
                last = RuntimeError(f"{response.status_code} {response.text[:200]}")
            time.sleep(min(30, 2 ** attempt))
        raise ConnectionError(f"{method} {path} failed: {last}")

    @staticmethod
    def _refusal(response: requests.Response) -> Refused:
        code, message = "refused", response.text[:300]
        try:
            detail = response.json().get("detail")
        except ValueError:
            detail = None
        if isinstance(detail, dict):
            code = str(detail.get("code") or code)
            message = str(detail.get("message") or message)
        elif isinstance(detail, str):
            message = detail
        return Refused(response.status_code, code, message)

    def register(self, key: str, name: str, info: dict[str, Any]) -> dict[str, Any]:
        return self._call("PUT", "/register", json_body={"key": key, "name": name, "info": info}).json()

    def heartbeat(self, tasks: dict[str, str]) -> dict[str, Any]:
        return self._call("POST", "/heartbeat", json_body={"tasks": tasks}, attempts=2).json()

    def claim(self, slots: int) -> dict[str, Any]:
        return self._call("POST", "/claim", json_body={"slots": slots}).json()

    def run_source(self, investigation_id: str) -> dict[str, Any]:
        return self._call("GET", f"/investigations/{investigation_id}/run", timeout=300).json()

    def artifact(self, investigation_id: str, name: str) -> bytes:
        return self._call("GET", f"/investigations/{investigation_id}/artifacts/{name}", timeout=300).content

    def item_results(self, investigation_id: str) -> list[dict[str, Any]]:
        return self._call("GET", f"/investigations/{investigation_id}/items", timeout=120).json()["items"]

    def put_artifact(self, task_id: str, name: str, data: bytes) -> None:
        self._call("PUT", f"/tasks/{task_id}/artifacts/{name}", data=data, timeout=300)

    def complete(self, task_id: str, result: dict[str, Any]) -> None:
        self._call("POST", f"/tasks/{task_id}/complete", json_body={"result": result}, timeout=300)

    def fail(self, task_id: str, error: str, retry: bool = True, released: bool = False) -> None:
        self._call(
            "POST",
            f"/tasks/{task_id}/fail",
            json_body={"error": error[:4000], "retry": retry, "released": released},
        )
