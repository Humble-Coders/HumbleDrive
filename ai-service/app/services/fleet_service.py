
import httpx

from app.core.config import settings


async def get_live_drivers(access_token: str) -> dict:
    """
    Fetch live driver information from the read-only
    Supabase Edge Function using the supervisor's token.
    """

    url = (
        f"{settings.SUPABASE_URL.rstrip('/')}"
        "/functions/v1/ai-fleet-read"
    )

    headers = {
        "Authorization": f"Bearer {access_token}",
        "apikey": settings.SUPABASE_PUBLISHABLE_KEY,
    }

    async with httpx.AsyncClient(timeout=15.0) as client:
        response = await client.post(
            url,
            headers=headers,
            json={},
        )

    if response.status_code == 401:
        raise PermissionError("Supervisor authentication failed.")

    if response.status_code == 403:
        raise PermissionError("Supervisor access is not permitted.")

    response.raise_for_status()

    return response.json()
