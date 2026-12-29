"""PDF parser wrapper preserving PDF page index vs. printed page labels.

Uses PyMuPDF (`fitz`) when installed. Flags pages with very low extracted
text density as candidates for OCR or manual review instead of guessing.
"""

from __future__ import annotations

import re
from dataclasses import dataclass, field
from pathlib import Path

_MIN_MEANINGFUL_CHARS = 40
_PRINTED_PAGE_RE = re.compile(r"^(?:page\s*)?(\d{1,4})\s*$", re.IGNORECASE)


@dataclass
class ParsedPage:
    pdf_page_index: int  # 0-based
    printed_page: str | None
    text: str
    low_quality: bool = False
    tables: list[list[list[str]]] = field(default_factory=list)


def detect_printed_page(text: str) -> str | None:
    """Conservatively detect a printed page number from the last non-empty line.

    Returns None when uncertain — never invents printed page numbers.
    """
    lines = [line.strip() for line in text.splitlines() if line.strip()]
    if not lines:
        return None
    match = _PRINTED_PAGE_RE.match(lines[-1])
    return match.group(1) if match else None


def _find_tables(page):
    # Newer PyMuPDF versions run a slow layout model on every page unless told not to.
    try:
        return page.find_tables(use_layout=False)
    except TypeError:
        return page.find_tables()


def parse_pdf_file(pdf_path: Path) -> tuple[list[ParsedPage], str]:
    """Parse a PDF using PyMuPDF (`pymupdf`).

    Returns (pages, parser_version). Raises RuntimeError if PyMuPDF is missing.
    """
    try:
        import pymupdf  # type: ignore[import-not-found]
    except ImportError:
        try:
            import fitz as pymupdf  # type: ignore[import-not-found]
        except ImportError as exc:
            raise RuntimeError(
                "PyMuPDF is not installed. Install optional extras: pip install pymupdf"
            ) from exc

    pages: list[ParsedPage] = []
    with pymupdf.open(str(pdf_path)) as doc:
        if doc.needs_pass or len(doc) > 1000:
            raise ValueError("Encrypted PDFs and PDFs over 1000 pages are not supported.")
        version = f"pymupdf-{getattr(pymupdf, '__version__', 'unknown')}"
        for idx, page in enumerate(doc):
            text = (page.get_text("text") or "").strip()
            if len(text) > 500_000:
                raise ValueError("Page contains excessive text.")
            low_quality = len(text) < _MIN_MEANINGFUL_CHARS
            tables = []
            # Table recovery is best-effort, and never constitutes verified cell interpretation.
            if hasattr(page, "find_tables") and re.search(
                r"revenue|profit|equity|cash flow|balance sheet|debt", text, re.IGNORECASE
            ):
                try:
                    tables = [
                        [
                            [(str(cell) if cell is not None else "") for cell in row]
                            for row in table.extract()
                        ]
                        for table in _find_tables(page).tables[:20]
                    ]
                except (ValueError, RuntimeError, AttributeError):
                    tables = []
            pages.append(
                ParsedPage(
                    pdf_page_index=idx,
                    printed_page=detect_printed_page(text),
                    text=text,
                    low_quality=low_quality,
                    tables=tables,
                )
            )
    return pages, version
