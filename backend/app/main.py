"""FastAPI application factory."""

from __future__ import annotations

import asyncio
import sqlite3
import uuid
from pathlib import Path
from threading import BoundedSemaphore, Lock

from fastapi import FastAPI, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import __version__
from app.agents.workflow import ResearchWorkflow
from app.api.routes import router
from app.core.accounts import AccountStore
from app.core.config import Settings, get_settings
from app.core.logging import configure_logging
from app.core.security import (
    SlidingWindowRateLimiter,
    apply_security_headers,
    check_api_key,
)
from app.ingestion.store import MetadataStore
from app.llm.ollama import OllamaClient


def create_app(settings: Settings | None = None, db_path: str | None = None) -> FastAPI:
    cfg = settings or get_settings()
    configure_logging(cfg.log_level)
    if cfg.app_env.lower() == "production":
        if not cfg.omnifex_api_key and not cfg.public_readonly_demo and not cfg.saas_mode:
            raise RuntimeError(
                "Production requires OMNIFEX_API_KEY or explicit PUBLIC_READONLY_DEMO=true."
            )
        if cfg.omnifex_api_key and len(cfg.omnifex_api_key) < 32:
            raise RuntimeError("Production API key must have at least 32 characters.")
        if cfg.enable_admin_endpoints and (
            len(cfg.omnifex_admin_key) < 32 or cfg.omnifex_admin_key == cfg.omnifex_api_key
        ):
            raise RuntimeError(
                "Production operator endpoints require a separate admin key of at least 32 characters."
            )
    if cfg.public_readonly_demo and cfg.enable_admin_endpoints:
        raise RuntimeError("Disable admin endpoints for a public demo.")

    if cfg.saas_mode and (cfg.public_readonly_demo or not cfg.omnifex_admin_key
                          or not cfg.enable_admin_endpoints or cfg.enable_dense
                          or cfg.enable_langgraph or cfg.enable_cross_encoder):
        raise RuntimeError("SaaS requires a separate operator key, enabled operator access and tenant-local BM25; disable public demo and optional global retrieval engines.")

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
        ollama_client=None if cfg.public_readonly_demo else ollama,
        persist_runs=not cfg.public_readonly_demo,
    )

    app.state.query_slots = BoundedSemaphore(2)
    app.state.parse_slots = asyncio.Semaphore(2)
    app.state.account_workflows = {}
    app.state.workflow_lock = Lock()
    app.state.settings = cfg
    app.state.accounts = AccountStore(cfg.saas_data_dir) if cfg.saas_mode else None
    app.state.seed = None
    if cfg.saas_mode and cfg.saas_seed_db:
        seed_path = cfg.saas_seed_db.resolve()
        if not seed_path.is_file() or seed_path == cfg.sqlite_path.resolve() or seed_path == Path(store.db_path).resolve() or seed_path.is_relative_to(cfg.saas_data_dir.resolve()):
            raise RuntimeError("SAAS_SEED_DB must be a separate curated public-only export, not a private or workspace database.")
        app.state.seed = MetadataStore(seed_path)
    if cfg.enable_dense:
        from app.retrieval.dense import DenseRetriever

        workflow.dense = DenseRetriever(
            cfg.embedding_model,
            cfg.qdrant_path,
            cfg.qdrant_collection,
            cfg.device,
            store=store,
            remote_url=cfg.qdrant_url if cfg.qdrant_mode == "remote" else None,
        )
    if cfg.enable_cross_encoder:
        from app.reranking.reranker import CrossEncoderReranker

        workflow.reranker = CrossEncoderReranker(cfg.reranker_model, cfg.device)
    if cfg.enable_langgraph:
        from app.agents.langgraph_workflow import build_langgraph_app

        workflow.graph = build_langgraph_app(store, workflow=workflow)

    limiter = SlidingWindowRateLimiter(max_requests=cfg.rate_limit_per_minute)
    app.state.store = store
    app.state.workflow = workflow

    @app.middleware("http")
    async def security_and_request_id(request: Request, call_next):
        request_id = request.headers.get("X-Request-ID", f"req_{uuid.uuid4().hex[:10]}")

        # Count every request, including ones that fail authentication, so keys cannot be guessed
        # without limit. The health check, CORS preflight and the web page's own files are exempt.
        page_file = cfg.static_dir and request.method in {"GET", "HEAD"} and not request.url.path.startswith("/api/")
        if request.url.path != "/api/health" and request.method != "OPTIONS" and not page_file:
            client_ip = request.client.host if request.client else "unknown"
            allowed, retry_after = limiter.allow(client_ip)
            if not allowed:
                resp = JSONResponse(
                    status_code=429,
                    content={"detail": "Rate limit exceeded. Please retry shortly."},
                    headers={"Retry-After": str(retry_after), "X-Request-ID": request_id},
                )
                apply_security_headers(resp, request.url.path)
                return resp

        # Reject oversized requests before multipart parsing, including a bounded overhead.
        if request.url.path == "/api/documents/upload" and request.method == "POST":
            length = request.headers.get("content-length")
            if (
                length is None
                or not length.isdecimal()
                or int(length) > cfg.max_upload_bytes + 65536
            ):
                resp = JSONResponse(
                    status_code=413, content={"detail": "Upload requires a bounded Content-Length."}
                )
                apply_security_headers(resp, request.url.path)
                return resp
        # Optional API key check (active when OMNIFEX_API_KEY is configured)
        # Operator credentials never travel through the customer workspace key.
        import secrets

        admin = request.headers.get("X-Admin-Key", "")
        is_operator = bool(cfg.omnifex_admin_key) and secrets.compare_digest(
            admin.encode(), cfg.omnifex_admin_key.encode()
        )
        request.state.account = None
        request.state.operator = is_operator
        if cfg.saas_mode:
            from starlette.concurrency import run_in_threadpool

            token = request.headers.get("Authorization", "").removeprefix("Bearer ")
            if not is_operator and request.headers.get("Authorization", "").startswith("Bearer "):
                request.state.account = await run_in_threadpool(app.state.accounts.authenticate, token)
            public = request.url.path in {"/api/health", "/api/auth/login", "/docs", "/openapi.json", "/redoc"}
            auth_error = None if (is_operator or request.state.account or public or request.method == "OPTIONS") else JSONResponse(status_code=401, content={"detail": "Sign in to your workspace."})
        else:
            auth_error = None if is_operator else check_api_key(request, cfg.omnifex_api_key)
        if auth_error is not None:
            auth_error.headers["X-Request-ID"] = request_id
            apply_security_headers(auth_error, request.url.path)
            return auth_error

        response = await call_next(request)
        response.headers["X-Request-ID"] = request_id
        apply_security_headers(response, request.url.path)
        return response

    @app.exception_handler(RequestValidationError)
    async def invalid_request(request: Request, exc: RequestValidationError):
        try:
            return await request_validation_exception_handler(request, exc)
        except ValueError:
            # The rejected input itself cannot be written as JSON (NaN or broken Unicode).
            detail = [{key: e[key] for key in ("type", "loc", "msg")} for e in exc.errors()]
            return JSONResponse(status_code=422, content={"detail": detail})

    @app.exception_handler(sqlite3.OperationalError)
    async def database_error(request: Request, exc: sqlite3.OperationalError):
        if "locked" not in str(exc) and "busy" not in str(exc):
            raise exc
        return JSONResponse(
            status_code=503,
            content={"detail": "The database is busy. Please retry shortly."},
            headers={"Retry-After": "5"},
        )

    # CORS must wrap auth and body-limit middleware, so rejected cross-origin requests
    # still return meaningful HTTP errors and upload preflights succeed.
    app.add_middleware(
        CORSMiddleware,
        allow_origins=[origin.strip() for origin in cfg.cors_origins.split(",") if origin.strip()],
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
    )
    app.include_router(router)
    if cfg.static_dir:
        # Mounted last, so it only answers paths the API does not. It refuses to start without the files.
        app.mount("/", StaticFiles(directory=cfg.static_dir, html=True), name="site")
    return app


app = create_app()
