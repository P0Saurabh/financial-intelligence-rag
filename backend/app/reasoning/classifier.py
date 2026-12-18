"""Rule-based query classifier and bounded subquery decomposer.

Fast, deterministic, zero-cost, and inspectable before calling any LLM.
"""

from __future__ import annotations

import difflib
import re
from dataclasses import dataclass, field

from app.schemas.documents import QueryIntent

# Domain vocabulary for lightweight, deterministic spell-correction (zero LLM latency)
_FINANCE_VOCAB: tuple[str, ...] = (
    "revenue",
    "revenues",
    "profit",
    "operating",
    "margin",
    "margins",
    "growth",
    "debt",
    "equity",
    "income",
    "expenses",
    "cash",
    "company",
    "companies",
    "compare",
    "comparison",
    "highest",
    "lowest",
    "largest",
    "best",
    "worst",
    "consolidated",
    "standalone",
    "financial",
    "report",
    "annual",
    "quarter",
    "fiscal",
    "year",
    "years",
    "ratio",
    "difference",
    "change",
    "trend",
    "explain",
    "total",
    "dividend",
    "shareholders",
    "wipro",
    "infosys",
    "crore",
    "crores",
    "million",
    "millions",
    "billion",
    "which",
    "what",
    "between",
    "across",
    "average",
    "balance",
    "sheet",
    "statement",
    "assets",
)

_TOKEN_WORD_RE = re.compile(r"[A-Za-z]+")


def normalize_query_text(question: str) -> str:
    """Fix common spelling typos in financial queries before retrieval/classification.

    Preserves numbers, tickers (<=3 uppercase chars), FY labels, and punctuation.
    """
    vocab_set = set(_FINANCE_VOCAB)

    def _fix(match: re.Match[str]) -> str:
        word = match.group(0)
        low = word.lower()
        # Keep short tokens, acronyms (TCS, FY, INR, USD), and known exact words
        if len(low) <= 3 or low in vocab_set or (word.isupper() and len(word) <= 5):
            return word
        if low.startswith("fy") and any(ch.isdigit() for ch in low):
            return word
        hits = difflib.get_close_matches(low, _FINANCE_VOCAB, n=1, cutoff=0.72)
        if not hits:
            return word
        corrected = hits[0]
        if word[0].isupper():
            return corrected.capitalize()
        return corrected

    return _TOKEN_WORD_RE.sub(_fix, question.strip())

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
    r"\b(should i (?:buy|sell|invest|purchase)|invest in|stock pick|recommend|price target|multibagger|buy or sell|which stock|my savings)\b",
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
    "net income": "net profit",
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
    cleaned_question = normalize_query_text(question)
    q_lower = cleaned_question.lower()

    # Detect out-of-scope investment advice first
    if _ADVICE_RE.search(cleaned_question):
        return QueryAnalysis(intent=QueryIntent.UNSUPPORTED, subqueries=[])

    # Companies
    companies: list[str] = list(explicit_companies or [])
    if not companies:
        seen: set[str] = set()
        for alias, canonical in _KNOWN_COMPANIES.items():
            if re.search(r"(?<!\w)" + re.escape(alias) + r"(?!\w)", q_lower) and canonical not in seen:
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
    if _COMPARE_RE.search(cleaned_question) or len(companies) >= 2:
        intent = QueryIntent.COMPARISON
    elif _CALC_RE.search(cleaned_question):
        intent = QueryIntent.CALCULATION
    elif _TREND_RE.search(cleaned_question) or len(years) >= 2:
        intent = QueryIntent.TREND
    elif _EXPLAIN_RE.search(cleaned_question):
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
        subqueries.append(cleaned_question)

    return QueryAnalysis(
        intent=intent,
        companies=companies,
        fiscal_years=years,
        metrics=metrics,
        subqueries=subqueries[:max_subqueries],
    )
