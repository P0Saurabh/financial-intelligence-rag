"""Conservative regex-based financial fact extractor for parsed filing chunks.

Extracts explicitly labeled numbers (revenue, operating profit, net profit,
debt, equity) while preserving full provenance (`evidence_id`, page, currency,
scale_unit, reporting_basis). Ambiguous or missing lines are skipped rather
than fabricated.
"""

from __future__ import annotations

import re
from decimal import Decimal, InvalidOperation

from app.schemas.documents import ChunkEvidence, FinancialFact

_METRIC_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    (
        "revenue",
        re.compile(
            r"(?:total\s+revenues?|revenue\s+from\s+operations|net\s+sales)"
            r"[^\d\-\(]{0,25}(\(?\$?\s?[\d,]+(?:\.\d+)?\)?)",
            re.IGNORECASE,
        ),
    ),
    (
        "operating_profit",
        re.compile(
            r"(?:operating\s+(?:income|profit)|ebit)"
            r"[^\d\-\(]{0,25}(\(?\$?\s?[\d,]+(?:\.\d+)?\)?)",
            re.IGNORECASE,
        ),
    ),
    (
        "net_profit",
        re.compile(
            r"(?:net\s+(?:income|profit)|profit\s+for\s+the\s+year)"
            r"[^\d\-\(]{0,25}(\(?\$?\s?[\d,]+(?:\.\d+)?\)?)",
            re.IGNORECASE,
        ),
    ),
    (
        "debt",
        re.compile(
            r"(?:total\s+debt|long[- ]term\s+debt)"
            r"[^\d\-\(]{0,25}(\(?\$?\s?[\d,]+(?:\.\d+)?\)?)",
            re.IGNORECASE,
        ),
    ),
    (
        "equity",
        re.compile(
            r"(?:total\s+(?:shareholders'?\s+)?equity|total\s+stockholders'?\s+equity)"
            r"[^\d\-\(]{0,25}(\(?\$?\s?[\d,]+(?:\.\d+)?\)?)",
            re.IGNORECASE,
        ),
    ),
]


def _parse_number(raw: str) -> Decimal | None:
    cleaned = raw.strip().replace("$", "").replace(",", "").replace(" ", "")
    negative = cleaned.startswith("(") and cleaned.endswith(")")
    cleaned = cleaned.strip("()")
    if not cleaned:
        return None
    try:
        value = Decimal(cleaned)
    except InvalidOperation:
        return None
    return -value if negative else value


def _is_amount(match: re.Match[str]) -> bool:
    """Reject years, note references, percentages, margins and per-share figures."""
    label = match.group(0)[: match.start(1) - match.start(0)]
    after = match.string[match.end(1) :]
    return not (
        re.search(r"\b(?:in|for|FY|year|note)\s*$", label, re.IGNORECASE)
        or re.search(r"\b(?:margins?|growth|per)\b", label, re.IGNORECASE)
        or re.match(r"\s*(?:%|per\s?cent)", after, re.IGNORECASE)
    )


def extract_facts_from_chunks(chunks: list[ChunkEvidence]) -> list[FinancialFact]:
    """Extract conservative labeled `FinancialFact` records from chunks."""
    facts: list[FinancialFact] = []
    seen_keys: set[tuple[str, str, str, str]] = set()

    for chunk in chunks:
        for metric, pattern in _METRIC_PATTERNS:
            match = next((m for m in pattern.finditer(chunk.text) if _is_amount(m)), None)
            if not match:
                continue
            val = _parse_number(match.group(1))
            if val is None:
                continue
            dedupe_key = (chunk.company.lower(), chunk.fiscal_year.upper(), metric, chunk.evidence_id)
            if dedupe_key in seen_keys:
                continue
            seen_keys.add(dedupe_key)
            facts.append(
                FinancialFact(
                    fact_id=f"{chunk.evidence_id}:{metric}",
                    document_id=chunk.document_id,
                    company=chunk.company,
                    fiscal_year=chunk.fiscal_year,
                    metric=metric,
                    value=val,
                    currency=chunk.currency,
                    scale_unit=chunk.scale_unit,
                    reporting_basis=chunk.reporting_basis,
                    evidence_id=chunk.evidence_id,
                    pdf_page_index=chunk.pdf_page_index,
                    printed_page=chunk.printed_page,
                    notes="regex_extracted_requires_verification",
                )
            )
    return facts
