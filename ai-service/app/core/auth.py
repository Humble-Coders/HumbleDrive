
import httpx

from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer

from app.core.config import settings


security = HTTPBearer(auto_error=False)


async def require_supervisor(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
):
    # 1. Check whether the request contains a Bearer token
    if credentials is None:
        raise HTTPException(
            status_code=401,
            detail="Authentication required",
        )

    token = credentials.credentials

    # 2. Check that Supabase is configured
    if not settings.SUPABASE_URL or not settings.SUPABASE_PUBLISHABLE_KEY:
        raise HTTPException(
            status_code=500,
            detail="Authentication service is not configured",
        )

    # 3. Ask our existing Supabase Edge Function to verify
    #    the user's identity and active supervisor status.
    url = (
        f"{settings.SUPABASE_URL.rstrip('/')}"
        "/functions/v1/admin-me"
    )

    headers = {
        "Authorization": f"Bearer {token}",
        "apikey": settings.SUPABASE_PUBLISHABLE_KEY,
    }

    try:
        async with httpx.AsyncClient(timeout=10.0) as client:
            response = await client.get(url, headers=headers)

    except httpx.TimeoutException:
        raise HTTPException(
            status_code=504,
            detail="Authentication service timed out",
        )

    except httpx.RequestError:
        raise HTTPException(
            status_code=503,
            detail="Authentication service unavailable",
        )

    # 4. Preserve Supabase's authentication decisions
    if response.status_code == 401:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired session",
        )

    if response.status_code == 403:
        raise HTTPException(
            status_code=403,
            detail="Supervisor access required",
        )

    if response.status_code != 200:
        raise HTTPException(
            status_code=502,
            detail="Could not verify supervisor access",
        )

    # 5. Return the verified supervisor identity
    try:
        supervisor = response.json()
        user_id = supervisor["user_id"]
        name = supervisor["name"]

        if not isinstance(user_id, str) or not user_id:
            raise ValueError("Invalid user ID")

        if not isinstance(name, str):
            raise ValueError("Invalid supervisor name")

    except (ValueError, KeyError, TypeError):
        raise HTTPException(
            status_code=502,
            detail="Invalid authentication response",
        )

    return {
        "user_id": user_id,
        "name": name,
         "access_token": token,
    }
