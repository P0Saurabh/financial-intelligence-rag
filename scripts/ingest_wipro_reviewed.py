"""Reproducible, reviewed Wipro IFRS revenue and operating-income figures.
Only this exact local annual-report checksum and the inspected IFRS statement rows
are accepted; does not trust adjusted management-summary figures or infer units.
"""

from __future__ import annotations

import argparse
import hashlib
import re
import sys
from decimal import Decimal
from pathlib import Path

import pymupdf

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.core.config import get_settings
from app.ingestion.store import MetadataStore
from app.schemas.documents import ChunkEvidence, FinancialFact, ReportingBasis


def ingest_reviewed(store: MetadataStore, path: Path) -> int:
    doc = store.get_by_checksum(hashlib.sha256(path.read_bytes()).hexdigest())
    if not doc or doc.company.lower() != "wipro" or doc.fiscal_year != "FY2026":
        raise ValueError("Expected the already indexed Wipro FY2026 annual report.")
    with pymupdf.open(path) as pdf:
        page_index = 395
        text = pdf[page_index].get_text()
    compact = re.sub(r"\s+", " ", text)
    if not all(
        v in compact
        for v in (
            "CONSOLIDATED FINANCIAL STATEMENTS UNDER IFRS",
            "March 31, 2024",
            "March 31, 2025",
            "March 31, 2026",
            "Consolidated Statements of Income",
            "in millions",
        )
    ):
        raise ValueError("The inspected INR IFRS statement was not found.")
    rows = {
        "revenue": (
            "Revenues",
            r"Revenues 24 ([\d,]+) ([\d,]+) ([\d,]+) 9,871",
            ("897,603", "890,884", "926,240"),
        ),
        "operating_profit": (
            "Results from operating activities",
            r"Results from operating activities ([\d,]+) ([\d,]+) ([\d,]+) 1,612",
            ("136,099", "151,271", "151,251"),
        ),
    }
    chunks = []
    facts = []
    for metric, (label, pattern, expected) in rows.items():
        match = re.search(pattern, compact)
        if not match or match.groups() != expected:
            raise ValueError(f"Reviewed {label} row did not match the source.")
        for year, raw_value in zip(("FY2024", "FY2025", "FY2026"), match.groups()):
            eid = f"{doc.document_id}:p395:reviewed:{metric}:{year}"
            evidence = ChunkEvidence(
                evidence_id=eid,
                document_id=doc.document_id,
                company="Wipro",
                fiscal_year=year,
                reporting_basis=ReportingBasis.CONSOLIDATED,
                currency="INR",
                scale_unit="million",
                pdf_page_index=page_index,
                printed_page="422",
                section="Consolidated Statements of Income (IFRS)",
                chunk_type="table",
                row_label=label,
                column_label=year,
                text=f"Wipro Consolidated Statements of Income under IFRS; INR million; {year}; {label}: {raw_value}.\nReviewed source row: {label} | FY2024 {expected[0]} | FY2025 {expected[1]} | FY2026 {expected[2]}",
                metadata={
                    "source_sha256": doc.sha256_checksum,
                    "reviewed_page_index": page_index,
                    "method": "exact reviewed table row, INR columns only",
                },
            )
            chunks.append(evidence)
            facts.append(
                FinancialFact(
                    fact_id=eid,
                    document_id=doc.document_id,
                    company="Wipro",
                    fiscal_year=year,
                    metric=metric,
                    value=Decimal(raw_value.replace(",", "")),
                    currency="INR",
                    scale_unit="million",
                    reporting_basis=ReportingBasis.CONSOLIDATED,
                    evidence_id=eid,
                    pdf_page_index=page_index,
                    printed_page="422",
                    notes="source_reviewed:IFRS_statement_of_income_exact_row",
                )
            )
    store.ingest_atomic(doc, chunks, facts)
    return len(facts)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdf", type=Path, required=True)
    args = parser.parse_args()
    print(
        f"Imported {ingest_reviewed(MetadataStore(get_settings().sqlite_path), args.pdf)} reviewed Wipro facts."
    )
