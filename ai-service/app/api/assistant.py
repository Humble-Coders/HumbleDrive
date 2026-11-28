
from fastapi import APIRouter, Depends
from pydantic import BaseModel

from langchain_core.messages import HumanMessage

from app.core.auth import require_supervisor
from app.agents.supervisor_agent import supervisor_graph


router = APIRouter(
    prefix="/assistant",
    tags=["Supervisor AI Assistant"],
)


class AskRequest(BaseModel):
    question: str


class AskResponse(BaseModel):
    question: str
    answer: str


@router.post("/ask", response_model=AskResponse)
async def ask_assistant(
    request: AskRequest,
    supervisor=Depends(require_supervisor),
):
    result = await supervisor_graph.ainvoke(
        {
            "messages": [
                HumanMessage(content=request.question)
            ]
        },
        context={
            "user_id": supervisor["user_id"],
            "access_token": supervisor["access_token"],
        },
    )

    final_message = result["messages"][-1]

    answer = final_message.content

    if isinstance(answer, list):
        answer = "\n".join(
            block["text"]
            for block in answer
            if isinstance(block, dict)
            and block.get("type") == "text"
        )

    return AskResponse(
        question=request.question,
        answer=answer,
    )
