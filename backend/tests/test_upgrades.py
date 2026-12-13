"""Tests for IDF-weighted reranker, financial fact extractor, and LangGraph adapter."""

from __future__ import annotations

from decimal import Decimal

from app.agents.langgraph_workflow import is_langgraph_available
from app.parsing.fact_extractor import extract_facts_from_chunks
from app.reranking.reranker import LightweightReranker
from app.schemas.documents import ChunkEvidence, ReportingBasis


def test_idf_reranker_prefers_rare_metric_and_company_match():
    candidates = [
        ChunkEvidence(
            evidence_id="noise",
            document_id="d1",
            company="OtherCo",
            fiscal_year="FY2025",
            pdf_page_index=0,
            score=0.50,
            text="What is the response for the year shown in the report?",
        ),
        ChunkEvidence(
            evidence_id="target",
            document_id="d2",
            company="3M",
            fiscal_year="FY2018",
            pdf_page_index=59,
            score=0.48,
            text="3M consolidated capital expenditure cash flow statement FY2018 PP&E (1,577).",
        ),
    ]
    reranked = LightweightReranker().rerank(
        "What is the FY2018 capital expenditure for 3M cash flow statement?",
        candidates,
        top_k=2,
    )
    assert reranked[0].evidence_id == "target"


def test_fact_extractor_extracts_labeled_metrics_with_provenance():
    chunk = ChunkEvidence(
        evidence_id="doc_x:p1:s0",
        document_id="doc_x",
        company="TCS",
        fiscal_year="FY2025",
        reporting_basis=ReportingBasis.CONSOLIDATED,
        currency="INR",
        scale_unit="crore",
        pdf_page_index=1,
        printed_page="2",
        text=(
            "Revenue from operations: 255,324\n"
            "Operating profit: 62,150\n"
            "Net profit for the year: 48,797\n"
            "Total debt: (1,200)"
        ),
    )
    facts = {f.metric: f for f in extract_facts_from_chunks([chunk])}
    assert facts["revenue"].value == Decimal("255324")
    assert facts["operating_profit"].value == Decimal("62150")
    assert facts["net_profit"].value == Decimal("48797")
    assert facts["debt"].value == Decimal("-1200")
    assert facts["revenue"].evidence_id == "doc_x:p1:s0"


def test_langgraph_availability_returns_bool():
    assert isinstance(is_langgraph_available(), bool)


def test_query_typo_and_grammar_normalization():
    from app.reasoning.classifier import classify_and_plan, normalize_query_text

    fixed = normalize_query_text("best reven of which comapny in FY2026?")
    assert "revenue" in fixed.lower()
    assert "company" in fixed.lower()
    assert "FY2026" in fixed

    analysis = classify_and_plan("best reven of which comapny")
    assert analysis.intent.value == "comparison"
    assert "revenue" in analysis.metrics
