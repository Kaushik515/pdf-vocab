"""PDF Vocab sync API.

Optional companion service for the extension: multi-device sync and a shared
dictionary cache. The extension is fully usable without it.

Run:  uvicorn app.main:app --port 8000   (from the backend/ folder)
"""

from __future__ import annotations

import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from .config import Settings, get_settings
from .db import Database
from .routers import define, sync, vocab

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("pdfvocab")


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if not settings.token_map():
            # Fail closed: without tokens every request would be rejected anyway,
            # and silently running unauthenticated is worse.
            raise RuntimeError(
                "No API tokens configured. Set PDFVOCAB_API_TOKENS='<token>:<user_id>' "
                "(see backend/.env.example)."
            )
        app.state.db = Database(settings.database_url)
        app.state.db.create_all()
        log.info("PDF Vocab API ready (db=%s, users=%d)",
                 settings.database_url.split("@")[-1], len(set(settings.token_map().values())))
        yield
        app.state.db.engine.dispose()

    app = FastAPI(
        title="PDF Vocab Sync API",
        version="2.0.0",
        description="Optional sync and dictionary service for the PDF Vocab extension.",
        lifespan=lifespan,
    )
    app.dependency_overrides[get_settings] = lambda: settings
    app.add_middleware(
        CORSMiddleware,
        allow_origin_regex=settings.cors_origin_regex,
        allow_credentials=False,
        allow_methods=["GET", "POST"],
        allow_headers=["Authorization", "Content-Type"],
    )

    @app.get("/health", tags=["meta"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    app.include_router(sync.router)
    app.include_router(vocab.router)
    app.include_router(define.router)
    return app


app = create_app()
