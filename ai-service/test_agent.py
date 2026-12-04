"""Manual smoke test: ask the supervisor agent one general question.

Run from ai-service/ with a filled-in .env:
    .venv/bin/python test_agent.py

The question needs no tools, so the placeholder context below is never
used. Questions about live fleet data need a real supervisor access token.
"""

import asyncio

from langchain_core.messages import HumanMessage

from app.agents.supervisor_agent import supervisor_graph


async def main() -> None:
    question = "What is a fleet management system?"

    result = await supervisor_graph.ainvoke(
        {"messages": [HumanMessage(content=question)]},
        context={"user_id": "smoke-test", "access_token": ""},
    )

    answer = result["messages"][-1].content
    if isinstance(answer, list):
        answer = "\n".join(
            block["text"]
            for block in answer
            if isinstance(block, dict) and block.get("type") == "text"
        )

    print("\nQuestion:", question)
    print("\nClaude's answer:", answer)


if __name__ == "__main__":
    asyncio.run(main())
