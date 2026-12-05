"""Bearer-token auth. Interim until real accounts; every route is already per-user."""

from __future__ import annotations

import hmac
from typing import Annotated

from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from .config import Settings, get_settings

_bearer = HTTPBearer(auto_error=False)


def current_user(
    creds: Annotated[HTTPAuthorizationCredentials | None, Depends(_bearer)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> str:
    if creds is None or creds.scheme.lower() != "bearer":
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Missing bearer token",
                            headers={"WWW-Authenticate": "Bearer"})
    presented = creds.credentials.encode()
    # Constant-time compare against every configured token.
    for token, user in settings.token_map().items():
        if hmac.compare_digest(presented, token.encode()):
            return user
    raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Invalid token",
                        headers={"WWW-Authenticate": "Bearer"})


CurrentUser = Annotated[str, Depends(current_user)]
