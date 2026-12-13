"""End-to-end PDF ingestion CLI for official corporate filings.

Wires: validate_pdf_bytes -> parse_pdf_file -> chunk_section_and_table_aware
       -> extract_facts_from_chunks -> MetadataStore (SQLite).

Usage:
  python scripts/ingest_pdf.py --pdf data/raw/tcs_fy25.pdf \
      --company TCS --ticker TCS --fiscal-year FY2025 \
      --basis consolidated --currency INR --scale-unit crore
"""

from __future__ import annotations

import argparse
import json
import sys
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app.chunking.chunker import chunk_section_and_table_aware
from app.core.config import get_settings
from app.ingestion.store import MetadataStore
from app.ingestion.validator import validate_pdf_bytes
from app.parsing.fact_extractor import extract_facts_from_chunks
from app.parsing.pdf_parser import parse_pdf_file
from app.schemas.documents import DocumentMetadata, ReportingBasis


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest an official PDF filing into SQLite.")
    parser.add_argument("--pdf", required=True, help="Path to local PDF file.")
    parser.add_argument("--company", required=True)
    parser.add_argument("--ticker", default="")
    parser.add_argument("--fiscal-year", required=True, help="e.g., FY2025")
    parser.add_argument("--basis", default="consolidated", choices=["consolidated", "standalone"])
    parser.add_argument("--currency", default="INR")
    parser.add_argument("--scale-unit", default="crore")
    parser.add_argument("--db-path", default="")
    args = parser.parse_args()

    settings = get_settings()
    pdf_path = Path(args.pdf)
    raw_bytes = pdf_path.read_bytes()
    checksum = validate_pdf_bytes(raw_bytes, pdf_path.name, settings.max_upload_bytes)

    store = MetadataStore(Path(args.db_path) if args.db_path else settings.sqlite_path)
    existing = store.get_by_checksum(checksum)
    if existing:
        print(json.dumps({"status": "duplicate_skipped", "document_id": existing.document_id}))
        return

    pages, parser_version = parse_pdf_file(pdf_path)
    low_quality = [p.pdf_page_index for p in pages if p.low_quality]
    doc_id = f"doc_{uuid.uuid4().hex[:12]}"

    doc = DocumentMetadata(
        document_id=doc_id,
        company=args.company.strip(),
        ticker=args.ticker.strip(),
        fiscal_year=args.fiscal_year.strip().upper(),
        reporting_basis=ReportingBasis(args.basis),
        currency=args.currency.strip().upper(),
        scale_unit=args.scale_unit.strip().lower(),
        filename=pdf_path.name,
        sha256_checksum=checksum,
        parser_version=parser_version,
        page_count=len(pages),
        low_quality_pages=low_quality,
    )
    store.upsert_document(doc)

    chunks = chunk_section_and_table_aware(doc, pages)
    store.add_chunks(chunks)

    facts = extract_facts_from_chunks(chunks)
    store.add_facts(facts)

    print(
        json.dumps(
            {
                "status": "ingested",
                "document_id": doc_id,
                "parser_version": parser_version,
                "pages": len(pages),
                "low_quality_pages": low_quality,
                "chunks_indexed": len(chunks),
                "facts_extracted": len(facts),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
