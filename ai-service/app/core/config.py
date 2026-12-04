
from pydantic_settings import BaseSettings, SettingsConfigDict
from pathlib import Path


class Settings(BaseSettings):
    APP_NAME: str = "Humble Drive AI Assistant"
    APP_ENV: str = "development"

    # Comma-separated browser origins allowed to call this API.
    # Defaults cover Vite's dev server on its usual ports.
    CORS_ALLOWED_ORIGINS: str = "http://localhost:5173,http://localhost:5174"

    # Claude configuration
    ANTHROPIC_API_KEY: str = ""
    ANTHROPIC_MODEL: str = "claude-sonnet-5-5"

    # Supabase configuration
    SUPABASE_URL: str = ""
    SUPABASE_PUBLISHABLE_KEY: str = ""

    # Pinecone configuration
    PINECONE_API_KEY: str = ""
    PINECONE_INDEX_NAME: str = ""

    # MS SQL Server configuration
    SQL_SERVER_HOST: str = ""
    SQL_SERVER_PORT: int = 1433
    SQL_AGENT_USER: str = ""
    SQL_AGENT_PASSWORD: str = ""

    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[2] / ".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


settings = Settings()
