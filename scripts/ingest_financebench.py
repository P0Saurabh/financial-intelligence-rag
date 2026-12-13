"""Ingest the verified FinanceBench open-source sample into SQLite (`MetadataStore`).

Populates the backend's SQLite store with REAL SEC 10-K/10-Q/8-K page text from
`data/raw/financebench/financebench_open_source.jsonl` so the entire RAG pipeline
(BM25, RRF, reranker, verifier, FastAPI, Next.js UI) runs end-to-end on real data
immediately on this laptop.

NOTE: This is an *extracted-evidence corpus* (not a full multi-hundred-page PDF
retrieval index). Evaluation results must always label the track explicitly.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app.ingestion.store import MetadataStore
from app.parsing.pdf_parser import detect_printed_page
from app.schemas.documents import ChunkEvidence, DocumentMetadata, ReportingBasis

_YEAR_RE = re.compile(r"(20\d{2})")


def infer_fiscal_year(doc_name: str) -> str:
    match = _YEAR_RE.search(doc_name)
    return f"FY{match.group(1)}" if match else "FYUNKNOWN"


def main() -> None:
    src_path = ROOT / "data" / "raw" / "financebench" / "financebench_open_source.jsonl"
    if not src_path.exists():
        raise FileNotFoundError(
            f"Missing {src_path}. Download FinanceBench open source JSONL first."
        )

    db_path = ROOT / "data" / "processed" / "metadata.db"
    store = MetadataStore(db_path)

    rows = [
        json.loads(line)
        for line in src_path.read_text(encoding="utf-8").splitlines()
        if line.strip()
    ]

    docs_seen: dict[str, DocumentMetadata] = {}
    chunks: list[ChunkEvidence] = []
    eval_examples: list[dict[str, object]] = []

    for row in rows:
        fb_id = row["financebench_id"]
        company = row["company"].strip()
        doc_name = row["doc_name"].strip()
        fy = infer_fiscal_year(doc_name)
        doc_id = f"fb_{doc_name.lower()}"

        if doc_id not in docs_seen:
            checksum = hashlib.sha256(doc_id.encode("utf-8")).hexdigest()
            doc = DocumentMetadata(
                document_id=doc_id,
                company=company,
                ticker="",
                fiscal_year=fy,
                reporting_basis=ReportingBasis.CONSOLIDATED,
                currency="USD",
                scale_unit="million",
                filename=f"{doc_name}.pdf",
                sha256_checksum=checksum,
                parser_version="financebench-extracted-page",
                page_count=1,
            )
            docs_seen[doc_id] = doc
            store.upsert_document(doc)

        relevant_eids: list[str] = []
        for idx, ev in enumerate(row.get("evidence", [])):
            page_num = int(ev.get("evidence_page_num") or 0)
            full_text = (ev.get("evidence_text_full_page") or ev.get("evidence_text") or "").strip()
            if not full_text:
                continue
            eid = f"{doc_id}:p{page_num}:fb{fb_id}_{idx}"
            relevant_eids.append(eid)
            chunks.append(
                ChunkEvidence(
                    evidence_id=eid,
                    document_id=doc_id,
                    company=company,
                    fiscal_year=fy,
                    reporting_basis=ReportingBasis.CONSOLIDATED,
                    currency="USD",
                    scale_unit="million",
                    pdf_page_index=max(0, page_num),
                    printed_page=detect_printed_page(full_text),
                    section="financebench_evidence_page",
                    chunk_type="text",
                    text=full_text,
                    metadata={
                        "financebench_id": fb_id,
                        "doc_name": doc_name,
                        "question_type": row.get("question_type"),
                        "source": "financebench_open_source",
                    },
                )
            )

        eval_examples.append(
            {
                "query_id": fb_id,
                "question": row["question"],
                "expected_answer": row.get("answer"),
                "question_type": row.get("question_type"),
                "company": company,
                "fiscal_year": fy,
                "relevant_evidence_ids": relevant_eids,
            }
        )

    store.add_chunks(chunks)

    eval_path = ROOT / "data" / "processed" / "financebench_eval_set.json"
    eval_path.parent.mkdir(parents=True, exist_ok=True)
    eval_path.write_text(json.dumps(eval_examples, indent=2), encoding="utf-8")

    print(
        json.dumps(
            {
                "db_path": str(db_path),
                "documents_indexed": len(docs_seen),
                "evidence_chunks_indexed": len(chunks),
                "eval_examples_saved": len(eval_examples),
                "eval_set_path": str(eval_path),
            },
            indent=2,
        )
    )


if __name__ == "__main__":
    main()
