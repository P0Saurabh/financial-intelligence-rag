"""Match the companies named in a question to the companies in the library."""

from __future__ import annotations

import re

from app.schemas.documents import DocumentMetadata

_ALIAS_GROUPS: dict[str, tuple[str, ...]] = {
    "TCS": ("tcs", "tata consultancy", "tata consultancy services"),
    "Infosys": ("infosys", "infy"),
    "Wipro": ("wipro",),
}
# Tickers that are also words. In a question typed in capitals they are read as words.
_WORD_TICKERS = frozenset(
    {"A", "ALL", "ARE", "BIG", "CAN", "CAR", "CASH", "CAT", "COST", "FAST", "HAS", "IT", "KEY"}
    | {"LOW", "MA", "MS", "NET", "NOW", "ON", "OPEN", "OR", "SHOP", "SO"}
)
_SUFFIX_RE = re.compile(
    r"[\s,]+(?:limited|ltd|inc|incorporated|corp|corporation|plc|llc|co|company|group|holdings"
    r"|platforms|technology|technologies|systems|services)\.?$",
    re.IGNORECASE,
)


def _short_name(name: str) -> str:
    """Drop legal and generic endings: "Infosys Limited" becomes "Infosys"."""
    short = name.strip()
    while True:
        trimmed = _SUFFIX_RE.sub("", short)
        if trimmed == short or len(trimmed) < 3:
            return short
        short = trimmed


def _pattern(alias: str) -> str:
    escaped = re.escape(alias).replace(r"\&", "(?:&|and)")
    return r"(?<!\w)" + escaped + r"(?:'s?)?(?!\w)"


class CompanyIndex:
    def __init__(self, docs: list[DocumentMetadata] | None = None) -> None:
        docs = docs or []
        self.tickers: dict[str, str] = {}
        self.names: dict[str, str] = {}
        # Exact names win over shortened ones; the newest document wins over older ones.
        for name in [d.company for d in docs]:
            self.names.setdefault(name.strip().lower(), name)
        for name in [d.company for d in docs]:
            self.names.setdefault(_short_name(name).lower(), name)
        for doc in docs:
            if doc.ticker.strip():
                ticker = doc.ticker.strip().upper()
                self.tickers.setdefault(ticker, self.names.get(ticker.lower(), doc.company))
        for canonical, aliases in _ALIAS_GROUPS.items():
            target = next((self.names[a] for a in aliases if a in self.names), None)
            target = target or next(
                (self.tickers[a.upper()] for a in aliases if a.upper() in self.tickers), canonical
            )
            for alias in aliases:
                self.names.setdefault(alias, target)

    def resolve(self, name: str) -> str:
        """Library name for a company name or ticker, or the name unchanged."""
        key = name.strip()
        return self.names.get(key.lower()) or self.tickers.get(key.upper()) or key

    def find(self, question: str) -> tuple[list[str], str]:
        """Return the companies named, in order, and the question without their names.

        Tickers must be in capitals, because NOW, COST and CAT are also ordinary words.
        """
        found: list[tuple[int, str]] = []
        all_caps = question.isupper()

        def take(alias: str, company: str, flags: int) -> None:
            nonlocal question
            for match in re.finditer(_pattern(alias), question, flags):
                found.append((match.start(), company))
                blank = " " * len(match.group(0))
                question = question[: match.start()] + blank + question[match.end() :]

        for alias in sorted(self.names, key=len, reverse=True):
            take(alias, self.names[alias], re.IGNORECASE)
        for ticker in sorted(self.tickers, key=len, reverse=True):
            if not (all_caps and ticker in _WORD_TICKERS):
                take(ticker, self.tickers[ticker], 0)
        return list(dict.fromkeys(company for _, company in sorted(found))), question
