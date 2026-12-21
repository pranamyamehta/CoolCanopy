import os
from dataclasses import dataclass
from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from google.auth.exceptions import GoogleAuthError, TransportError
from google.auth.transport.requests import Request
from google.oauth2.id_token import verify_oauth2_token

router = APIRouter(prefix="/api/v1/auth")


@dataclass(frozen=True)
class User:
    subject: str
    admin: bool


def identify(
    credentials: Annotated[
        HTTPAuthorizationCredentials | None, Depends(HTTPBearer(auto_error=False))
    ],
):
    if not credentials:
        raise HTTPException(
            401, "Sign in with Google", headers={"WWW-Authenticate": "Bearer"}
        )
    client = os.getenv("GOOGLE_CLIENT_ID")
    if not client:
        raise HTTPException(503, "Google sign-in is not configured")
    try:
        claims = verify_oauth2_token(
            credentials.credentials, Request(), audience=client
        )
    except TransportError:
        raise HTTPException(503, "Google verification unavailable") from None
    except (ValueError, GoogleAuthError):
        raise HTTPException(401, "Invalid or expired Google sign-in") from None
    if (
        not claims.get("sub")
        or claims.get("email_verified") is not True
        or not claims.get("email")
    ):
        raise HTTPException(401, "A verified Google account is required")
    admins = {
        e.strip().casefold()
        for e in os.getenv("ADMIN_EMAILS", "").split(",")
        if e.strip()
    }
    return User(claims["sub"], claims["email"].casefold() in admins)


Current = Annotated[User, Depends(identify)]


def require_admin(user: Current):
    if not user.admin:
        raise HTTPException(403, "Administrator access required")
    return user


Admin = Annotated[User, Depends(require_admin)]


@router.get("/config")
def config():
    return {"client_id": os.getenv("GOOGLE_CLIENT_ID") or None}


@router.post("/google")
def google(user: Current):
    return {"signed_in": True, "admin": user.admin}
