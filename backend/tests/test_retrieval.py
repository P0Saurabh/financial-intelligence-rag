"""Tests for chunking, BM25 retrieval, metadata filters, and RRF fusion."""

from __future__ import annotations

from app.chunking.chunker import (
    chunk_fixed_size,
    chunk_recursive,
    chunk_section_and_table_aware,
)
from app.parsing.pdf_parser import ParsedPage
from app.retrieval.bm25 import BM25Retriever
from app.retrieval.fusion import reciprocal_rank_fusion
from app.schemas.documents import DocumentMetadata, ReportingBasis


def _sample_doc(company: str = "Infosys", fy: str = "FY2025") -> DocumentMetadata:
    return DocumentMetadata(
        document_id=f"{company.lower()}_{fy.lower()}",
        company=company,
        fiscal_year=fy,
        reporting_basis=ReportingBasis.CONSOLIDATED,
        currency="INR",
        scale_unit="crore",
        filename=f"{company}_{fy}.pdf",
        sha256_checksum=f"hash_{company}_{fy}",
    )


def test_chunking_strategies_preserve_provenance_and_tables():
    doc = _sample_doc()
    pages = [
        ParsedPage(
            pdf_page_index=4,
            printed_page="5",
            text=(
                "FINANCIAL HIGHLIGHTS\n"
                "Revenue from operations was INR 162,990 crore.\n\n"
                "Operating margin remained resilient across key verticals."
            ),
            tables=[
                [["Metric", "FY2024", "FY2025"], ["Revenue", "153670", "162990"]],
            ],
        )
    ]
    fixed = chunk_fixed_size(doc, pages, chunk_size=60, overlap=10)
    assert len(fixed) >= 2
    assert all(c.pdf_page_index == 4 and c.printed_page == "5" for c in fixed)

    recursive = chunk_recursive(doc, pages, max_chars=80)
    assert len(recursive) >= 1

    aware = chunk_section_and_table_aware(doc, pages)
    table_chunks = [c for c in aware if c.chunk_type == "table"]
    assert len(table_chunks) == 1
    assert "Header: Metric | FY2024 | FY2025" in table_chunks[0].text
    assert "INR" in table_chunks[0].text and "crore" in table_chunks[0].text


def test_bm25_and_rrf_with_metadata_filters():
    doc_tcs = _sample_doc("TCS", "FY2025")
    doc_infy = _sample_doc("Infosys", "FY2024")
    pages_tcs = [ParsedPage(0, "1", "TCS consolidated revenue reached 255324 crore in FY2025.")]
    pages_infy = [ParsedPage(0, "1", "Infosys consolidated revenue reached 153670 crore in FY2024.")]

    chunks = chunk_fixed_size(doc_tcs, pages_tcs) + chunk_fixed_size(doc_infy, pages_infy)
    bm25 = BM25Retriever(chunks)

    hits_tcs = bm25.search("revenue", companies=["TCS"])
    assert len(hits_tcs) == 1
    assert hits_tcs[0].company == "TCS"

    hits_all = bm25.search("revenue", top_k=5)
    fused = reciprocal_rank_fusion([hits_tcs, hits_all], k=60, top_k=5)
    assert fused[0].company == "TCS"
    assert len({c.evidence_id for c in fused}) == len(fused)
