"""FastAPI endpoints matching `docs/architecture.md`."""

from __future__ import annotations

import json
import re
import secrets
import sqlite3
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from app import __version__
from app.agents.workflow import ResearchWorkflow
from app.calculators.financial import SCALE_MULTIPLIERS
from app.chunking.chunker import chunk_section_and_table_aware
from app.core.config import Settings
from app.ingestion.store import MetadataStore
from app.ingestion.validator import ValidationError, validate_ingest_url, validate_pdf_bytes
from app.parsing.fact_extractor import extract_facts_from_chunks
from app.parsing.pdf_parser import parse_pdf_file
from app.reasoning.companies import CompanyIndex
from app.reasoning.question import normalize_fiscal_year
from app.schemas.documents import (
    CompareRequest,
    CompareResponse,
    DocumentMetadata,
    EvaluationRunRequest,
    HealthResponse,
    IngestUrlRequest,
    ReportingBasis,
    ResearchQueryRequest,
    ResearchQueryResponse,
)

router = APIRouter(prefix="/api")
MAX_CACHED_WORKFLOWS = 16
QUERY_WAIT_SECONDS = 3
REVIEW_APPROVED = "human_reviewed:source_checked"
REVIEW_REJECTED = "regex_extracted:rejected"


def app_settings(request: Request) -> Settings:
    return request.app.state.settings


def require_admin(request: Request, settings: Settings = Depends(app_settings)) -> None:
    if not settings.enable_admin_endpoints:
        raise HTTPException(status_code=403, detail="Operator console is disabled.")
    if settings.omnifex_admin_key and not secrets.compare_digest(
        request.headers.get("X-Admin-Key", "").encode(), settings.omnifex_admin_key.encode()
    ):
        raise HTTPException(status_code=403, detail="Operator access key required.")


@router.get("/admin/overview", dependencies=[Depends(require_admin)])
def admin_overview(request: Request) -> dict[str, Any]:
    store = request.app.state.store
    settings = request.app.state.settings
    docs = store.list_documents()
    facts = store.query_facts()
    return {
        "document_count": len(docs),
        "chunk_count": store.chunk_count(),
        "fact_count": len(facts),
        "pending_review": sum(f.pending_review for f in facts),
        "retrieval": "BM25 + optional dense" if settings.enable_dense else "BM25",
        "langgraph_enabled": settings.enable_langgraph,
        "operator_key_required": bool(settings.omnifex_admin_key),
        "public_demo": settings.public_readonly_demo,
        "saas_mode": settings.saas_mode,
    }


def get_store(request: Request) -> MetadataStore:
    account = request.state.account
    if account:
        return request.app.state.accounts.store(account["id"])
    if request.app.state.settings.saas_mode and not request.state.operator:
        raise HTTPException(status_code=401, detail="Sign in to your workspace.")
    return request.app.state.store


def require_document_write(request: Request, settings: Settings = Depends(app_settings)):
    if not request.state.account:
        require_admin(request, settings)


def raw_directory(request: Request, settings: Settings) -> Path:
    if request.state.account:
        return request.app.state.accounts.directory(request.state.account["id"]) / "raw"
    return settings.data_raw_dir


def account_workflow(request: Request, account_id: str) -> ResearchWorkflow:
    """Keep recent customers' search indexes in memory instead of rebuilding them per question."""
    cfg = request.app.state.settings
    with request.app.state.workflow_lock:
        cache = request.app.state.account_workflows
        workflow = cache.pop(account_id, None) or ResearchWorkflow(
            store=get_store(request),
            max_retries=cfg.max_retrieval_retries,
            max_subqueries=cfg.max_subqueries,
            persist_runs=True,
        )
        cache[account_id] = workflow
        if len(cache) > MAX_CACHED_WORKFLOWS:
            cache.pop(next(iter(cache)))
        return workflow


def get_workflow(request: Request) -> ResearchWorkflow:
    if request.state.account:
        return account_workflow(request, request.state.account["id"])
    return request.app.state.workflow


@router.get("/health", response_model=HealthResponse)
def health(
    request: Request,
    settings: Settings = Depends(app_settings),
) -> HealthResponse:
    docs = [] if settings.saas_mode and not (request.state.account or request.state.operator) else get_store(request).list_documents()
    return HealthResponse(
        status="ok",
        app_version=__version__,
        ollama_configured_model=settings.ollama_model,
        embedding_model=settings.embedding_model,
        reranker_model=settings.reranker_model,
        qdrant_mode=settings.qdrant_mode,
        database_ready=True,
        document_count=len(docs),
        dense_enabled=settings.enable_dense,
        langgraph_enabled=settings.enable_langgraph,
        admin_enabled=settings.enable_admin_endpoints,
        auth_required=bool(settings.omnifex_api_key) or settings.saas_mode,
        saas_mode=settings.saas_mode,
        public_demo=settings.public_readonly_demo,
    )


@router.post(
    "/documents/upload",
    response_model=DocumentMetadata,
    status_code=201,
    dependencies=[Depends(require_document_write)],
)
async def upload_document(
    request: Request,
    file: UploadFile = File(...),
    company: str = Form(...),
    fiscal_year: str = Form(...),
    ticker: str = Form(""),
    reporting_basis: ReportingBasis = Form(ReportingBasis.CONSOLIDATED),
    currency: str = Form("INR"),
    scale_unit: str = Form("crore"),
    settings: Settings = Depends(app_settings),
    store: MetadataStore = Depends(get_store),
) -> DocumentMetadata:
    content = await file.read(settings.max_upload_bytes + 1)
    await file.close()
    if (
        not company.strip()
        or len(company) > 150
        or not re.fullmatch(r"FY\d{4}", fiscal_year.upper())
    ):
        raise HTTPException(
            status_code=422, detail="Provide a company and fiscal year such as FY2026."
        )
    if not re.fullmatch(r"[A-Za-z]{3}", currency) or scale_unit.lower() not in SCALE_MULTIPLIERS:
        raise HTTPException(status_code=422, detail="Invalid currency or scale unit.")
    filename = file.filename or "upload.pdf"
    try:
        checksum = validate_pdf_bytes(content, filename, settings.max_upload_bytes)
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    existing = store.get_by_checksum(checksum)
    if existing:
        raise HTTPException(
            status_code=409,
            detail=f"Duplicate document already indexed as '{existing.document_id}'.",
        )

    doc_id = f"doc_{uuid.uuid4().hex[:12]}"
    raw_dir = raw_directory(request, settings)
    raw_dir.mkdir(parents=True, exist_ok=True)
    saved_path = raw_dir / f"{doc_id}.pdf"
    await run_in_threadpool(saved_path.write_bytes, content)

    doc = DocumentMetadata(
        document_id=doc_id,
        company=company.strip(),
        ticker=ticker.strip(),
        fiscal_year=fiscal_year.strip().upper(),
        reporting_basis=reporting_basis,
        currency=currency.strip().upper(),
        scale_unit=scale_unit.strip().lower(),
        filename=filename,
        sha256_checksum=checksum,
        parser_version="pending_parse",
    )
    try:
        async with request.app.state.parse_slots:
            pages, parser_version = await run_in_threadpool(parse_pdf_file, saved_path)
        doc = doc.model_copy(
            update={
                "parser_version": parser_version,
                "page_count": len(pages),
                "low_quality_pages": [p.pdf_page_index for p in pages if p.low_quality],
            }
        )
        chunks = await run_in_threadpool(chunk_section_and_table_aware, doc, pages)
        if not chunks:
            raise ValueError("No readable text or table content.")
        facts = await run_in_threadpool(extract_facts_from_chunks, chunks)
        return await run_in_threadpool(store.ingest_atomic, doc, chunks, facts)
    except sqlite3.IntegrityError as exc:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(status_code=409, detail="Document already indexed.") from exc
    except Exception as exc:
        saved_path.unlink(missing_ok=True)
        raise HTTPException(
            status_code=422, detail="Unable to parse PDF or no readable content found."
        ) from exc


@router.post("/documents/ingest", dependencies=[Depends(require_admin)])
def ingest_from_url(
    body: IngestUrlRequest,
    settings: Settings = Depends(app_settings),
) -> dict[str, Any]:
    if not settings.enable_admin_endpoints:
        raise HTTPException(status_code=403, detail="Admin endpoints are disabled.")
    try:
        validated_url = validate_ingest_url(
            body.url, settings.allowed_domains_set, resolve_dns=False
        )
    except ValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    return {
        "status": "validated_pending_download",
        "url": validated_url,
        "company": body.company,
        "fiscal_year": body.fiscal_year.upper(),
        "note": "Remote download is deferred to explicit ingestion jobs to keep API calls bounded.",
    }


@router.get("/documents", response_model=list[DocumentMetadata])
def list_documents(store: MetadataStore = Depends(get_store)) -> list[DocumentMetadata]:
    return store.list_documents()


@router.get("/documents/{document_id}", response_model=DocumentMetadata)
def get_document(document_id: str, store: MetadataStore = Depends(get_store)) -> DocumentMetadata:
    doc = store.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    return doc


@router.delete("/documents/{document_id}", dependencies=[Depends(require_document_write)])
def delete_document(
    request: Request,
    document_id: str,
    settings: Settings = Depends(app_settings),
    store: MetadataStore = Depends(get_store),
) -> dict[str, str]:
    deleted = store.delete_document(document_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found.")
    raw_path = raw_directory(request, settings) / f"{document_id}.pdf"
    if raw_path.exists():
        raw_path.unlink()
    return {"status": "deleted", "document_id": document_id}


@router.post("/research/query", response_model=ResearchQueryResponse)
def research_query(
    body: ResearchQueryRequest,
    request: Request,
    workflow: ResearchWorkflow = Depends(get_workflow),
) -> ResearchQueryResponse:
    slots = request.app.state.query_slots
    # A question takes milliseconds, so a short wait beats sending the reader an error.
    if not slots.acquire(timeout=QUERY_WAIT_SECONDS):
        raise HTTPException(status_code=429, detail="The service is busy. Try again in a few seconds.")
    try:
        graph = getattr(workflow, "graph", None)
        if request.state.account:
            request.app.state.accounts.increment(request.state.account["id"])
        return (
            graph.invoke({"request": body})["response"]
            if graph is not None and body.version.value == "V4"
            else workflow.run(body)
        )
    finally:
        slots.release()


@router.post("/research/compare", response_model=CompareResponse)
def research_compare(
    body: CompareRequest,
    store: MetadataStore = Depends(get_store),
) -> CompareResponse:
    research_id = f"cmp_{uuid.uuid4().hex[:12]}"
    companies = CompanyIndex(store.list_documents())
    library_names = {c: companies.resolve(c) for c in body.companies}
    fiscal_years = list(dict.fromkeys(normalize_fiscal_year(y) for y in body.fiscal_years))
    raw = store.query_facts(
        companies=list(library_names.values()),
        fiscal_years=fiscal_years,
        metrics=body.metrics,
        reporting_basis=body.reporting_basis,
    )
    facts = ResearchWorkflow._dedupe_preferred_facts(
        [
            f
            for f in raw
            if ResearchWorkflow.fact_matches_source(f, store.get_chunk(f.evidence_id))
        ]
    )
    index: dict[tuple[str, str, str], Any] = {
        (f.company.lower(), f.fiscal_year.upper(), f.metric.lower()): f for f in facts
    }
    rows: list[dict[str, Any]] = []
    missing: list[str] = []
    gaps: list[tuple[str, str, str]] = []
    for comp in body.companies:
        for fy in fiscal_years:
            row: dict[str, Any] = {
                "company": comp,
                "fiscal_year": fy,
                "reporting_basis": body.reporting_basis.value,
            }
            for metric in body.metrics:
                key = (library_names[comp].lower(), fy, metric.lower())
                fact = index.get(key)
                if fact:
                    row[metric] = {
                        "value": str(fact.value),
                        "currency": fact.currency,
                        "scale_unit": fact.scale_unit,
                        "evidence_id": fact.evidence_id,
                    }
                else:
                    row[metric] = None
                    missing.append(f"{comp} {fy} {metric}")
                    gaps.append((library_names[comp], fy, metric.lower()))
            rows.append(row)
    currencies = {f.currency.upper() for f in facts}
    warnings = (
        ["Mixed currencies: figures are not directly comparable."] if len(currencies) > 1 else []
    )
    return CompareResponse(
        research_id=research_id,
        companies=body.companies,
        fiscal_years=fiscal_years,
        metrics=body.metrics,
        rows=rows,
        missing_data=missing,
        missing_reasons=ResearchWorkflow.explain_gaps(store, body.reporting_basis, gaps, raw),
        warnings=warnings,
    )


@router.get("/research/runs")
def list_research_runs(request: Request, store: MetadataStore = Depends(get_store)):
    if not request.state.account:
        raise HTTPException(status_code=403, detail="Personal workspace required.")
    return store.list_research_runs()


@router.get("/research/{research_id}")
def get_research_run(
    research_id: str,
    store: MetadataStore = Depends(get_store),
    settings: Settings = Depends(app_settings),
) -> dict[str, Any]:
    if settings.public_readonly_demo:
        raise HTTPException(status_code=404, detail="Research history is disabled in public mode.")
    run = store.get_research_run(research_id)
    if not run:
        raise HTTPException(status_code=404, detail="Research run not found.")
    return run


@router.get("/sources/{evidence_id}")
def get_source_evidence(
    evidence_id: str, store: MetadataStore = Depends(get_store)
) -> dict[str, Any]:
    chunk = store.get_chunk(evidence_id)
    if not chunk:
        raise HTTPException(status_code=404, detail="Evidence chunk not found.")
    return chunk.model_dump(mode="json")


@router.post("/evaluation/run", dependencies=[Depends(require_admin)])
def trigger_evaluation(body: EvaluationRunRequest) -> dict[str, Any]:
    return {
        "status": "not_executed",
        "version": body.version.value,
        "dataset_name": body.dataset_name,
        "split": body.split,
        "message": (
            "Run evaluation offline via `evaluation/experiments/runner.py` "
            "after downloading real benchmark data into `data/raw/`."
        ),
    }


@router.get("/evaluation/results", dependencies=[Depends(require_admin)])
def get_evaluation_results(
    settings: Settings = Depends(app_settings),
) -> dict[str, Any]:
    results_dir = Path(settings.eval_results_dir)
    if not results_dir.exists():
        return {"results": [], "note": "No evaluation runs recorded yet."}
    files = sorted(results_dir.glob("*.json"))
    parsed = []
    for f in files:
        try:
            run = json.loads(f.read_text(encoding="utf-8"))
            # Every question's full answer is in the file. The list needs only the scores.
            run.pop("records", None)
            parsed.append(run)
        except (json.JSONDecodeError, AttributeError):
            continue
    return {"results": parsed}



class LoginRequest(BaseModel):
    email: str = Field(min_length=3, max_length=254)
    password: str = Field(min_length=1, max_length=128)


class AccountCreate(LoginRequest):
    workspace: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=12, max_length=128)


class AccountStatus(BaseModel):
    active: bool


def accounts(request: Request):
    if not request.app.state.accounts:
        raise HTTPException(status_code=404, detail="Account mode is disabled.")
    return request.app.state.accounts


@router.post("/auth/login")
def login(body: LoginRequest, request: Request):
    token = accounts(request).login(body.email, body.password)
    if not token:
        raise HTTPException(status_code=401, detail="Invalid email or password.")
    return {"token": token}


@router.get("/auth/me")
def me(request: Request):
    if not request.state.account:
        raise HTTPException(status_code=401, detail="Sign in to your workspace.")
    return request.state.account


@router.post("/auth/logout")
def logout(request: Request):
    accounts(request).revoke(request.headers.get("Authorization", "").removeprefix("Bearer "))
    return {"status": "signed_out"}


@router.get("/admin/accounts", dependencies=[Depends(require_admin)])
def list_accounts(request: Request):
    return accounts(request).list()


@router.post("/admin/accounts", status_code=201, dependencies=[Depends(require_admin)])
def create_account(body: AccountCreate, request: Request):
    if not re.fullmatch(r"[^\s@]+@[^\s@]+\.[^\s@]+", body.email.strip()) or not body.workspace.strip():
        raise HTTPException(status_code=422, detail="Enter a valid email and workspace name.")
    try:
        return accounts(request).create(body.email, body.workspace, body.password, request.app.state.seed)
    except sqlite3.IntegrityError as exc:
        raise HTTPException(status_code=409, detail="Account already exists.") from exc


@router.patch("/admin/accounts/{account_id}", dependencies=[Depends(require_admin)])
def update_account(account_id: str, body: AccountStatus, request: Request):
    account = accounts(request).set_active(account_id, body.active)
    if not account:
        raise HTTPException(status_code=404, detail="Account not found.")
    return account



class ReviewRequest(BaseModel):
    approved: bool
    source_checked: bool = False


@router.get("/admin/facts/pending", dependencies=[Depends(require_admin)])
def pending_facts(request: Request):
    store = request.app.state.store
    facts = [f for f in store.query_facts() if f.pending_review]
    names = {d.document_id: d.filename for d in store.list_documents()}
    raw = request.app.state.settings.data_raw_dir
    pending = []
    for fact in facts[:100]:
        source = store.get_chunk(fact.evidence_id)
        document_id = source.document_id if source else ""
        pending.append({
            "fact": fact, "source": source, "filename": names.get(document_id),
            "original_stored": bool(document_id) and (raw / f"{document_id}.pdf").is_file(),
        })
    return pending


@router.post("/admin/facts/{fact_id}/review", dependencies=[Depends(require_admin)])
def review_fact(fact_id: str, body: ReviewRequest, request: Request):
    store = request.app.state.store
    fact = next((f for f in store.query_facts() if f.fact_id == fact_id), None)
    if not fact or not fact.pending_review:
        raise HTTPException(status_code=404, detail="Pending fact not found.")
    if body.approved and (not body.source_checked or not ResearchWorkflow.fact_matches_source(fact, store.get_chunk(fact.evidence_id))):
        raise HTTPException(status_code=422, detail="Confirm original source review and matching provenance before approval.")
    notes = REVIEW_APPROVED if body.approved else REVIEW_REJECTED
    store.add_facts([fact.model_copy(update={"notes": notes})])
    return {"status": "approved" if body.approved else "rejected"}


@router.post("/admin/facts/{fact_id}/restore", dependencies=[Depends(require_admin)])
def restore_fact(fact_id: str, request: Request):
    """Undo an approval or a rejection: the figure waits for review again and answers stop using it."""
    store = request.app.state.store
    fact = next((f for f in store.query_facts() if f.fact_id == fact_id), None)
    if not fact or fact.notes not in {REVIEW_APPROVED, REVIEW_REJECTED}:
        raise HTTPException(status_code=404, detail="Reviewed fact not found.")
    store.add_facts([fact.model_copy(update={"notes": "regex_extracted_requires_verification"})])
    return {"status": "pending"}


@router.get("/admin/documents/{document_id}/file", dependencies=[Depends(require_admin)])
def original_file(document_id: str, request: Request, settings: Settings = Depends(app_settings)):
    """The uploaded PDF, so that a figure can be checked against it."""
    document = request.app.state.store.get_document(document_id)
    path = settings.data_raw_dir / f"{document_id}.pdf"
    if not document or not path.is_file():
        raise HTTPException(status_code=404, detail="The original file is not stored here.")
    return FileResponse(path, media_type="application/pdf", filename=document.filename, content_disposition_type="inline")



class PasswordChange(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=12, max_length=128)


@router.post("/auth/password")
def change_password(body: PasswordChange, request: Request):
    if not request.state.account:
        raise HTTPException(status_code=401, detail="Sign in to your workspace.")
    if not accounts(request).change_password(request.state.account["id"], body.current_password, body.new_password):
        raise HTTPException(status_code=400, detail="Current password is incorrect.")
    return {"status": "password_changed"}
