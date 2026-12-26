"""
TICKET-015: Role-Based Access Control
JWT auth helpers + FastAPI dependencies.

Roles (lowest → highest privilege):
  analyst       – read-only; can query APPROVED metrics
  metric_owner  – can create/edit metrics and submit for review
  data_steward  – can approve/reject; can compile DRAFT metrics
  admin         – full access

Demo users (replace with LDAP / OAuth / SSO in production):
  alice  / alice123  → analyst
  bob    / bob123    → metric_owner
  carol  / carol123  → data_steward
  admin  / admin123  → admin
"""
from __future__ import annotations

import os
from datetime import datetime, timedelta, timezone
from typing import Optional

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

# ── Config ────────────────────────────────────────────────────────────────────
SECRET_KEY = os.getenv("SL_JWT_SECRET", "dev-secret-change-me-in-production")
ALGORITHM  = "HS256"
EXPIRE_H   = int(os.getenv("SL_TOKEN_EXPIRE_HOURS", "8"))

# ── Demo user registry ────────────────────────────────────────────────────────
# In production: query your IdP / LDAP directory here.
DEMO_USERS: dict[str, dict] = {
    "alice": {
        "password": "alice123",
        "role":     "analyst",
        "name":     "Alice Chen",
        "email":    "alice@demo.com",
        "avatar":   "AC",
    },
    "bob": {
        "password": "bob123",
        "role":     "metric_owner",
        "name":     "Bob Smith",
        "email":    "bob@demo.com",
        "avatar":   "BS",
    },
    "carol": {
        "password": "carol123",
        "role":     "data_steward",
        "name":     "Carol Davis",
        "email":    "carol@demo.com",
        "avatar":   "CD",
    },
    "admin": {
        "password": "admin123",
        "role":     "admin",
        "name":     "Admin User",
        "email":    "admin@demo.com",
        "avatar":   "AD",
    },
}

# ── Role hierarchy ────────────────────────────────────────────────────────────
# Higher rank = more permissions.  Every role inherits all lower-rank permissions.
ROLE_RANK: dict[str, int] = {
    "analyst":      1,
    "metric_owner": 2,
    "data_steward": 3,
    "admin":        4,
}

ROLE_DESCRIPTIONS = {
    "analyst":      "Can query and view APPROVED metrics",
    "metric_owner": "Can create/edit metrics and submit for review",
    "data_steward": "Can approve/reject metrics and access DRAFT queries",
    "admin":        "Full access — all operations",
}

ROLE_COLOR = {
    "analyst":      "#6b7280",
    "metric_owner": "#1d4ed8",
    "data_steward": "#7c3aed",
    "admin":        "#dc2626",
}

# ── Token helpers ─────────────────────────────────────────────────────────────

def create_token(username: str, password: str) -> dict:
    """Validate credentials and return a signed JWT + metadata."""
    user = DEMO_USERS.get(username)
    if not user or user["password"] != password:
        raise HTTPException(status_code=401, detail="Invalid username or password")

    now = datetime.now(timezone.utc)
    payload = {
        "sub":    username,
        "name":   user["name"],
        "email":  user["email"],
        "role":   user["role"],
        "avatar": user["avatar"],
        "iat":    now,
        "exp":    now + timedelta(hours=EXPIRE_H),
    }
    token = jwt.encode(payload, SECRET_KEY, algorithm=ALGORITHM)
    return {
        "access_token": token,
        "token_type":   "bearer",
        "username":     username,
        "name":         user["name"],
        "email":        user["email"],
        "role":         user["role"],
        "avatar":       user["avatar"],
        "expires_in":   EXPIRE_H * 3600,
    }


def decode_token(token: str) -> dict:
    """Decode and validate a JWT; raises HTTPException on failure."""
    try:
        return jwt.decode(token, SECRET_KEY, algorithms=[ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Token has expired — please log in again")
    except jwt.InvalidTokenError as exc:
        raise HTTPException(status_code=401, detail=f"Invalid token: {exc}")


# ── FastAPI dependencies ──────────────────────────────────────────────────────

_bearer = HTTPBearer(auto_error=False)


def get_current_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> dict:
    """Require a valid JWT.  Raises 401 if missing or invalid."""
    if credentials is None:
        raise HTTPException(
            status_code=401,
            detail="Authentication required. POST /auth/token to get a JWT.",
        )
    return decode_token(credentials.credentials)


def optional_user(
    credentials: Optional[HTTPAuthorizationCredentials] = Depends(_bearer),
) -> Optional[dict]:
    """Return the decoded user payload, or None if no token was supplied."""
    if credentials is None:
        return None
    try:
        return decode_token(credentials.credentials)
    except HTTPException:
        return None


def require_role(*allowed_roles: str):
    """
    FastAPI dependency factory.  Usage::

        @app.post("/metrics", dependencies=[Depends(require_role("metric_owner", "admin"))])

    or inject the user payload::

        @app.post("/metrics/{name}/approve")
        def approve(name: str, user=Depends(require_role("data_steward", "admin"))):
            ...
    """
    # Accept any role whose rank is >= the minimum rank of the listed roles
    min_rank = min((ROLE_RANK.get(r, 999) for r in allowed_roles), default=1)

    def _check(user: dict = Depends(get_current_user)) -> dict:
        user_rank = ROLE_RANK.get(user.get("role", ""), 0)
        if user_rank < min_rank:
            raise HTTPException(
                status_code=403,
                detail=(
                    f"Your role ('{user.get('role')}') is not authorised for this action. "
                    f"Required: one of {list(allowed_roles)}."
                ),
            )
        return user

    return _check
