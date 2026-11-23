"""Shared request helpers. Demo role simulation: the role arrives in the
X-Demo-Role header. This is capstone/demo authentication, NOT production IAM;
the backend still enforces role rules on every decision."""
from __future__ import annotations

from fastapi import Header, HTTPException

from ..adapters.enterprise.base import ApiError, DependencyError
from ..rules.policy import ROLES


def demo_identity(x_demo_role: str | None = Header(None), x_demo_user: str | None = Header(None)) -> dict[str, str]:
    role = x_demo_role or "Technician"
    if role not in ROLES:
        raise HTTPException(400, f"Unknown demo role {role!r}")
    return {"role": role, "user": (x_demo_user or "").strip() or f"demo-{role.lower().replace(' ', '-')}"}


def dependency_http(e: Exception) -> HTTPException:
    if isinstance(e, DependencyError):
        return HTTPException(503, {"dependency": e.service, "kind": e.kind, "detail": e.detail})
    if isinstance(e, ApiError):
        return HTTPException(e.status_code if e.status_code < 500 else 502, {"dependency": e.service, "detail": e.detail})
    raise e
