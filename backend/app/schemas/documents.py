"""Typed schemas for documents, evidence, financial facts, calculations, and API."""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from enum import Enum
from typing import Any

from pydantic import BaseModel, Field


class ReportingBasis(str, Enum):
    CONSOLIDATED = "consolidated"
    STANDALONE = "standalone"
    UNKNOWN = "unknown"


class VerificationLabel(str, Enum):
    SUPPORTED = "supported"
    CONFLICTING = "conflicting"
    INSUFFICIENT = "insufficient"
    NONCOMPARABLE = "noncomparable"


class QueryIntent(str, Enum):
    FACTUAL = "factual"
    COMPARISON = "comparison"
    CALCULATION = "calculation"
    TREND = "trend"
    EXPLANATORY = "explanatory"
    UNSUPPORTED = "unsupported"


class RagVersion(str, Enum):
    V1 = "V1"
    V2 = "V2"
    V3 = "V3"
    V4 = "V4"


class DocumentMetadata(BaseModel):
    document_id: str
    company: str
    ticker: str = ""
    period_start: str | None = None
    period_end: str | None = None
    fiscal_year: str
    reporting_basis: ReportingBasis = ReportingBasis.UNKNOWN
    currency: str = "INR"
    scale_unit: str = "crore"
    publication_date: str | None = None
    source_url: str | None = None
    filename: str
    sha256_checksum: str
    parser_version: str = "unparsed"
    page_count: int = 0
    low_quality_pages: list[int] = Field(default_factory=list)
    created_at: str = Field(
        default_factory=lambda: datetime.now(timezone.utc).isoformat()
    )


class ChunkEvidence(BaseModel):
    evidence_id: str
    document_id: str
    company: str
    fiscal_year: str
    reporting_basis: ReportingBasis = ReportingBasis.UNKNOWN
    currency: str = "INR"
    scale_unit: str = "crore"
    pdf_page_index: int = Field(ge=0, description="0-based PDF page index")
    printed_page: str | None = Field(
        default=None, description="Printed page label if explicitly extracted; never invented."
    )
    section: str = "body"
    chunk_type: str = "text"  # text | table | heading | caption
    table_id: str | None = None
    row_label: str | None = None
    column_label: str | None = None
    text: str
    score: float | None = None
    metadata: dict[str, Any] = Field(default_factory=dict)


class FinancialFact(BaseModel):
    fact_id: str
    document_id: str
    company: str
    fiscal_year: str
    metric: str
    value: Decimal
    currency: str = "INR"
    scale_unit: str = "crore"
    reporting_basis: ReportingBasis = ReportingBasis.UNKNOWN
    evidence_id: str
    pdf_page_index: int
    printed_page: str | None = None
    notes: str | None = None

    @property
    def reviewed(self) -> bool:
        """False for figures extracted by pattern that nobody has approved."""
        return not (self.notes or "").startswith("regex_extracted")

    @property
    def pending_review(self) -> bool:
        return not self.reviewed and "rejected" not in (self.notes or "")


class CalculationOperand(BaseModel):
    name: str
    value: str
    raw_value: str
    currency: str
    scale_unit: str
    normalized_unit: str
    company: str
    fiscal_year: str
    reporting_basis: ReportingBasis
    evidence_id: str


class CalculationTrace(BaseModel):
    formula_name: str
    expression: str
    result: str | None = None
    unit: str
    operands: list[CalculationOperand] = Field(default_factory=list)
    error: str | None = None
    comparable: bool = True


class VerificationFinding(BaseModel):
    claim: str
    label: VerificationLabel
    reason: str
    evidence_ids: list[str] = Field(default_factory=list)


class ResearchQueryRequest(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    version: RagVersion = RagVersion.V4
    companies: list[str] | None = Field(default=None, max_length=10)
    fiscal_years: list[str] | None = Field(default=None, max_length=10)
    reporting_basis: ReportingBasis | None = None
    top_k: int = Field(default=5, ge=1, le=20)
    use_llm: bool = False


class ResearchQueryResponse(BaseModel):
    research_id: str
    version: RagVersion
    question: str
    intent: QueryIntent
    subqueries: list[str] = Field(default_factory=list)
    answer: str
    verification_label: VerificationLabel
    verification_findings: list[VerificationFinding] = Field(default_factory=list)
    facts: list[FinancialFact] = Field(
        default_factory=list, description="Verified figures found for this question."
    )
    citations: list[ChunkEvidence] = Field(default_factory=list)
    retrieved_evidence_ids: list[str] = Field(default_factory=list)
    calculations: list[CalculationTrace] = Field(default_factory=list)
    retry_count: int = 0
    abstained: bool = False
    warnings: list[str] = Field(default_factory=list)
    latency_ms: float = 0.0


class CompareRequest(BaseModel):
    companies: list[str] = Field(min_length=2, max_length=5)
    fiscal_years: list[str] = Field(min_length=1, max_length=5)
    metrics: list[str] = Field(
        default_factory=lambda: ["revenue", "operating_profit", "net_profit", "debt"], max_length=10
    )
    reporting_basis: ReportingBasis = ReportingBasis.CONSOLIDATED


class CompareResponse(BaseModel):
    research_id: str
    companies: list[str]
    fiscal_years: list[str]
    metrics: list[str]
    rows: list[dict[str, Any]] = Field(default_factory=list)
    calculations: list[CalculationTrace] = Field(default_factory=list)
    missing_data: list[str] = Field(default_factory=list)
    missing_reasons: list[str] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)


class IngestUrlRequest(BaseModel):
    url: str
    company: str
    fiscal_year: str
    ticker: str = ""
    reporting_basis: ReportingBasis = ReportingBasis.CONSOLIDATED
    currency: str = "INR"
    scale_unit: str = "crore"


class EvaluationRunRequest(BaseModel):
    version: RagVersion = RagVersion.V1
    dataset_name: str = "financebench_sample"
    split: str = "dev"


class HealthResponse(BaseModel):
    status: str = "ok"
    app_version: str
    ollama_configured_model: str
    embedding_model: str
    reranker_model: str
    qdrant_mode: str
    database_ready: bool
    document_count: int
    dense_enabled: bool = False
    langgraph_enabled: bool = False
    admin_enabled: bool = True
    auth_required: bool = False
    saas_mode: bool = False
    public_demo: bool = False
