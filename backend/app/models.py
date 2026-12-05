from __future__ import annotations

from sqlalchemy import BigInteger, Index, Integer, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base


class Word(Base):
    """A user's saved word. Mirrors the extension's SavedWord plus server bookkeeping."""

    __tablename__ = "words"
    __table_args__ = (
        UniqueConstraint("user_id", "word", name="uq_words_user_word"),
        Index("ix_words_user_rev", "user_id", "rev"),
    )

    pk: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    user_id: Mapped[str] = mapped_column(String(64), nullable=False)
    id: Mapped[str] = mapped_column(String(64), nullable=False)  # client UUID
    word: Mapped[str] = mapped_column(String(120), nullable=False)
    meaning: Mapped[str] = mapped_column(Text, nullable=False)
    part_of_speech: Mapped[str] = mapped_column(String(64), default="")
    phonetic: Mapped[str] = mapped_column(String(128), default="")
    example: Mapped[str] = mapped_column(Text, default="")
    source_title: Mapped[str] = mapped_column(Text, default="")
    source_url: Mapped[str] = mapped_column(Text, default="")
    context_sentence: Mapped[str] = mapped_column(Text, default="")
    # Client timestamps (ISO-8601 UTC strings); drive last-write-wins.
    created_at: Mapped[str] = mapped_column(String(40), nullable=False)
    updated_at: Mapped[str] = mapped_column(String(40), nullable=False)
    deleted_at: Mapped[str | None] = mapped_column(String(40), nullable=True)
    # Server-assigned, monotonically increasing per write: the sync cursor.
    rev: Mapped[int] = mapped_column(BigInteger, nullable=False)


class DefinitionCache(Base):
    __tablename__ = "definition_cache"

    word: Mapped[str] = mapped_column(String(120), primary_key=True)
    payload: Mapped[str] = mapped_column(Text, nullable=False)
    cached_at: Mapped[str] = mapped_column(String(40), nullable=False)
