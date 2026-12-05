"""Read-only vocabulary endpoints (writes go through /sync)."""

from __future__ import annotations

import csv
import io
import json
from typing import Literal

from fastapi import APIRouter, Query
from fastapi.responses import Response
from sqlalchemy import or_, select
from sqlalchemy.orm import Session

from ..auth import CurrentUser
from ..deps import DbSession
from ..models import Word
from ..schemas import SavedWord

router = APIRouter(prefix="/api/v1/vocab", tags=["vocab"])


def _active_words(session: Session, user: str, q: str = "", limit: int = 1000, offset: int = 0) -> list[Word]:
    stmt = select(Word).where(Word.user_id == user, Word.deleted_at.is_(None))
    if q.strip():
        like = f"%{q.strip()}%"
        stmt = stmt.where(or_(Word.word.ilike(like), Word.meaning.ilike(like), Word.source_title.ilike(like)))
    stmt = stmt.order_by(Word.updated_at.desc()).limit(limit).offset(offset)
    return list(session.scalars(stmt).all())


@router.get("", response_model=list[SavedWord])
def list_vocab(
    user: CurrentUser,
    session: DbSession,
    q: str = Query("", max_length=120, description="Optional search filter"),
    limit: int = Query(100, ge=1, le=1000),
    offset: int = Query(0, ge=0),
) -> list[SavedWord]:
    return [SavedWord.model_validate(w) for w in _active_words(session, user, q, limit, offset)]


@router.get("/export")
def export_vocab(
    user: CurrentUser,
    session: DbSession,
    format: Literal["md", "csv", "json"] = "md",
) -> Response:
    # Fixed v1 bug: export previously called the route function directly and
    # crashed on the un-resolved Query() default.
    words = [SavedWord.model_validate(w) for w in _active_words(session, user, limit=100_000)]

    if format == "json":
        content = json.dumps([w.model_dump(exclude={"deleted_at"}) for w in words], indent=2, ensure_ascii=False)
        media = "application/json"
    elif format == "csv":
        buf = io.StringIO()
        writer = csv.writer(buf)
        cols = ["word", "part_of_speech", "phonetic", "meaning", "example", "source_title", "updated_at"]
        writer.writerow(cols)
        for w in words:
            # Prefix formula-like cells so spreadsheet apps don't execute them.
            writer.writerow([("'" + v) if v[:1] in "=+-@" and v else v for v in (getattr(w, c) for c in cols)])
        content, media = buf.getvalue(), "text/csv"
    else:
        lines = ["# PDF Vocabulary List", ""]
        for w in words:
            meta = " ".join(filter(None, [f"_{w.part_of_speech}_" if w.part_of_speech else "", w.phonetic]))
            lines.append(f"## {w.word}" + (f" ({meta})" if meta else ""))
            lines.append(f"- **Meaning:** {w.meaning}")
            if w.example:
                lines.append(f"- **Example:** {w.example}")
            if w.source_title:
                lines.append(f"- **Source:** {w.source_title}")
            lines.append("")
        content, media = "\n".join(lines), "text/markdown"

    return Response(
        content=content,
        media_type=f"{media}; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="pdf-vocab.{format}"'},
    )
