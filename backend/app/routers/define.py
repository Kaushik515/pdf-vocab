"""Server-side dictionary proxy with a shared cache (authenticated, so it isn't an open proxy)."""

from __future__ import annotations

import json
import logging
import re
from datetime import datetime, timezone
from typing import Annotated

import httpx
from fastapi import APIRouter, Depends, HTTPException, Path

from ..auth import CurrentUser
from ..config import Settings, get_settings
from ..deps import DbSession
from ..models import DefinitionCache
from ..schemas import MeaningEntry, WordDefinition

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["dictionary"])

_WORD_RE = re.compile(r"^[^\W\d_][\w'\-]{0,63}$", re.UNICODE)


def parse_dictionaryapi(raw: object, fallback: str) -> WordDefinition | None:
    if not isinstance(raw, list) or not raw:
        return None
    entry = raw[0]
    phonetic = entry.get("phonetic") or next(
        (p["text"] for p in entry.get("phonetics", []) if p.get("text")), ""
    )
    meanings: list[MeaningEntry] = []
    for m in entry.get("meanings", []):
        for d in m.get("definitions", [])[:2]:
            if d.get("definition"):
                meanings.append(MeaningEntry(partOfSpeech=m.get("partOfSpeech", ""),
                                             definition=d["definition"], example=d.get("example", "")))
            if len(meanings) >= 5:
                break
        if len(meanings) >= 5:
            break
    if not meanings:
        return None
    return WordDefinition(word=entry.get("word", fallback), phonetic=phonetic, meanings=meanings)


@router.get("/define/{word}", response_model=WordDefinition)
async def define_word(
    _user: CurrentUser,
    session: DbSession,
    settings: Annotated[Settings, Depends(get_settings)],
    word: str = Path(..., max_length=64),
) -> WordDefinition:
    cleaned = word.strip().lower()
    if not _WORD_RE.match(cleaned):
        raise HTTPException(400, "Invalid word")

    cached = session.get(DefinitionCache, cleaned)
    if cached:
        return WordDefinition(**json.loads(cached.payload))

    try:
        async with httpx.AsyncClient(timeout=settings.dictionary_timeout_s) as client:
            resp = await client.get(settings.dictionary_api_url.format(word=cleaned))
    except httpx.HTTPError as exc:
        log.warning("dictionary upstream error for %r: %s", cleaned, exc)
        raise HTTPException(502, "Upstream dictionary service unreachable") from exc

    if resp.status_code == 404:
        raise HTTPException(404, f"No definition found for '{cleaned}'")
    if resp.status_code != 200:
        raise HTTPException(502, "Upstream dictionary service error")

    result = parse_dictionaryapi(resp.json(), cleaned)
    if result is None:
        raise HTTPException(404, f"No definition found for '{cleaned}'")

    session.merge(DefinitionCache(word=cleaned, payload=result.model_dump_json(),
                                  cached_at=datetime.now(timezone.utc).isoformat()))
    session.commit()
    return result
