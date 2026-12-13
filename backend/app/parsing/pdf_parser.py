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
        version = f"pymupdf-{getattr(pymupdf, '__version__', 'unknown')}"
        for idx, page in enumerate(doc):
            text = (page.get_text("text") or "").strip()
            low_quality = len(text) < _MIN_MEANINGFUL_CHARS
            pages.append(
                ParsedPage(
                    pdf_page_index=idx,
                    printed_page=detect_printed_page(text),
                    text=text,
                    low_quality=low_quality,
                )
            )
    return pages, version
