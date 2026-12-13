"""Security validation and ingestion store tests."""

from __future__ import annotations

from pathlib import Path

import pytest

from app.ingestion.store import MetadataStore
from app.ingestion.validator import (
    ValidationError,
    validate_ingest_url,
    validate_pdf_bytes,
)
from app.schemas.documents import ChunkEvidence, DocumentMetadata, ReportingBasis


def test_validate_pdf_bytes_valid():
    digest = validate_pdf_bytes(b"%PDF-1.7 fake body", "report.pdf", max_bytes=1024)
    assert len(digest) == 64


def test_validate_pdf_bytes_rejects_bad_extension_and_magic():
    with pytest.raises(ValidationError, match="Only .pdf"):
        validate_pdf_bytes(b"%PDF-1.7", "report.txt", max_bytes=1024)

    with pytest.raises(ValidationError, match="Invalid PDF signature"):
        validate_pdf_bytes(b"NOTAPDF", "report.pdf", max_bytes=1024)

    with pytest.raises(ValidationError, match="exceeds limit"):
        validate_pdf_bytes(b"%PDF-" + b"x" * 200, "report.pdf", max_bytes=50)


def test_validate_ingest_url_allowlist_and_ssrf():
    allowed = {"www.tcs.com", "www.infosys.com"}
    assert validate_ingest_url("https://www.tcs.com/report.pdf", allowed) == "https://www.tcs.com/report.pdf"

    with pytest.raises(ValidationError, match="Only HTTPS"):
        validate_ingest_url("http://www.tcs.com/report.pdf", allowed)

    with pytest.raises(ValidationError, match="not in the allowlisted"):
        validate_ingest_url("https://evil.example.com/report.pdf", allowed)

    with pytest.raises(ValidationError, match="not in the allowlisted"):
        validate_ingest_url("https://169.254.169.254/latest/meta-data/", allowed)


def test_metadata_store_crud_and_cascading_delete(tmp_path: Path):
    store = MetadataStore(tmp_path / "test.db")
    doc = DocumentMetadata(
        document_id="doc_1",
        company="TCS",
        ticker="TCS",
        fiscal_year="FY2025",
        reporting_basis=ReportingBasis.CONSOLIDATED,
        currency="INR",
        scale_unit="crore",
        filename="tcs_fy25.pdf",
        sha256_checksum="abc123",
    )
    store.upsert_document(doc)
    assert store.get_by_checksum("abc123") is not None
    assert len(store.list_documents()) == 1

    chunk = ChunkEvidence(
        evidence_id="doc_1:p0:s0",
        document_id="doc_1",
        company="TCS",
        fiscal_year="FY2025",
        reporting_basis=ReportingBasis.CONSOLIDATED,
        pdf_page_index=0,
        text="Revenue from operations grew steadily.",
    )
    store.add_chunks([chunk])
    assert store.get_chunk("doc_1:p0:s0") is not None

    assert store.delete_document("doc_1") is True
    assert store.get_document("doc_1") is None
    assert store.get_chunk("doc_1:p0:s0") is None
