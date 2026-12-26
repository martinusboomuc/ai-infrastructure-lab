"""Who is asking, and what they may do (docs/decisions/0022).

The gateway in front of Nexus handles the sign-in and passes on the person's Entra ID token. This
module trusts the token, not the gateway: it checks the signature, the audience, the issuer and
the expiry on every request, so reaching the backend some other way gives nothing. The roles are
assigned in infrastructure/terraform/azure/sign-in.tf and read from the token.

Without `SIGN_IN_CLIENT_ID` and `SIGN_IN_TENANT_ID` every request is refused.
"""

from __future__ import annotations

import hmac
import os
import secrets
from dataclasses import dataclass
from functools import cache
from typing import Annotated

import jwt
from fastapi import Depends, Header, HTTPException

CLIENT_ID = os.environ.get("SIGN_IN_CLIENT_ID", "")
TENANT_ID = os.environ.get("SIGN_IN_TENANT_ID", "")

ANALYST = "analyst"
FRAUD_ANALYST = "fraud-analyst"
ADMINISTRATOR = "administrator"

# The copilot's tools call this backend from inside the process. The token is made at every start
# and never leaves the pod, and it reads like an analyst.
COPILOT_TOKEN = secrets.token_urlsafe(32)


@dataclass(frozen=True)
class Person:
    id: str
    name: str
    roles: frozenset[str]


_COPILOT = Person("copilot", "Incident copilot", frozenset({ANALYST}))


@cache
def _keys() -> jwt.PyJWKClient:
    # Entra ID's public signing keys, kept for an hour. A token signed with a newer key fetches
    # them again.
    return jwt.PyJWKClient(
        f"https://login.microsoftonline.com/{TENANT_ID}/discovery/v2.0/keys", lifespan=3600
    )


def _refuse(detail: str) -> HTTPException:
    return HTTPException(401, detail, headers={"WWW-Authenticate": "Bearer"})


def signed_in(authorization: Annotated[str, Header()] = "") -> Person:
    """The person behind the request. 401 without a valid token, 403 without a known role."""
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise _refuse("sign in first")
    if hmac.compare_digest(token.encode(), COPILOT_TOKEN.encode()):
        return _COPILOT
    if not CLIENT_ID or not TENANT_ID:
        raise HTTPException(503, "sign-in is not configured")
    try:
        claims = jwt.decode(
            token,
            _keys().get_signing_key_from_jwt(token).key,
            algorithms=["RS256"],
            audience=CLIENT_ID,
            issuer=f"https://login.microsoftonline.com/{TENANT_ID}/v2.0",
            leeway=60,
            options={"require": ["exp", "iat", "aud", "iss", "oid"]},
        )
    except jwt.PyJWKClientConnectionError as exc:
        raise HTTPException(503, "Entra ID's signing keys could not be read") from exc
    except jwt.PyJWTError as exc:
        raise _refuse("the session is not valid; sign in again") from exc
    roles = frozenset(claims.get("roles") or []) & {ANALYST, FRAUD_ANALYST, ADMINISTRATOR}
    if not roles:
        raise HTTPException(403, "this account has no role in the lab")
    return Person(claims["oid"], claims.get("name") or claims["oid"], roles)


def administrator(person: Annotated[Person, Depends(signed_in)]) -> Person:
    if ADMINISTRATOR not in person.roles:
        raise HTTPException(403, "only an administrator can do this")
    return person


SignedIn = Annotated[Person, Depends(signed_in)]
Administrator = Annotated[Person, Depends(administrator)]
