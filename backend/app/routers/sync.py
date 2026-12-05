"""Delta sync: push local changes, pull everything changed since the cursor.

Conflict rule: last-write-wins on the client `updated_at`, keyed by (user, word).
Deletes are tombstones (`deleted_at`), so they propagate like any other change.
"""

from __future__ import annotations

import logging

from fastapi import APIRouter
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from ..auth import CurrentUser
from ..deps import DbSession
from ..models import Word
from ..schemas import MAX_PULL_PER_RESPONSE, SavedWord, SyncRequest, SyncResponse

log = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v1", tags=["sync"])

_FIELDS = (
    "meaning", "part_of_speech", "phonetic", "example", "source_title",
    "source_url", "context_sentence", "created_at", "updated_at", "deleted_at",
)


def _next_rev(session: Session) -> int:
    # Global counter derived inside the write transaction. SQLite serialises
    # writers, so this is safe there; on Postgres switch to a SEQUENCE before
    # running multiple concurrent API workers.
    return (session.scalar(select(func.max(Word.rev))) or 0) + 1


@router.post("/sync", response_model=SyncResponse)
def sync(body: SyncRequest, user: CurrentUser, session: DbSession) -> SyncResponse:
    applied = 0
    with session.begin():
        rev = _next_rev(session)
        for change in body.changes:
            existing = session.scalar(
                select(Word).where(Word.user_id == user, Word.word == change.word)
            )
            if existing is None:
                session.add(Word(user_id=user, id=change.id, word=change.word, rev=rev,
                                 **{f: getattr(change, f) for f in _FIELDS}))
            elif change.updated_at > existing.updated_at:
                # Keep the server's id so all devices converge on one id per word.
                for f in _FIELDS:
                    setattr(existing, f, getattr(change, f))
                existing.rev = rev
            else:
                continue  # stale or duplicate write: server copy wins
            applied += 1
            rev += 1

    cursor = body.cursor or 0
    rows = session.scalars(
        select(Word)
        .where(Word.user_id == user, Word.rev > cursor)
        .order_by(Word.rev)
        .limit(MAX_PULL_PER_RESPONSE + 1)
    ).all()
    has_more = len(rows) > MAX_PULL_PER_RESPONSE
    rows = rows[:MAX_PULL_PER_RESPONSE]
    new_cursor = rows[-1].rev if rows else cursor

    log.info("sync user=%s pushed=%d applied=%d pulled=%d has_more=%s",
             user, len(body.changes), applied, len(rows), has_more)
    return SyncResponse(
        cursor=new_cursor,
        changes=[SavedWord.model_validate(r) for r in rows],
        has_more=has_more,
    )
