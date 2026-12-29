"""Three explainable chunking strategies preserving document/page provenance:

- Fixed-size chunker (V1 baseline)
- Recursive paragraph/sentence chunker (V2)
- Section- and table-aware chunker (V3+)
"""

from __future__ import annotations

import re

from app.parsing.pdf_parser import ParsedPage
from app.schemas.documents import ChunkEvidence, DocumentMetadata

_HEADING_RE = re.compile(r"^(?:\d+(?:\.\d+)*\s+)?[A-Z][A-Za-z0-9 ,&\-/]{3,70}$")

_AMOUNT_RE = re.compile(r"\d,\d{2,3}(?!\d)|(?<![\w-])-?(?!(?:19|20)\d{2}$)\d+$")


def _is_heading(line: str) -> bool:
    """Short title-like lines are headings, unless they are a row that ends in an amount."""
    if not _HEADING_RE.match(line) or _AMOUNT_RE.search(line):
        return False
    return line.isupper() or len(line.split()) <= 7


def _make_evidence_id(document_id: str, page_index: int, chunk_idx: int, kind: str = "t") -> str:
    return f"{document_id}:p{page_index}:{kind}{chunk_idx}"


def chunk_fixed_size(
    doc: DocumentMetadata,
    pages: list[ParsedPage],
    chunk_size: int = 800,
    overlap: int = 100,
) -> list[ChunkEvidence]:
    """V1 baseline: fixed character window with overlap."""
    if chunk_size <= 0:
        raise ValueError("chunk_size must be positive.")
    if overlap < 0 or overlap >= chunk_size:
        raise ValueError("overlap must be >= 0 and < chunk_size.")

    chunks: list[ChunkEvidence] = []
    step = chunk_size - overlap
    for page in pages:
        text = page.text.strip()
        if not text:
            continue
        idx = 0
        for start in range(0, len(text), step):
            snippet = text[start : start + chunk_size].strip()
            if not snippet:
                continue
            chunks.append(
                ChunkEvidence(
                    evidence_id=_make_evidence_id(doc.document_id, page.pdf_page_index, idx, "f"),
                    document_id=doc.document_id,
                    company=doc.company,
                    fiscal_year=doc.fiscal_year,
                    reporting_basis=doc.reporting_basis,
                    currency=doc.currency,
                    scale_unit=doc.scale_unit,
                    pdf_page_index=page.pdf_page_index,
                    printed_page=page.printed_page,
                    section="body",
                    chunk_type="text",
                    text=snippet,
                    metadata={"strategy": "fixed", "char_start": start},
                )
            )
            idx += 1
            if start + chunk_size >= len(text):
                break
    return chunks


def chunk_recursive(
    doc: DocumentMetadata,
    pages: list[ParsedPage],
    max_chars: int = 900,
) -> list[ChunkEvidence]:
    """V2: split by paragraphs first, packing until max_chars."""
    chunks: list[ChunkEvidence] = []
    for page in pages:
        paragraphs = [p.strip() for p in re.split(r"\n\s*\n", page.text) if p.strip()]
        buffer: list[str] = []
        buffer_len = 0
        idx = 0
        for para in paragraphs:
            if buffer and buffer_len + len(para) + 2 > max_chars:
                chunks.append(
                    ChunkEvidence(
                        evidence_id=_make_evidence_id(doc.document_id, page.pdf_page_index, idx, "r"),
                        document_id=doc.document_id,
                        company=doc.company,
                        fiscal_year=doc.fiscal_year,
                        reporting_basis=doc.reporting_basis,
                        currency=doc.currency,
                        scale_unit=doc.scale_unit,
                        pdf_page_index=page.pdf_page_index,
                        printed_page=page.printed_page,
                        section="body",
                        chunk_type="text",
                        text="\n\n".join(buffer),
                        metadata={"strategy": "recursive"},
                    )
                )
                idx += 1
                buffer = []
                buffer_len = 0
            buffer.append(para)
            buffer_len += len(para) + 2
        if buffer:
            chunks.append(
                ChunkEvidence(
                    evidence_id=_make_evidence_id(doc.document_id, page.pdf_page_index, idx, "r"),
                    document_id=doc.document_id,
                    company=doc.company,
                    fiscal_year=doc.fiscal_year,
                    reporting_basis=doc.reporting_basis,
                    currency=doc.currency,
                    scale_unit=doc.scale_unit,
                    pdf_page_index=page.pdf_page_index,
                    printed_page=page.printed_page,
                    section="body",
                    chunk_type="text",
                    text="\n\n".join(buffer),
                    metadata={"strategy": "recursive"},
                )
            )
    return chunks


def chunk_section_and_table_aware(
    doc: DocumentMetadata,
    pages: list[ParsedPage],
    max_chars: int = 1000,
) -> list[ChunkEvidence]:
    """V3+: track active section heading and emit table rows with preserved headers."""
    chunks: list[ChunkEvidence] = []
    current_section = "overview"

    for page in pages:
        idx = 0
        lines = page.text.splitlines()
        buffer: list[str] = []
        buffer_len = 0
        headings: list[str] = []  # headings with no text under them yet

        def _flush_text() -> None:
            nonlocal idx, buffer, buffer_len
            if not buffer:
                return
            text = "\n".join(buffer).strip()
            if text:
                chunks.append(
                    ChunkEvidence(
                        evidence_id=_make_evidence_id(
                            doc.document_id, page.pdf_page_index, idx, "s"
                        ),
                        document_id=doc.document_id,
                        company=doc.company,
                        fiscal_year=doc.fiscal_year,
                        reporting_basis=doc.reporting_basis,
                        currency=doc.currency,
                        scale_unit=doc.scale_unit,
                        pdf_page_index=page.pdf_page_index,
                        printed_page=page.printed_page,
                        section=current_section,
                        chunk_type="text",
                        text=f"[{current_section}]\n{text}",
                        metadata={"strategy": "section_table_aware"},
                    )
                )
                idx += 1
            buffer = []
            buffer_len = 0

        def _add_line(line: str) -> None:
            nonlocal buffer_len
            if buffer_len + len(line) + 1 > max_chars:
                _flush_text()
            buffer.append(line)
            buffer_len += len(line) + 1

        for line in lines:
            stripped = line.strip()
            if not stripped:
                continue
            if _is_heading(stripped):
                _flush_text()
                headings.append(stripped)
                current_section = stripped
                continue
            # The last heading labels the chunk; earlier ones would otherwise be lost.
            for text_line in [*headings[:-1], stripped]:
                _add_line(text_line)
            headings = []
        for heading in headings:
            _add_line(heading)
        _flush_text()

        # Preserve extracted tables with header line on every emitted table chunk
        for t_idx, table in enumerate(page.tables):
            if not table or len(table) < 2:
                continue
            header = " | ".join(str(cell).strip() for cell in table[0])
            table_id = f"{doc.document_id}:p{page.pdf_page_index}:tbl{t_idx}"
            rows_text = [
                " | ".join(str(cell).strip() for cell in row)
                for row in table[1:]
                if any(str(cell).strip() for cell in row)
            ]
            if not rows_text:
                continue
            rendered = (
                f"[{current_section}] Table ({doc.currency}, {doc.scale_unit}, "
                f"{doc.reporting_basis.value}, {doc.fiscal_year})\n"
                f"Header: {header}\n" + "\n".join(rows_text)
            )
            chunks.append(
                ChunkEvidence(
                    evidence_id=_make_evidence_id(
                        doc.document_id, page.pdf_page_index, t_idx, "tbl"
                    ),
                    document_id=doc.document_id,
                    company=doc.company,
                    fiscal_year=doc.fiscal_year,
                    reporting_basis=doc.reporting_basis,
                    currency=doc.currency,
                    scale_unit=doc.scale_unit,
                    pdf_page_index=page.pdf_page_index,
                    printed_page=page.printed_page,
                    section=current_section,
                    chunk_type="table",
                    table_id=table_id,
                    text=rendered,
                    metadata={"strategy": "section_table_aware", "row_count": len(rows_text)},
                )
            )
    return chunks
