"""Runtime configuration, read from environment variables (or backend/.env)."""

from __future__ import annotations

from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_prefix="PDFVOCAB_", env_file=".env", extra="ignore")

    # SQLite for local/self-hosted use; swap for Postgres in production, e.g.
    # postgresql+psycopg://user:pass@host/db (install psycopg[binary]).
    database_url: str = "sqlite:///./data/vocab.db"

    # Comma-separated "token:user_id" pairs, e.g. "s3cret:alice,0ther:bob".
    # Interim auth until real accounts (OAuth/JWT) are added; tokens map
    # requests to a user so every row is already scoped per user.
    api_tokens: str = Field(default="", repr=False)

    # Only browser-extension origins may call the API from a browser. Ordinary
    # websites can't, so a malicious page can't read or wipe a user's vocab.
    cors_origin_regex: str = r"^(chrome-extension|moz-extension|extension)://[a-zA-Z0-9\-]+$"

    dictionary_api_url: str = "https://api.dictionaryapi.dev/api/v2/entries/en/{word}"
    dictionary_timeout_s: float = 8.0

    def token_map(self) -> dict[str, str]:
        pairs: dict[str, str] = {}
        for item in self.api_tokens.split(","):
            item = item.strip()
            if not item:
                continue
            token, _, user = item.partition(":")
            if token and user:
                pairs[token] = user
        return pairs


@lru_cache
def get_settings() -> Settings:
    return Settings()
