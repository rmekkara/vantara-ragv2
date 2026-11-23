"""Shared request helpers.

Demo sign-in: the login page sets the role (and plant / crew for plant-scoped
roles) and every request carries them in X-Demo-Role / X-Demo-User /
X-Demo-Plant / X-Demo-Crew. This is capstone role simulation, NOT production
IAM; the backend still enforces every view and action rule below.
"""
from __future__ import annotations

from typing import Any, Callable

from fastapi import Depends, Header, HTTPException

from ..adapters.enterprise.base import ApiError, DependencyError
from ..rules.policy import PLANT_SCOPED, ROLES, VIEWS


def demo_identity(x_demo_role: str | None = Header(None), x_demo_user: str | None = Header(None),
                  x_demo_plant: str | None = Header(None), x_demo_crew: str | None = Header(None)) -> dict[str, Any]:
    role = x_demo_role or "Technician"  # least privilege when not signed in
    if role not in ROLES:
        raise HTTPException(400, f"Unknown role {role!r}")
    plant = (x_demo_plant or "").strip() or None
    if plant and plant not in ("P1", "P2", "P3"):
        raise HTTPException(400, f"Unknown plant {plant!r}")
    return {"role": role, "user": (x_demo_user or "").strip() or f"demo-{role.lower().replace(' ', '-')}",
            "plant": plant if role in PLANT_SCOPED else None, "crew": (x_demo_crew or "").strip() or None}


def can_view(view: str) -> Callable[..., dict[str, Any]]:
    """Route guard: 403 unless the signed-in role may open this view."""
    def dep(ident: dict = Depends(demo_identity)) -> dict[str, Any]:
        if view not in VIEWS.get(ident["role"], set()):
            raise HTTPException(403, f"The {ident['role']} role cannot open '{view}'")
        return ident
    return dep


def require_roles(*roles: str) -> Callable[..., dict[str, Any]]:
    def dep(ident: dict = Depends(demo_identity)) -> dict[str, Any]:
        if ident["role"] not in roles:
            raise HTTPException(403, f"Only {', '.join(roles)} may do this (you are {ident['role']})")
        return ident
    return dep


def deny_roles(*roles: str) -> Callable[..., dict[str, Any]]:
    def dep(ident: dict = Depends(demo_identity)) -> dict[str, Any]:
        if ident["role"] in roles:
            raise HTTPException(403, f"The {ident['role']} role cannot see this")
        return ident
    return dep


def check_plant(ident: dict[str, Any], machine_id: str) -> None:
    """Plant-scoped roles act only on machines of their own plant."""
    if ident.get("plant") and not machine_id.startswith(ident["plant"]):
        raise HTTPException(403, f"{ident['role']} for {ident['plant']} cannot act on {machine_id} ({machine_id[:2]})")


CREWS = ("A", "B")


def crew_of(ident: dict[str, Any]) -> str | None:
    """Technician crew label, e.g. 'P2 crew A' (assignment unit for work orders)."""
    if not ident.get("plant"):
        return None
    crew = ident.get("crew") if ident.get("crew") in CREWS else "A"
    return f"{ident['plant']} crew {crew}"


def dependency_http(e: Exception) -> HTTPException:
    if isinstance(e, DependencyError):
        return HTTPException(503, {"dependency": e.service, "kind": e.kind, "detail": e.detail})
    if isinstance(e, ApiError):
        return HTTPException(e.status_code if e.status_code < 500 else 502, {"dependency": e.service, "detail": e.detail})
    raise e
