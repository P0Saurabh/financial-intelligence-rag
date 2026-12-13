"""Rule-based query classifier and bounded subquery decomposer.

Fast, deterministic, zero-cost, and inspectable before calling any LLM.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.schemas.documents import QueryIntent

_KNOWN_COMPANIES: dict[str, str] = {
    "tcs": "TCS",
    "tata consultancy": "TCS",
    "tata consultancy services": "TCS",
    "infosys": "Infosys",
    "infy": "Infosys",
    "wipro": "Wipro",
}

_FY_RE = re.compile(r"\bFY\s?(\d{2,4})\b", re.IGNORECASE)
_ADVICE_RE = re.compile(
    r"\b(should i buy|should i sell|invest in|stock pick|recommend|price target|multibagger|buy or sell)\b",
    re.IGNORECASE,
)
_CALC_RE = re.compile(
    r"\b(growth|margin|cagr|debt[- ]to[- ]equity|ratio|percentage|percent|yoy|change|difference)\b",
    re.IGNORECASE,
)
_COMPARE_RE = re.compile(
    r"\b(compare|versus|vs\.?|between|rank|higher|lower|best|highest|largest|biggest|most|top)\b",
    re.IGNORECASE,
)
_TREND_RE = re.compile(r"\b(trend|over time|across|3 years|three years|trajectory)\b", re.IGNORECASE)
_EXPLAIN_RE = re.compile(r"\b(why|explain|reason|driver|impact|caused)\b", re.IGNORECASE)

_KNOWN_METRICS = [
    "revenue",
    "operating profit",
    "operating margin",
    "net profit",
    "debt",
    "equity",
    "margin",
    "cagr",
]

_METRIC_ALIASES: dict[str, str] = {
    "reven": "revenue",
    "revnue": "revenue",
    "sales": "revenue",
    "income": "revenue",
    "operat": "operating profit",
    "prof": "net profit",
    "prfit": "net profit",
}


@dataclass
class QueryAnalysis:
    intent: QueryIntent
    companies: list[str] = field(default_factory=list)
    fiscal_years: list[str] = field(default_factory=list)
    metrics: list[str] = field(default_factory=list)
    subqueries: list[str] = field(default_factory=list)


def normalize_fy(raw_year: str) -> str:
    if len(raw_year) == 2:
        return f"FY20{raw_year}"
    return f"FY{raw_year}"


def classify_and_plan(
    question: str,
    explicit_companies: list[str] | None = None,
    explicit_years: list[str] | None = None,
    max_subqueries: int = 4,
) -> QueryAnalysis:
    """Classify user intent, extract filters, and build bounded subqueries."""
    q_lower = question.lower()

    # Detect out-of-scope investment advice first
    if _ADVICE_RE.search(question):
        return QueryAnalysis(intent=QueryIntent.UNSUPPORTED, subqueries=[])

    # Companies
    companies: list[str] = list(explicit_companies or [])
    if not companies:
        seen: set[str] = set()
        for alias, canonical in _KNOWN_COMPANIES.items():
            if alias in q_lower and canonical not in seen:
                companies.append(canonical)
                seen.add(canonical)

    # Fiscal years
    years: list[str] = [normalize_fy(y.replace("FY", "").replace("fy", "")) for y in (explicit_years or [])]
    if not years:
        found = [normalize_fy(m.group(1)) for m in _FY_RE.finditer(question)]
        years = list(dict.fromkeys(found))

    # Metrics (with lightweight typo/alias matching)
    metrics = [m for m in _KNOWN_METRICS if m in q_lower]
    for alias, canonical in _METRIC_ALIASES.items():
        if alias in q_lower and canonical not in metrics:
            metrics.append(canonical)

    # Intent
    if _COMPARE_RE.search(question) or len(companies) >= 2:
        intent = QueryIntent.COMPARISON
    elif _CALC_RE.search(question):
        intent = QueryIntent.CALCULATION
    elif _TREND_RE.search(question) or len(years) >= 2:
        intent = QueryIntent.TREND
    elif _EXPLAIN_RE.search(question):
        intent = QueryIntent.EXPLANATORY
    else:
        intent = QueryIntent.FACTUAL

    # Bounded subquery decomposition
    subqueries: list[str] = []
    if len(companies) >= 2 and metrics:
        target_metric = metrics[0]
        for comp in companies:
            yr_str = f" {' '.join(years)}" if years else ""
            subqueries.append(f"{comp} {target_metric}{yr_str}".strip())
    elif len(years) >= 2 and companies and metrics:
        for yr in years:
            subqueries.append(f"{companies[0]} {metrics[0]} {yr}")
    else:
        subqueries.append(question.strip())

    return QueryAnalysis(
        intent=intent,
        companies=companies,
        fiscal_years=years,
        metrics=metrics,
        subqueries=subqueries[:max_subqueries],
    )
