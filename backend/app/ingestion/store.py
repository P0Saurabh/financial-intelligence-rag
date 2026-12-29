"""SQLite persistence for document metadata, chunks, structured facts, and research runs."""

from __future__ import annotations

import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager, nullcontext
from decimal import Decimal
from pathlib import Path
from typing import Any

from app.schemas.documents import (
    ChunkEvidence,
    DocumentMetadata,
    FinancialFact,
    ReportingBasis,
)


class MetadataStore:
    """Lightweight, zero-daemon SQLite store with foreign-key cascading deletes."""

    def __init__(self, db_path: Path | str) -> None:
        self.db_path = str(db_path)
        if self.db_path != ":memory:":
            Path(self.db_path).parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    @contextmanager
    def _connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path)
        try:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA foreign_keys = ON;")
            conn.execute("PRAGMA busy_timeout = 5000;")
            with conn:
                yield conn
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS documents (
                    document_id TEXT PRIMARY KEY,
                    company TEXT NOT NULL,
                    ticker TEXT NOT NULL DEFAULT '',
                    period_start TEXT,
                    period_end TEXT,
                    fiscal_year TEXT NOT NULL,
                    reporting_basis TEXT NOT NULL,
                    currency TEXT NOT NULL,
                    scale_unit TEXT NOT NULL,
                    publication_date TEXT,
                    source_url TEXT,
                    filename TEXT NOT NULL,
                    sha256_checksum TEXT NOT NULL UNIQUE,
                    parser_version TEXT NOT NULL,
                    page_count INTEGER NOT NULL DEFAULT 0,
                    low_quality_pages TEXT NOT NULL DEFAULT '[]',
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS chunks (
                    evidence_id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    company TEXT NOT NULL,
                    fiscal_year TEXT NOT NULL,
                    reporting_basis TEXT NOT NULL,
                    currency TEXT NOT NULL,
                    scale_unit TEXT NOT NULL,
                    pdf_page_index INTEGER NOT NULL,
                    printed_page TEXT,
                    section TEXT NOT NULL,
                    chunk_type TEXT NOT NULL,
                    table_id TEXT,
                    row_label TEXT,
                    column_label TEXT,
                    text TEXT NOT NULL,
                    metadata_json TEXT NOT NULL DEFAULT '{}',
                    FOREIGN KEY (document_id) REFERENCES documents(document_id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS financial_facts (
                    fact_id TEXT PRIMARY KEY,
                    document_id TEXT NOT NULL,
                    company TEXT NOT NULL,
                    fiscal_year TEXT NOT NULL,
                    metric TEXT NOT NULL,
                    value TEXT NOT NULL,
                    currency TEXT NOT NULL,
                    scale_unit TEXT NOT NULL,
                    reporting_basis TEXT NOT NULL,
                    evidence_id TEXT NOT NULL,
                    pdf_page_index INTEGER NOT NULL,
                    printed_page TEXT,
                    notes TEXT,
                    FOREIGN KEY (document_id) REFERENCES documents(document_id) ON DELETE CASCADE
                );

                CREATE TABLE IF NOT EXISTS corpus_version (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL);
                INSERT OR IGNORE INTO corpus_version VALUES (1, 0);
                CREATE TRIGGER IF NOT EXISTS chunks_insert_revision AFTER INSERT ON chunks BEGIN UPDATE corpus_version SET revision=revision+1 WHERE id=1; END;
                CREATE TRIGGER IF NOT EXISTS chunks_update_revision AFTER UPDATE ON chunks BEGIN UPDATE corpus_version SET revision=revision+1 WHERE id=1; END;
                CREATE TRIGGER IF NOT EXISTS chunks_delete_revision AFTER DELETE ON chunks BEGIN UPDATE corpus_version SET revision=revision+1 WHERE id=1; END;

                CREATE TABLE IF NOT EXISTS research_runs (
                    research_id TEXT PRIMARY KEY,
                    version TEXT NOT NULL,
                    question TEXT NOT NULL,
                    response_json TEXT NOT NULL,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                """
            )

    def chunk_count(self) -> int:
        with self._connect() as conn:
            return int(conn.execute("SELECT COUNT(*) FROM chunks").fetchone()[0])

    def corpus_revision(self) -> int:
        with self._connect() as conn:
            return int(conn.execute("SELECT revision FROM corpus_version WHERE id=1").fetchone()[0])

    def ingest_atomic(self, doc, chunks, facts, replace=False):
        """Store a document in one transaction. `replace` first drops its old chunks and facts."""
        with self._connect() as conn:
            self.upsert_document(doc, connection=conn)
            if replace:
                conn.execute("DELETE FROM chunks WHERE document_id = ?", (doc.document_id,))
                conn.execute("DELETE FROM financial_facts WHERE document_id = ?", (doc.document_id,))
            self.add_chunks(chunks, connection=conn)
            self.add_facts(facts, connection=conn)
        return doc

    def get_by_checksum(self, sha256_checksum: str) -> DocumentMetadata | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM documents WHERE sha256_checksum = ?", (sha256_checksum,)
            ).fetchone()
        return self._row_to_document(row) if row else None

    def upsert_document(self, doc: DocumentMetadata, connection=None) -> DocumentMetadata:
        with nullcontext(connection) if connection is not None else self._connect() as conn:
            conn.execute(
                """
                INSERT INTO documents (
                    document_id, company, ticker, period_start, period_end,
                    fiscal_year, reporting_basis, currency, scale_unit,
                    publication_date, source_url, filename, sha256_checksum,
                    parser_version, page_count, low_quality_pages, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(document_id) DO UPDATE SET
                    fiscal_year=excluded.fiscal_year,
                    sha256_checksum=excluded.sha256_checksum,
                    parser_version=excluded.parser_version,
                    page_count=excluded.page_count,
                    low_quality_pages=excluded.low_quality_pages
                """,
                (
                    doc.document_id,
                    doc.company,
                    doc.ticker,
                    doc.period_start,
                    doc.period_end,
                    doc.fiscal_year,
                    doc.reporting_basis.value,
                    doc.currency,
                    doc.scale_unit,
                    doc.publication_date,
                    doc.source_url,
                    doc.filename,
                    doc.sha256_checksum,
                    doc.parser_version,
                    doc.page_count,
                    json.dumps(doc.low_quality_pages),
                    doc.created_at,
                ),
            )
        return doc

    def list_documents(self) -> list[DocumentMetadata]:
        with self._connect() as conn:
            rows = conn.execute("SELECT * FROM documents ORDER BY created_at DESC").fetchall()
        return [self._row_to_document(r) for r in rows]

    def get_document(self, document_id: str) -> DocumentMetadata | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM documents WHERE document_id = ?", (document_id,)
            ).fetchone()
        return self._row_to_document(row) if row else None

    def delete_document(self, document_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM documents WHERE document_id = ?", (document_id,))
            if cur.rowcount > 0:
                # Research results embed source text; purge cached runs on deletion.
                conn.execute("DELETE FROM research_runs")
            return cur.rowcount > 0

    def add_chunks(self, chunks: list[ChunkEvidence], connection=None) -> None:
        if not chunks:
            return
        with nullcontext(connection) if connection is not None else self._connect() as conn:
            conn.executemany(
                """
                INSERT OR REPLACE INTO chunks (
                    evidence_id, document_id, company, fiscal_year, reporting_basis,
                    currency, scale_unit, pdf_page_index, printed_page, section,
                    chunk_type, table_id, row_label, column_label, text, metadata_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        c.evidence_id,
                        c.document_id,
                        c.company,
                        c.fiscal_year,
                        c.reporting_basis.value,
                        c.currency,
                        c.scale_unit,
                        c.pdf_page_index,
                        c.printed_page,
                        c.section,
                        c.chunk_type,
                        c.table_id,
                        c.row_label,
                        c.column_label,
                        c.text,
                        json.dumps(c.metadata),
                    )
                    for c in chunks
                ],
            )

    def get_chunk(self, evidence_id: str) -> ChunkEvidence | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM chunks WHERE evidence_id = ?", (evidence_id,)
            ).fetchone()
        return self._row_to_chunk(row) if row else None

    def list_chunks(self, document_id: str | None = None) -> list[ChunkEvidence]:
        with self._connect() as conn:
            if document_id:
                rows = conn.execute(
                    "SELECT * FROM chunks WHERE document_id = ?", (document_id,)
                ).fetchall()
            else:
                rows = conn.execute("SELECT * FROM chunks").fetchall()
        return [self._row_to_chunk(r) for r in rows]

    def add_facts(self, facts: list[FinancialFact], connection=None) -> None:
        if not facts:
            return
        with nullcontext(connection) if connection is not None else self._connect() as conn:
            conn.executemany(
                """
                INSERT OR REPLACE INTO financial_facts (
                    fact_id, document_id, company, fiscal_year, metric, value,
                    currency, scale_unit, reporting_basis, evidence_id,
                    pdf_page_index, printed_page, notes
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                [
                    (
                        f.fact_id,
                        f.document_id,
                        f.company,
                        f.fiscal_year,
                        f.metric.lower(),
                        str(f.value),
                        f.currency,
                        f.scale_unit,
                        f.reporting_basis.value,
                        f.evidence_id,
                        f.pdf_page_index,
                        f.printed_page,
                        f.notes,
                    )
                    for f in facts
                ],
            )

    def query_facts(
        self,
        companies: list[str] | None = None,
        fiscal_years: list[str] | None = None,
        metrics: list[str] | None = None,
        reporting_basis: ReportingBasis | None = None,
    ) -> list[FinancialFact]:
        clauses: list[str] = []
        params: list[Any] = []
        if companies:
            placeholders = ",".join("?" for _ in companies)
            clauses.append(f"LOWER(company) IN ({placeholders})")
            params.extend(c.lower() for c in companies)
        if fiscal_years:
            placeholders = ",".join("?" for _ in fiscal_years)
            clauses.append(f"UPPER(fiscal_year) IN ({placeholders})")
            params.extend(y.upper() for y in fiscal_years)
        if metrics:
            placeholders = ",".join("?" for _ in metrics)
            clauses.append(f"LOWER(metric) IN ({placeholders})")
            params.extend(m.lower() for m in metrics)
        if reporting_basis:
            clauses.append("reporting_basis = ?")
            params.append(reporting_basis.value)

        sql = "SELECT * FROM financial_facts"
        if clauses:
            sql += " WHERE " + " AND ".join(clauses)
        with self._connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        return [
            FinancialFact(
                fact_id=r["fact_id"],
                document_id=r["document_id"],
                company=r["company"],
                fiscal_year=r["fiscal_year"],
                metric=r["metric"],
                value=Decimal(r["value"]),
                currency=r["currency"],
                scale_unit=r["scale_unit"],
                reporting_basis=ReportingBasis(r["reporting_basis"]),
                evidence_id=r["evidence_id"],
                pdf_page_index=r["pdf_page_index"],
                printed_page=r["printed_page"],
                notes=r["notes"],
            )
            for r in rows
        ]

    def save_research_run(
        self, research_id: str, version: str, question: str, response_dict: dict[str, Any]
    ) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                INSERT OR REPLACE INTO research_runs (research_id, version, question, response_json)
                VALUES (?, ?, ?, ?)
                """,
                (research_id, version, question, json.dumps(response_dict)),
            )

    def list_research_runs(self) -> list[dict[str, Any]]:
        with self._connect() as conn:
            rows = conn.execute("SELECT response_json FROM research_runs ORDER BY created_at DESC, rowid DESC LIMIT 100").fetchall()
        return [json.loads(row["response_json"]) for row in reversed(rows)]

    def get_research_run(self, research_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT response_json FROM research_runs WHERE research_id = ?",
                (research_id,),
            ).fetchone()
        return json.loads(row["response_json"]) if row else None

    @staticmethod
    def _row_to_document(row: sqlite3.Row) -> DocumentMetadata:
        return DocumentMetadata(
            document_id=row["document_id"],
            company=row["company"],
            ticker=row["ticker"],
            period_start=row["period_start"],
            period_end=row["period_end"],
            fiscal_year=row["fiscal_year"],
            reporting_basis=ReportingBasis(row["reporting_basis"]),
            currency=row["currency"],
            scale_unit=row["scale_unit"],
            publication_date=row["publication_date"],
            source_url=row["source_url"],
            filename=row["filename"],
            sha256_checksum=row["sha256_checksum"],
            parser_version=row["parser_version"],
            page_count=row["page_count"],
            low_quality_pages=json.loads(row["low_quality_pages"] or "[]"),
            created_at=row["created_at"],
        )

    @staticmethod
    def _row_to_chunk(row: sqlite3.Row) -> ChunkEvidence:
        return ChunkEvidence(
            evidence_id=row["evidence_id"],
            document_id=row["document_id"],
            company=row["company"],
            fiscal_year=row["fiscal_year"],
            reporting_basis=ReportingBasis(row["reporting_basis"]),
            currency=row["currency"],
            scale_unit=row["scale_unit"],
            pdf_page_index=row["pdf_page_index"],
            printed_page=row["printed_page"],
            section=row["section"],
            chunk_type=row["chunk_type"],
            table_id=row["table_id"],
            row_label=row["row_label"],
            column_label=row["column_label"],
            text=row["text"],
            metadata=json.loads(row["metadata_json"] or "{}"),
        )
