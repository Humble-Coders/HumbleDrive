
from functools import lru_cache

from sqlalchemy import create_engine, text
from sqlalchemy.engine import URL, Engine

from app.core.config import settings


# Historical telemetry view
HISTORICAL_VIEW = "master.FDE_VIEWS.VW_ACTIVE_FLEET"


@lru_cache(maxsize=1)
def get_sql_engine() -> Engine:
    """
    Create one reusable SQL Server connection pool.

    Uses the dedicated read-only SQL Agent credentials.
    """

    required_settings = {
        "SQL_SERVER_HOST": settings.SQL_SERVER_HOST,
        "SQL_AGENT_USER": settings.SQL_AGENT_USER,
        "SQL_AGENT_PASSWORD": settings.SQL_AGENT_PASSWORD,
    }

    missing = [
        name for name, value in required_settings.items()
        if not value
    ]

    if missing:
        raise RuntimeError(
            f"Missing SQL configuration: {', '.join(missing)}"
        )

    connection_url = URL.create(
        "mssql+pyodbc",
        username=settings.SQL_AGENT_USER,
        password=settings.SQL_AGENT_PASSWORD,
        host=settings.SQL_SERVER_HOST,
        port=settings.SQL_SERVER_PORT,
        database="master",
        query={
            "driver": "ODBC Driver 18 for SQL Server",
            "Encrypt": "yes",
            "TrustServerCertificate": "yes",
        },
    )

    return create_engine(
        connection_url,
        pool_pre_ping=True,
        pool_size=5,
        max_overflow=2,
        pool_timeout=10,
        pool_recycle=1800,
        connect_args={"timeout": 10},
    )


def test_sql_connection() -> dict:
    """
    Verify connectivity and read permission on the
    approved historical telemetry view.

    Does not modify database records.
    """

    engine = get_sql_engine()

    query = text(
        f"SELECT TOP 1 * FROM {HISTORICAL_VIEW}"
    )

    with engine.connect() as connection:
        result = connection.execute(query)

        return {
            "connected": True,
            "view": HISTORICAL_VIEW,
            "columns": list(result.keys()),
            "accessible": True,
        }
cd ~/Documents/HumbleDrive/ai-service && .venv/bin/python -c "from app.services.sql_service import test_sql_connection; result = test_sql_connection(); print('SQL CONNECTION SUCCESS'); print('View:', result['view']); print('Accessible:', result['accessible']); print('Columns:', result['columns'])"