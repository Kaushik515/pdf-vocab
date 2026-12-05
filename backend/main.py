"""FastAPI backend for PDF Vocab extension.

Provides word definition lookup (cached locally) and persistent vocabulary
storage in both SQLite and a human-readable Markdown/JSON export file.
"""

from __future__ import annotations

import csv
import io
import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Iterator, Literal

import httpx
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel, Field

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = BASE_DIR / "data"
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "vocab.db"
VOCAB_JSON_PATH = DATA_DIR / "vocab_list.json"

DICTIONARY_API_URL = "https://api.dictionaryapi.dev/api/v2/entries/en/{word}"

app = FastAPI(
    title="PDF Vocab API",
    description="Dictionary lookup and vocabulary persistence backend for the PDF Vocab Edge extension.",
    version="1.0.0",
)

# Allow requests from browser extensions (chrome-extension://, extension://) and local dev
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)


class MeaningEntry(BaseModel):
    partOfSpeech: str = ""
    definition: str
    example: str = ""


class WordDefinition(BaseModel):
    word: str
    phonetic: str = ""
    meanings: list[MeaningEntry] = Field(default_factory=list)
    source: str = "dictionaryapi"


class SavedWordCreate(BaseModel):
    word: str = Field(..., min_length=1, max_length=120)
    meaning: str = Field(..., min_length=1)
    part_of_speech: str = ""
    phonetic: str = ""
    example: str = ""
    source_title: str = ""
    source_url: str = ""
    context_sentence: str = ""


class SavedWord(SavedWordCreate):
    id: int
    created_at: str
    updated_at: str


@contextmanager
def get_db() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS vocab (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                word TEXT NOT NULL UNIQUE COLLATE NOCASE,
                meaning TEXT NOT NULL,
                part_of_speech TEXT DEFAULT '',
                phonetic TEXT DEFAULT '',
                example TEXT DEFAULT '',
                source_title TEXT DEFAULT '',
                source_url TEXT DEFAULT '',
                context_sentence TEXT DEFAULT '',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            )
            """
        )
        conn.execute(
            """
            CREATE TABLE IF NOT EXISTS definition_cache (
                word TEXT PRIMARY KEY COLLATE NOCASE,
                payload TEXT NOT NULL,
                cached_at TEXT NOT NULL
            )
            """
        )
        conn.commit()


def sync_json_file() -> None:
    """Write all saved vocabulary words to a standalone JSON file for easy inspection."""
    with get_db() as conn:
        rows = conn.execute(
            "SELECT * FROM vocab ORDER BY updated_at DESC"
        ).fetchall()
        data = [dict(row) for row in rows]
    VOCAB_JSON_PATH.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


@app.on_event("startup")
def on_startup() -> None:
    init_db()
    if not VOCAB_JSON_PATH.exists():
        sync_json_file()


@app.get("/health")
def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/define/{word}", response_model=WordDefinition)
async def define_word(word: str) -> WordDefinition:
    cleaned = word.strip().lower()
    if not cleaned:
        raise HTTPException(status_code=400, detail="Word must not be empty")

    with get_db() as conn:
        cached = conn.execute(
            "SELECT payload FROM definition_cache WHERE word = ?", (cleaned,)
        ).fetchone()
        if cached:
            return WordDefinition(**json.loads(cached["payload"]))

    async with httpx.AsyncClient(timeout=8.0) as client:
        resp = await client.get(DICTIONARY_API_URL.format(word=cleaned))

    if resp.status_code == 404:
        raise HTTPException(status_code=404, detail=f"No definition found for '{cleaned}'")
    if resp.status_code != 200:
        raise HTTPException(status_code=502, detail="Upstream dictionary service error")

    raw = resp.json()
    entry = raw[0] if isinstance(raw, list) and raw else {}
    phonetic = entry.get("phonetic") or ""
    if not phonetic:
        for p in entry.get("phonetics", []):
            if p.get("text"):
                phonetic = p["text"]
                break

    meanings: list[MeaningEntry] = []
    for m in entry.get("meanings", []):
        pos = m.get("partOfSpeech", "")
        for d in m.get("definitions", [])[:2]:
            meanings.append(
                MeaningEntry(
                    partOfSpeech=pos,
                    definition=d.get("definition", ""),
                    example=d.get("example", ""),
                )
            )
            if len(meanings) >= 5:
                break
        if len(meanings) >= 5:
            break

    result = WordDefinition(
        word=entry.get("word", cleaned),
        phonetic=phonetic,
        meanings=meanings,
        source="dictionaryapi",
    )

    with get_db() as conn:
        conn.execute(
            "INSERT OR REPLACE INTO definition_cache (word, payload, cached_at) VALUES (?, ?, ?)",
            (cleaned, result.model_dump_json(), datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()

    return result


@app.get("/api/vocab", response_model=list[SavedWord])
def list_vocab(q: str = Query(default="", description="Optional search filter")) -> list[SavedWord]:
    with get_db() as conn:
        if q.strip():
            like = f"%{q.strip()}%"
            rows = conn.execute(
                """
                SELECT * FROM vocab
                WHERE word LIKE ? OR meaning LIKE ? OR source_title LIKE ?
                ORDER BY updated_at DESC
                """,
                (like, like, like),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT * FROM vocab ORDER BY updated_at DESC"
            ).fetchall()
        return [SavedWord(**dict(r)) for r in rows]


@app.post("/api/vocab", response_model=SavedWord)
def save_word(payload: SavedWordCreate) -> SavedWord:
    now = datetime.now(timezone.utc).isoformat()
    cleaned_word = payload.word.strip().lower()
    with get_db() as conn:
        existing = conn.execute(
            "SELECT id, created_at FROM vocab WHERE word = ?", (cleaned_word,)
        ).fetchone()
        if existing:
            conn.execute(
                """
                UPDATE vocab
                SET meaning = ?, part_of_speech = ?, phonetic = ?, example = ?,
                    source_title = ?, source_url = ?, context_sentence = ?, updated_at = ?
                WHERE id = ?
                """,
                (
                    payload.meaning.strip(),
                    payload.part_of_speech.strip(),
                    payload.phonetic.strip(),
                    payload.example.strip(),
                    payload.source_title.strip(),
                    payload.source_url.strip(),
                    payload.context_sentence.strip(),
                    now,
                    existing["id"],
                ),
            )
            word_id = existing["id"]
        else:
            cur = conn.execute(
                """
                INSERT INTO vocab (
                    word, meaning, part_of_speech, phonetic, example,
                    source_title, source_url, context_sentence, created_at, updated_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    cleaned_word,
                    payload.meaning.strip(),
                    payload.part_of_speech.strip(),
                    payload.phonetic.strip(),
                    payload.example.strip(),
                    payload.source_title.strip(),
                    payload.source_url.strip(),
                    payload.context_sentence.strip(),
                    now,
                    now,
                ),
            )
            word_id = cur.lastrowid
        conn.commit()
        row = conn.execute("SELECT * FROM vocab WHERE id = ?", (word_id,)).fetchone()

    sync_json_file()
    return SavedWord(**dict(row))


@app.delete("/api/vocab/{word}")
def delete_word(word: str) -> dict[str, bool]:
    cleaned = word.strip().lower()
    with get_db() as conn:
        cur = conn.execute("DELETE FROM vocab WHERE word = ?", (cleaned,))
        conn.commit()
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Word not found")
    sync_json_file()
    return {"deleted": True}


@app.get("/api/vocab/export", response_class=PlainTextResponse)
def export_vocab(format: Literal["md", "csv", "json"] = "md") -> PlainTextResponse:
    words = list_vocab()

    if format == "json":
        content = json.dumps([w.model_dump() for w in words], indent=2, ensure_ascii=False)
        return PlainTextResponse(
            content=content,
            media_type="application/json",
            headers={"Content-Disposition": 'attachment; filename="pdf-vocab.json"'},
        )

    if format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        writer.writerow(["word", "part_of_speech", "phonetic", "meaning", "example", "source_title", "updated_at"])
        for w in words:
            writer.writerow([w.word, w.part_of_speech, w.phonetic, w.meaning, w.example, w.source_title, w.updated_at])
        return PlainTextResponse(
            content=buf.getvalue(),
            media_type="text/csv",
            headers={"Content-Disposition": 'attachment; filename="pdf-vocab.csv"'},
        )

    lines = ["# PDF Vocabulary List", ""]
    for w in words:
        meta = " ".join(filter(None, [f"_{w.part_of_speech}_" if w.part_of_speech else "", w.phonetic]))
        header = f"## {w.word}" + (f" ({meta})" if meta else "")
        lines.append(header)
        lines.append(f"- **Meaning:** {w.meaning}")
        if w.example:
            lines.append(f"- **Example:** {w.example}")
        if w.source_title:
            lines.append(f"- **Source:** {w.source_title}")
        lines.append("")

    return PlainTextResponse(
        content="\n".join(lines),
        media_type="text/markdown",
        headers={"Content-Disposition": 'attachment; filename="pdf-vocab.md"'},
    )
