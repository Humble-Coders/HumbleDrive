
from sqlalchemy import text

from app.services.sql_service import get_sql_engine


HISTORICAL_VIEW = "master.FDE_VIEWS.VW_ACTIVE_FLEET"


def get_historical_risk_distribution() -> dict:
    """Return historical record counts grouped by risk classification."""

    query = text(f"""
        SELECT
            Risk_Classification,
            COUNT(*) AS record_count
        FROM {HISTORICAL_VIEW}
        GROUP BY Risk_Classification
        ORDER BY record_count DESC
    """)

    with get_sql_engine().connect() as connection:
        rows = connection.execute(query).mappings().all()

    return {
        "source": "historical_sql_server",
        "dataset_type": "historical",
        "metric": "risk_distribution",
        "results": [dict(row) for row in rows],
    }


def get_historical_delay_statistics() -> dict:
    """Return historical delay probability statistics."""

    query = text(f"""
        SELECT
            COUNT(*) AS total_records,
            AVG(Delay_Probability) AS average_delay_probability,
            MIN(Delay_Probability) AS minimum_delay_probability,
            MAX(Delay_Probability) AS maximum_delay_probability
        FROM {HISTORICAL_VIEW}
        WHERE Delay_Probability IS NOT NULL
    """)

    with get_sql_engine().connect() as connection:
        row = connection.execute(query).mappings().one()

    return {
        "source": "historical_sql_server",
        "dataset_type": "historical",
        "metric": "delay_statistics",
        "results": dict(row),
    }


def get_historical_temperature_statistics() -> dict:
    """Return historical cargo temperature statistics."""

    query = text(f"""
        SELECT
            COUNT(*) AS total_records,
            AVG(Current_Temperature_C) AS average_temperature_c,
            MIN(Current_Temperature_C) AS minimum_temperature_c,
            MAX(Current_Temperature_C) AS maximum_temperature_c
        FROM {HISTORICAL_VIEW}
        WHERE Current_Temperature_C IS NOT NULL
    """)

    with get_sql_engine().connect() as connection:
        row = connection.execute(query).mappings().one()

    return {
        "source": "historical_sql_server",
        "dataset_type": "historical",
        "metric": "temperature_statistics",
        "results": dict(row),
    }
