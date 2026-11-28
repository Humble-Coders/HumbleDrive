
import asyncio
import httpx

from app.core.config import settings


async def test_supabase_connection():
    url = f"{settings.SUPABASE_URL}/auth/v1/health"

    headers = {
        "apikey": settings.SUPABASE_PUBLISHABLE_KEY
    }

    async with httpx.AsyncClient(timeout=10.0) as client:
        response = await client.get(url, headers=headers)

    print("Supabase HTTP status:", response.status_code)
    print("Supabase reachable:", response.status_code == 200)


if __name__ == "__main__":
    asyncio.run(test_supabase_connection())
