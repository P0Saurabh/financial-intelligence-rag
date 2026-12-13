"""FastAPI application factory."""

from __future__ import annotations

import uuid

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app import __version__
from app.agents.workflow import ResearchWorkflow
from app.api.routes import router
from app.core.config import Settings, get_settings
from app.core.logging import configure_logging
from app.ingestion.store import MetadataStore
from app.llm.ollama import OllamaClient


def create_app(settings: Settings | None = None, db_path: str | None = None) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(cfg.log_level)

    app = FastAPI(
        title="Evidence-Verified Financial Intelligence RAG",
        version=__version__,
        description=(
            "Local-first financial research assistant with provenance-preserving retrieval, "
            "deterministic Decimal calculations, and bounded verification."
        ),
    )

    store = MetadataStore(db_path or cfg.sqlite_path)
    ollama = OllamaClient(
        base_url=cfg.ollama_base_url,
        model=cfg.ollama_model,
        timeout_seconds=cfg.request_timeout_seconds,
    )
    workflow = ResearchWorkflow(
        store=store,
        max_retries=cfg.max_retrieval_retries,
        max_subqueries=cfg.max_subqueries,
        ollama_client=ollama,
    )

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    app.state.store = store
    app.state.workflow = workflow

    @app.middleware("http")
    async def attach_request_id(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID", f"req_{uuid.uuid4().hex[:10]}")
        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        return response

    app.include_router(router)
    return app


app = create_app()
