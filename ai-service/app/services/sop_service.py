
from functools import lru_cache

from langchain_huggingface import HuggingFaceEmbeddings
from langchain_pinecone import PineconeVectorStore

from app.core.config import settings



@lru_cache(maxsize=1)
def get_sop_retriever():
    """
    Initialize and cache the Pinecone SOP retriever.
    """

    if not settings.PINECONE_API_KEY:
        raise RuntimeError("Pinecone API key is not configured.")

    if not settings.PINECONE_INDEX_NAME:
        raise RuntimeError("Pinecone index name is not configured.")

    embeddings = HuggingFaceEmbeddings(
        model_name="BAAI/bge-m3",
        model_kwargs={"device": "cpu"},
    )

    vector_store = PineconeVectorStore(
        index_name=settings.PINECONE_INDEX_NAME,
        embedding=embeddings,
        pinecone_api_key=settings.PINECONE_API_KEY,
    )

    return vector_store.as_retriever(
        search_kwargs={"k": 2}
    )

zsh: no such file or directory: c.venv/bin/python
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service %
zsh: command not found: aaryankaushal@Aaryans-MacBook-Air-2
zsh: command not found: aaryankaushal@Aaryans-MacBook-Air-2
zsh: command not found: aaryankaushal@Aaryans-MacBook-Air-2
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service %
zsh: command not found: aaryankaushal@Aaryans-MacBook-Air-2
zsh: command not found: aaryankaushal@Aaryans-MacBook-Air-2
zsh: command not found: aaryankaushal@Aaryans-MacBook-Air-2
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -m py_compile app/services/sop_service.py
aaryankaushal@Aaryans-MacBook-Air-2 ai-service % .venv/bin/python -c "from app.services.sop_service import search_sop; import json; result = search_sop('What are the temperature rules for fresh perishables?'); print(json.dumps(result, indent=2, ensure_ascii=False))"
W1112 20:07:06.108000 56633 torch/distributed/elastic/multiprocessing/redirects.py:35] NOTE: Redirects are currently not supported in MacOs.
Warning: You are sending unauthenticated requests to the HF Hub. Please set a HF_TOKEN to enable higher rate limits and faster downloads.
Loading weights: 100%|██████████████████████████████████████████████████████████████████████████████████████████████████████████████████████████████████████████████| 391/391 [00:00<00:00, 47307.82it/s]
{
  "source": "pinecone_sop",
  "results": [
    {
      "content": "All refrigerated fleets must maintain strict IoT temperature compliance to prevent cargo spoilage.\n* **Fresh Perishables:** IoT temperature must remain between 0.0°C and 4.0°C.\n* **Critical Breach:** If `IOT_TEMP_VAL_C` exceeds **4.0°C**, an immediate cold-chain breach is declared.\n* **Mitigation Protocol:** The dispatcher must immediately contact the driver to restart the auxiliary cooling unit. If ETA delay is greater than 1 hour, divert the vehicle to the nearest emergency cold-storage facility.",
      "source": "Cold_Chain_Incident_SOP_v2.md",
      "format": "MD"
    },
    {
      "content": "Port congestion heavily impacts SLA compliance.\n* **Port of Long Beach / LA:** If port congestion level (`PRT_CNG_LVL`) exceeds a severity index of **7.0**, standard routing is suspended.\n* **Mitigation Protocol:** Do not hold freight at the port. Divert all active shipments to the **Inland Empire Overflow Depot (San Bernardino)** for cross-docking.",
      "source": "Cold_Chain_Incident_SOP_v2.md",
      "format": "MD"
    }
  ],
  "result_count": 2
}
aaryankaushal@Aaryans-MacBook-Air-2 ai-service %


def search_sop(query: str) -> dict:
    """
    Retrieve relevant operational SOP documents from Pinecone.
    """

    if not query.strip():
        raise ValueError("SOP search query cannot be empty.")

    retriever = get_sop_retriever()
    matched_docs = retriever.invoke(query)

    results = []

    for doc in matched_docs:
        results.append({
            "content": doc.page_content,
            "source": doc.metadata.get(
                "source_file", "Unknown SOP"
            ),
            "format": doc.metadata.get(
                "file_format", "Unknown"
            ),
        })

    return {
        "source": "pinecone_sop",
        "results": results,
        "result_count": len(results),
    }
