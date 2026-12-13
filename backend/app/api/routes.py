"""FastAPI endpoints matching `docs/architecture.md`."""

from __future__ import annotations

import json
import uuid
from pathlib import Path
from typing import Any

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, UploadFile

from app import __version__
from app.agents.workflow import ResearchWorkflow
from app.core.config import Settings, get_settings
from app.ingestion.store import MetadataStore
from app.ingestion.validator import ValidationError, validate_ingest_url, validate_pdf_bytes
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


def get_store(request: Request) -> MetadataStore:
    return request.app.state.store


def get_workflow(request: Request) -> ResearchWorkflow:
    return request.app.state.workflow


@router.get("/health", response_model=HealthResponse)
def health(
    settings: Settings = Depends(get_settings),
    store: MetadataStore = Depends(get_store),
) -> HealthResponse:
    docs = store.list_documents()
    return HealthResponse(
        status="ok",
        app_version=__version__,
        ollama_configured_model=settings.ollama_model,
        embedding_model=settings.embedding_model,
        reranker_model=settings.reranker_model,
        qdrant_mode=settings.qdrant_mode,
        database_ready=True,
        document_count=len(docs),
    )


@router.post("/documents/upload", response_model=DocumentMetadata, status_code=201)
async def upload_document(
    file: UploadFile = File(...),
    company: str = Form(...),
    fiscal_year: str = Form(...),
    ticker: str = Form(""),
    reporting_basis: ReportingBasis = Form(ReportingBasis.CONSOLIDATED),
    currency: str = Form("INR"),
    scale_unit: str = Form("crore"),
    settings: Settings = Depends(get_settings),
    store: MetadataStore = Depends(get_store),
) -> DocumentMetadata:
    content = await file.read()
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
    raw_dir = settings.data_raw_dir
    raw_dir.mkdir(parents=True, exist_ok=True)
    saved_path = raw_dir / f"{doc_id}.pdf"
    saved_path.write_bytes(content)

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
    return store.upsert_document(doc)


@router.post("/documents/ingest")
def ingest_from_url(
    body: IngestUrlRequest,
    settings: Settings = Depends(get_settings),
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
def get_document(
    document_id: str, store: MetadataStore = Depends(get_store)
) -> DocumentMetadata:
    doc = store.get_document(document_id)
    if not doc:
        raise HTTPException(status_code=404, detail="Document not found.")
    return doc


@router.delete("/documents/{document_id}")
def delete_document(
    document_id: str,
    settings: Settings = Depends(get_settings),
    store: MetadataStore = Depends(get_store),
) -> dict[str, str]:
    deleted = store.delete_document(document_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Document not found.")
    raw_path = settings.data_raw_dir / f"{document_id}.pdf"
    if raw_path.exists():
        raw_path.unlink()
    return {"status": "deleted", "document_id": document_id}


@router.post("/research/query", response_model=ResearchQueryResponse)
def research_query(
    body: ResearchQueryRequest,
    workflow: ResearchWorkflow = Depends(get_workflow),
) -> ResearchQueryResponse:
    return workflow.run(body)


@router.post("/research/compare", response_model=CompareResponse)
def research_compare(
    body: CompareRequest,
    store: MetadataStore = Depends(get_store),
) -> CompareResponse:
    research_id = f"cmp_{uuid.uuid4().hex[:12]}"
    facts = store.query_facts(
        companies=body.companies,
        fiscal_years=body.fiscal_years,
        metrics=body.metrics,
        reporting_basis=body.reporting_basis,
    )
    index: dict[tuple[str, str, str], Any] = {
        (f.company.lower(), f.fiscal_year.upper(), f.metric.lower()): f for f in facts
    }
    rows: list[dict[str, Any]] = []
    missing: list[str] = []
    for comp in body.companies:
        for fy in body.fiscal_years:
            row: dict[str, Any] = {
                "company": comp,
                "fiscal_year": fy.upper(),
                "reporting_basis": body.reporting_basis.value,
            }
            for metric in body.metrics:
                key = (comp.lower(), fy.upper(), metric.lower())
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
                    missing.append(f"{comp} {fy.upper()} {metric}")
            rows.append(row)
    return CompareResponse(
        research_id=research_id,
        companies=body.companies,
        fiscal_years=[y.upper() for y in body.fiscal_years],
        metrics=body.metrics,
        rows=rows,
        missing_data=missing,
    )


@router.get("/research/{research_id}")
def get_research_run(
    research_id: str, store: MetadataStore = Depends(get_store)
) -> dict[str, Any]:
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


@router.post("/evaluation/run")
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


@router.get("/evaluation/results")
def get_evaluation_results(
    settings: Settings = Depends(get_settings),
) -> dict[str, Any]:
    results_dir = Path(settings.eval_results_dir)
    if not results_dir.exists():
        return {"results": [], "note": "No evaluation runs recorded yet."}
    files = sorted(results_dir.glob("*.json"))
    parsed = []
    for f in files:
        try:
            parsed.append(json.loads(f.read_text(encoding="utf-8")))
        except json.JSONDecodeError:
            continue
    return {"results": parsed}
