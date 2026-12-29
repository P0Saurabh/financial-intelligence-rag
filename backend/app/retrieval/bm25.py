"""Pure-Python, explainable BM25 sparse retriever with metadata filtering."""

from __future__ import annotations

import math
import re
from collections import Counter

from app.schemas.documents import ChunkEvidence, ReportingBasis

_TOKEN_RE = re.compile(r"[a-z0-9]+")


# Words that say how a question is put, not what it is about.
STOPWORDS = frozenset(
    re.findall(
        r"\S+",
        """a about an and any are as at be been by can could describe described describes did discuss discusses do
    does explain filing filings for from give had has have how i in into is it its me much of on or our per
    please provide relying report reports response s said say says shown tell that the their them there these
    they this those to us using was we were what when where which who why will with would year years you
    your""",
    )
)
# Longest first. A word keeps at least four letters, so short words are left alone.
_ENDINGS = (
    "itively", "itions", "itive", "ition", "itors", "itor", "ations", "ation", "ating", "ated", "ates", "ate",
    "ments", "ment", "ions", "ion", "ings", "ing", "ies", "ers", "ive", "ed", "er", "es", "e", "s", "y",
)


def stem(word: str) -> str:
    """Group forms of a word: competition, competitive, competitors and compete."""
    if word.isalpha():
        for ending in _ENDINGS:
            if word.endswith(ending) and len(word) - len(ending) >= 4:
                return word[: -len(ending)]
    return word


def tokenize(text: str) -> list[str]:
    """Search terms of a text, without filler words and grouped by word family."""
    return [stem(w) for w in _TOKEN_RE.findall(text.lower()) if w not in STOPWORDS]


def matches_filters(
    chunk: ChunkEvidence,
    companies: list[str] | None = None,
    fiscal_years: list[str] | None = None,
    reporting_basis: ReportingBasis | None = None,
) -> bool:
    if companies:
        allowed_companies = {c.lower() for c in companies}
        if chunk.company.lower() not in allowed_companies:
            return False
    if fiscal_years:
        allowed_years = {y.upper() for y in fiscal_years}
        if chunk.fiscal_year.upper() not in allowed_years:
            return False
    return not (reporting_basis and chunk.reporting_basis != reporting_basis)


class BM25Retriever:
    """Okapi BM25 retriever (k1=1.5, b=0.75) with explicit IDF and term-frequency math."""

    def __init__(self, chunks: list[ChunkEvidence], k1: float = 1.5, b: float = 0.75) -> None:
        self.chunks = list(chunks)
        self.k1 = k1
        self.b = b
        self._doc_tokens: list[list[str]] = [tokenize(c.text) for c in self.chunks]
        self._doc_freqs: list[Counter[str]] = [Counter(tokens) for tokens in self._doc_tokens]
        self._doc_lengths: list[int] = [len(tokens) for tokens in self._doc_tokens]
        self._avgdl: float = (
            sum(self._doc_lengths) / len(self._doc_lengths) if self._doc_lengths else 0.0
        )
        self._df: Counter[str] = Counter()
        for freq in self._doc_freqs:
            for term in freq:
                self._df[term] += 1

    def _idf(self, term: str) -> float:
        n_docs = len(self.chunks)
        df = self._df.get(term, 0)
        return math.log(1.0 + (n_docs - df + 0.5) / (df + 0.5))

    def search(
        self,
        query: str,
        top_k: int = 10,
        companies: list[str] | None = None,
        fiscal_years: list[str] | None = None,
        reporting_basis: ReportingBasis | None = None,
    ) -> list[ChunkEvidence]:
        q_tokens = tokenize(query)
        # Every passage is from the companies asked about, so their names tell passages apart by accident only.
        names = {t for company in companies or [] for t in tokenize(company)}
        q_tokens = [t for t in q_tokens if t not in names] or q_tokens
        if not q_tokens or not self.chunks:
            return []

        scored: list[tuple[float, ChunkEvidence]] = []
        filter_tiny = len(self.chunks) > 20
        figure_terms = {stem(w) for w in ("revenue", "profit", "margin", "debt", "growth", "income", "cash")}
        for idx, chunk in enumerate(self.chunks):
            if filter_tiny and len(chunk.text.strip()) < 45:
                continue
            if not matches_filters(chunk, companies, fiscal_years, reporting_basis):
                continue
            tf_map = self._doc_freqs[idx]
            dl = self._doc_lengths[idx]
            score = 0.0
            for term in q_tokens:
                tf = tf_map.get(term, 0)
                if tf == 0:
                    continue
                idf = self._idf(term)
                denom = tf + self.k1 * (1.0 - self.b + self.b * (dl / (self._avgdl or 1.0)))
                score += idf * ((tf * (self.k1 + 1.0)) / denom)
            if score > 0.0:
                if not set(q_tokens).isdisjoint(tokenize(chunk.section)):
                    score *= 1.3  # the section is about it, not only the sentence
                # Light boost for chunks with concrete numeric figures on financial queries
                if any(ch.isdigit() for ch in chunk.text) and not figure_terms.isdisjoint(q_tokens):
                    score *= 1.15
                scored.append((score, chunk.model_copy(update={"score": round(score, 6)})))

        scored.sort(key=lambda item: item[0], reverse=True)
        return [chunk for _, chunk in scored[:top_k]]
