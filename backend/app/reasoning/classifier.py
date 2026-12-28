"""Rule-based query classifier and bounded subquery decomposer.

Fast, deterministic, zero-cost, and inspectable before calling any LLM.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field

from app.reasoning.companies import CompanyIndex
from app.reasoning.question import normalize_fiscal_year, read_period
from app.schemas.documents import QueryIntent

# Only these words are restored from a misspelling.
_FINANCE_VOCAB: tuple[str, ...] = (
    "revenue",
    "revenues",
    "profit",
    "profits",
    "operating",
    "margin",
    "margins",
    "growth",
    "equity",
    "income",
    "company",
    "companies",
    "compare",
    "comparison",
    "highest",
    "lowest",
    "largest",
    "consolidated",
    "standalone",
    "difference",
    "change",
    "wipro",
    "infosys",
)
# Correct words that are one letter away from the vocabulary.
_REAL_WORDS = frozenset(
    {"chance", "chances", "changed", "changer", "changes", "charge", "compared", "compares"}
    | {"comparisons", "differences", "incomes", "largess", "lowes", "martin", "revenge"}
)
_SHORT_FORMS = {"reven": "revenue"}
_TOKEN_WORD_RE = re.compile(r"[A-Za-z]+")


def _is_one_typo(word: str, target: str) -> bool:
    """True when one letter was added, dropped or replaced, or two neighbours were swapped."""
    if abs(len(word) - len(target)) > 1:
        return False
    i = 0
    while i < min(len(word), len(target)) and word[i] == target[i]:
        i += 1
    a, b = word[i:], target[i:]
    return a[1:] == b or a == b[1:] or a[1:] == b[1:] or (a[:2] == b[:2][::-1] and a[2:] == b[2:])


def normalize_query_text(question: str) -> str:
    """Fix misspelled finance words. Other words, tickers and numbers are left alone."""

    def _fix(match: re.Match[str]) -> str:
        word = match.group(0)
        low = word.lower()
        if low in _SHORT_FORMS:
            return _SHORT_FORMS[low]
        if len(low) < 5 or low in _FINANCE_VOCAB or low in _REAL_WORDS:
            return word
        if word.isupper() and len(word) <= 5:
            return word
        fixed = next((v for v in _FINANCE_VOCAB if v[0] == low[0] and _is_one_typo(low, v)), None)
        if not fixed:
            return word
        return fixed.capitalize() if word[0].isupper() else fixed

    return _TOKEN_WORD_RE.sub(_fix, question.strip())


_ADVICE_RE = re.compile(
    r"\b(should i (?:buy|sell|invest|purchase)|stock pick|recommend|price target|multibagger"
    r"|buy or sell|which stock|my savings)\b"
    r"|\b(?:should|good|better|safe|wise|smart|worth|want|best|time|how to|where to)\b[^?.]*\binvest(?:ing)? in\b"
    r"|^\W*invest(?:ing)? in\b",
    re.IGNORECASE,
)
_CALC_RE = re.compile(
    r"\b(growth|margin|cagr|debt[- ]to[- ]equity|ratio|percentage|percent|yoy|change|difference)\b",
    re.IGNORECASE,
)
_COMPARE_RE = re.compile(
    r"\b(compare|versus|vs\.?|between|rank|higher|lower|best|worst|highest|lowest|largest|biggest|smallest|most|least|top)\b",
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
    "sales": "revenue",
    "net income": "net profit",
}


@dataclass
class QueryAnalysis:
    intent: QueryIntent
    companies: list[str] = field(default_factory=list)
    fiscal_years: list[str] = field(default_factory=list)
    metrics: list[str] = field(default_factory=list)
    subqueries: list[str] = field(default_factory=list)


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

    companies = list(explicit_companies or CompanyIndex().find(cleaned_question)[0])
    if explicit_years:
        years = [normalize_fiscal_year(y) for y in explicit_years]
    else:
        years = read_period(question)[0].years

    # Metrics, used to word the passage searches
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
