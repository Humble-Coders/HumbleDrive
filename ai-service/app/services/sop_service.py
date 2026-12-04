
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
