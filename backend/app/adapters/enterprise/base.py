"""HTTP client for the mock APIs: auth header, timeouts, retry/backoff for
reads, error translation into typed dependency errors."""
from __future__ import annotations

import time
from typing import Any

import httpx

from ... import db, metrics
from ...config import ENV

SERVICE_BY_PREFIX = [
    ("/edge/p2", "Edge-P2"),
    ("/historian", "Historian"),
    ("/cmms", "CMMS"),
    ("/planning", "Planning"),
    ("/inventory", "Inventory"),
    ("/procurement", "Procurement"),
    ("/suppliers", "Supplier"),
    ("/admin", "Admin"),
    ("/clock", "Admin"),
    ("/health", "MockAPI"),
]


def service_for(path: str) -> str:
    for p, s in SERVICE_BY_PREFIX:
        if path.startswith(p):
            return s
    return "MockAPI"


class DependencyError(Exception):
    """A dependency could not be reached / failed (timeout, 5xx, link down)."""

    def __init__(self, service: str, kind: str, detail: str, status_code: int | None = None, retries: int = 0):
        super().__init__(f"{service} {kind}: {detail}")
        self.service, self.kind, self.detail, self.status_code, self.retries = service, kind, detail, status_code, retries

    def to_dict(self) -> dict[str, Any]:
        return {"service": self.service, "kind": self.kind, "detail": self.detail, "status_code": self.status_code, "retries": self.retries}


class ApiError(Exception):
    """The dependency answered, but rejected the request (4xx business/validation error)."""

    def __init__(self, service: str, status_code: int, detail: Any, body: Any = None):
        super().__init__(f"{service} HTTP {status_code}: {detail}")
        self.service, self.status_code, self.detail, self.body = service, status_code, detail, body

    def to_dict(self) -> dict[str, Any]:
        return {"service": self.service, "status_code": self.status_code, "detail": self.detail}


class MockApiClient:
    def __init__(self, base_url: str | None = None, api_key: str | None = None):
        self.base_url = (base_url or ENV.mock_api_base_url).rstrip("/")
        self.api_key = api_key if api_key is not None else ENV.mock_api_key
        self._client = httpx.Client(base_url=self.base_url, headers={"X-API-Key": self.api_key})

    @property
    def auth_configured(self) -> bool:
        return bool(self.api_key)

    def request(self, method: str, path: str, *, params: dict | None = None, json: Any = None,
                retry: bool | None = None, timeout: float | None = None) -> tuple[Any, dict[str, Any]]:
        """Returns (data, meta). Reads (GET) are retried with exponential backoff
        on timeouts / 5xx. Writes are never auto-retried here: the Action Layer
        owns write retries (idempotency + reconciliation)."""
        service = service_for(path)
        s = db.get_settings()
        retries_allowed = int(s["read_retries"]) if (retry if retry is not None else method == "GET") else 0
        backoff = float(s["retry_backoff_base_s"])
        timeout = timeout or float(s["http_timeout_s"])
        params = {k: v for k, v in (params or {}).items() if v is not None}
        attempt = 0
        t_start = time.perf_counter()
        last: DependencyError | None = None
        while True:
            t0 = time.perf_counter()
            try:
                r = self._client.request(method, path, params=params, json=json, timeout=timeout)
            except httpx.TimeoutException:
                last = DependencyError(service, "timeout", f"no response within {timeout:.0f}s", retries=attempt)
            except httpx.TransportError as e:
                last = DependencyError(service, "unavailable", f"connection failed: {type(e).__name__}", retries=attempt)
            else:
                latency = (time.perf_counter() - t0) * 1000
                if r.status_code < 400:
                    metrics.record_call(service, latency, True, attempt)
                    return (r.json() if r.content else None), {"latency_ms": round((time.perf_counter() - t_start) * 1000, 1), "retries": attempt, "service": service}
                detail = _detail(r)
                if r.status_code == 503 and "Plant 2" in str(detail):
                    metrics.record_call(service, latency, False, attempt, str(detail))
                    raise DependencyError(service, "offline", str(detail), 503, attempt)
                if r.status_code == 401:
                    metrics.record_call(service, latency, False, attempt, "auth")
                    raise DependencyError(service, "auth", "invalid or missing API key (check MOCK_API_KEY in .env)", 401, attempt)
                if r.status_code >= 500:
                    last = DependencyError(service, "unavailable" if r.status_code != 504 else "timeout", str(detail), r.status_code, attempt)
                else:
                    metrics.record_call(service, latency, True, attempt)
                    raise ApiError(service, r.status_code, detail, _body(r))
            metrics.record_call(service, (time.perf_counter() - t0) * 1000, False, 0, str(last))
            if attempt >= retries_allowed:
                last.retries = attempt
                raise last
            time.sleep(backoff * (2 ** attempt))
            attempt += 1

    def get(self, path: str, **kw: Any) -> Any:
        return self.request("GET", path, **kw)[0]


def _body(r: httpx.Response) -> Any:
    try:
        return r.json()
    except Exception:
        return r.text


def _detail(r: httpx.Response) -> Any:
    b = _body(r)
    if isinstance(b, dict) and "detail" in b:
        return b["detail"]
    return b


_CLIENT: MockApiClient | None = None


def client() -> MockApiClient:
    global _CLIENT
    if _CLIENT is None:
        _CLIENT = MockApiClient()
    return _CLIENT


def set_client(c: MockApiClient) -> None:
    global _CLIENT
    _CLIENT = c
