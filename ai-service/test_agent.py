from app.agents.supervisor_agent import supervisor_graph


result = supervisor_graph.invoke({
    "question": "What is a fleet management system?",
    "answer": ""
})

print("\nQuestion:", result["question"])
print("\nClaude's Answer:", result["answer"])