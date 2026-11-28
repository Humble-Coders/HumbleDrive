
from pydantic_settings import BaseSettings, SettingsConfigDict
from pathlib import Path


class Settings(BaseSettings):
    APP_NAME: str = "Humble Drive AI Assistant"
    APP_ENV: str = "development"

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
nkaushal@Aaryans-MacBook-Air-2 HumbleDrive % cd ~/Documents/HumbleDrive/ai-service && .venv/bin/python -c "from app.core.config import settings; print('Host:', bool(settings.SQL_SERVER_HOST)); print('Port:', settings.SQL_SERVER_PORT); print('Agent user:', bool(settings.SQL_AGENT_USER)); print('Agent password:', bool(settings.SQL_AGENT_PASSWORD))"
Host: True
Port: 1433
Agent user: True
Agent password: True
aaryankaushal@Aaryans-MacBook-Air-2 ai-service %
