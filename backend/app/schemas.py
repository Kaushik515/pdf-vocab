from __future__ import annotations

from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field, field_validator

MAX_CHANGES_PER_REQUEST = 500  # keep in sync with PUSH_BATCH in extension/lib/sync.ts
MAX_PULL_PER_RESPONSE = 500


def _iso(v: str) -> str:
    # Validate, but keep the client's exact string so equality checks stay stable.
    datetime.fromisoformat(v.replace("Z", "+00:00"))
    return v


class SavedWord(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str = Field(..., min_length=1, max_length=64)
    word: str = Field(..., min_length=1, max_length=120)
    meaning: str = Field(..., min_length=1, max_length=4000)
    part_of_speech: str = Field("", max_length=64)
    phonetic: str = Field("", max_length=128)
    example: str = Field("", max_length=4000)
    source_title: str = Field("", max_length=1000)
    source_url: str = Field("", max_length=2000)
    context_sentence: str = Field("", max_length=4000)
    created_at: str
    updated_at: str
    deleted_at: str | None = None

    @field_validator("word")
    @classmethod
    def _norm_word(cls, v: str) -> str:
        v = v.strip().lower()
        if not v:
            raise ValueError("word must not be blank")
        return v

    @field_validator("created_at", "updated_at")
    @classmethod
    def _ts(cls, v: str) -> str:
        return _iso(v)

    @field_validator("deleted_at")
    @classmethod
    def _ts_opt(cls, v: str | None) -> str | None:
        return _iso(v) if v else None


class SyncRequest(BaseModel):
    cursor: int | None = Field(None, ge=0)
    changes: list[SavedWord] = Field(default_factory=list, max_length=MAX_CHANGES_PER_REQUEST)


class SyncResponse(BaseModel):
    cursor: int
    changes: list[SavedWord]
    has_more: bool


class MeaningEntry(BaseModel):
    partOfSpeech: str = ""
    definition: str
    example: str = ""


class WordDefinition(BaseModel):
    word: str
    phonetic: str = ""
    meanings: list[MeaningEntry] = Field(default_factory=list)
    source: str = "dictionaryapi.dev"
