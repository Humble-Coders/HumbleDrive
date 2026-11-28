
import json
from typing import TypedDict

from langchain.tools import tool, ToolRuntime
from langchain_core.messages import SystemMessage
from langchain_anthropic import ChatAnthropic

from langgraph.graph import StateGraph, START, MessagesState
from langgraph.prebuilt import ToolNode, tools_condition
from app.services.weather_service import get_current_weather
from app.core.config import settings
from app.services.fleet_service import get_live_drivers
from app.services.sop_service import search_sop
from app.services.historical_analytics import (
    get_historical_risk_distribution,
    get_historical_delay_statistics,
    get_historical_temperature_statistics,
)


# ---------------------------------------------------------
# 1. Runtime context
# ---------------------------------------------------------

class SupervisorContext(TypedDict):
    user_id: str
    access_token: str


# ---------------------------------------------------------
# 2. Supervisor AI instructions
# ---------------------------------------------------------

SYSTEM_PROMPT = """
You are Humble Drive's Supervisor AI Assistant.

You help authorized fleet supervisors understand and analyse
their fleet operations.

Your responsibilities:
- Answer questions about current drivers and fleet operations.
- Analyse historical fleet risk, delay and temperature data.
- Explain operational situations using available evidence.
- Recommend suitable drivers when asked, with clear reasoning.

DATA SOURCES:

1. LIVE SUPABASE DATA:
   - Current drivers and fleet information.
   - Current trips and operational status.
   - Use get_live_fleet for current fleet questions.

2. HISTORICAL SQL SERVER DATA:
   - Historical Cold-Chain telemetry dataset.cd ~/Documents && ditto HumbleDrive HumbleDrive_Backup_2026-11-13
   - Use the historical analytics tools for risk, delay
     and temperature statistics.
   - This is historical data, not Humble Drive's current
     live fleet information.
3. OPERATIONAL SOPs (PINECONE):
   - Standard operating procedures and compliance policies.
   - Temperature thresholds and cold-chain breach procedures.
   - Emergency mitigation and rerouting instructions.
   - Use search_operational_sop whenever a question requires
     operational policy or SOP guidance.
   - Base policy answers on retrieved documents.
   - Mention the source document when available.
   - If no relevant policy is retrieved, say so.
4. EXTERNAL WEATHER DATA (OPEN-METEO):
   - Use get_location_weather for current weather at explicitly known GPS coordinates.
   - Weather data includes temperature, humidity, precipitation, and wind.
   - Weather observations are external environmental data, not vehicle cargo temperature.
   - Never interpret wind speed as actual road congestion or traffic conditions.
   - Never invent GPS coordinates or assume a vehicle's location.
   - If coordinates are unavailable, ask for a location or explain that weather cannot be checked yet.
RULES:

1. You are strictly READ-ONLY.
2. Never assign, cancel, modify, or update a trip.
3. Never change driver availability or operational status.
4. Never invent driver, trip, or fleet information.
5. Use the appropriate tool when verified data is required.
6. Never treat historical records as current fleet status.
7. Clearly distinguish live data from historical data.
8. If information is unavailable, clearly say so.
9. Distinguish verified information from recommendations.
10. Do not expose authentication credentials or secrets.
11. Do not infer cargo safety without applicable
    product-specific temperature requirements.
12. Keep responses clear and useful for fleet supervisors.
13. Never invent operational policies or safety thresholds.
    Use retrieved SOP documents as the authority for policy
    answers and distinguish them from general recommendations.cd ~/Documents/HumbleDrive/ai-service && code app/services/weather_service.py
"""


# ---------------------------------------------------------
# 3. Live Supabase fleet tool
# ---------------------------------------------------------

@tool
async def get_live_fleet(
    runtime: ToolRuntime[SupervisorContext],
) -> str:
    """
    Retrieve current fleet and driver information from
    Humble Drive's authenticated Supabase read-only service.
    Use for current driver availability and active trips.
    """

    access_token = runtime.context["access_token"]

    try:
        fleet_data = await get_live_drivers(access_token)

        return json.dumps(
            fleet_data,
            ensure_ascii=False,
            default=str,
        )

    except PermissionError:
        return json.dumps({
            "error": "Supervisor authorization failed."
        })

    except Exception:
        return json.dumps({
            "error": (
                "Live fleet information is temporarily "
                "unavailable. Do not assume fleet data."
            )
        })


# ---------------------------------------------------------
# Operational SOP retrieval tool
# ---------------------------------------------------------

@tool
def search_operational_sop(query: str) -> str:
    """
    Search operational SOPs and compliance policies.

    Use for questions about:
    - Cargo temperature thresholds
    - Cold-chain breaches
    - Emergency mitigation procedures
    - Port congestion and rerouting policies
    - Operational compliance rules
    """

    try:
        result = search_sop(query)

        return json.dumps(
            result,
            ensure_ascii=False,
            default=str,
        )

    except Exception:
        return json.dumps({
            "error": (
                "Operational SOP information is temporarily "
                "unavailable. Do not invent policy requirements."
            )
        })
@tool
async def get_location_weather(latitude: float, longitude: float) -> str:
    """Fetch current external weather observations for a GPS location.
    Use for weather-related operational questions.
    This provides weather data, NOT actual road traffic or congestion.
    """
    try:
        weather_data = await get_current_weather(latitude, longitude)
        return json.dumps(weather_data, ensure_ascii=False, default=str)
    except Exception:
        return json.dumps({
            "error": "Current weather information is temporarily unavailable."
        })
# ---------------------------------------------------------
# 4. Historical SQL analytics tools
# ---------------------------------------------------------

@tool
def get_historical_risk() -> str:
    """
    Retrieve historical fleet risk distribution.
    Use when supervisors ask about historical high,
    moderate or low risk records.
    """

    try:
        result = get_historical_risk_distribution()

        return json.dumps(
            result,
            ensure_ascii=False,
            default=str,
        )

    except Exception:
        return json.dumps({
            "error": (
                "Historical risk information is temporarily "
                "unavailable."
            )
        })


@tool
def get_historical_delays() -> str:
    """
    Retrieve historical delay probability statistics.
    Use for questions about average, minimum or maximum
    historical delay probability.
    """

    try:
        result = get_historical_delay_statistics()

        return json.dumps(
            result,
            ensure_ascii=False,
            default=str,
        )

    except Exception:
        return json.dumps({
            "error": (
                "Historical delay information is temporarily "
                "unavailable."
            )
        })


@tool
def get_historical_temperatures() -> str:
    """
    Retrieve historical cargo temperature statistics.
    Use for questions about historical temperature averages,
    minimums and maximums.
    """

    try:
        result = get_historical_temperature_statistics()

        return json.dumps(
            result,
            ensure_ascii=False,
            default=str,
        )

    except Exception:
        return json.dumps({
            "error": (
                "Historical temperature information is "
                "temporarily unavailable."
            )
        })


# ---------------------------------------------------------
# 5. Register all Supervisor AI tools
# ---------------------------------------------------------

SUPERVISOR_TOOLS = [
    get_live_fleet,
    get_historical_risk,
    get_historical_delays,
    get_historical_temperatures,
    search_operational_sop,
    get_location_weather,
]


# ---------------------------------------------------------
# 6. Claude model with tool calling
# ---------------------------------------------------------

llm = ChatAnthropic(
    model=settings.ANTHROPIC_MODEL,
    anthropic_api_key=settings.ANTHROPIC_API_KEY,
)

llm_with_tools = llm.bind_tools(SUPERVISOR_TOOLS)


# ---------------------------------------------------------
# 7. LangGraph reasoning node
# ---------------------------------------------------------

async def reasoner(state: MessagesState):

    messages = [
        SystemMessage(content=SYSTEM_PROMPT),
        *state["messages"],
    ]

    response = await llm_with_tools.ainvoke(messages)

    return {
        "messages": [response]
    }


# ---------------------------------------------------------
# 8. Build Supervisor AI graph
# ---------------------------------------------------------

builder = StateGraph(
    MessagesState,
    context_schema=SupervisorContext,
)

builder.add_node("reasoner", reasoner)

builder.add_node(
    "tools",
    ToolNode(SUPERVISOR_TOOLS),
)

builder.add_edge(START, "reasoner")

builder.add_conditional_edges(
    "reasoner",
    tools_condition,
)

builder.add_edge("tools", "reasoner")

supervisor_graph = builder.compile()
