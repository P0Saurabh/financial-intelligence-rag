# Learning Note 01 — Ingestion, Provenance & Parsing

## 1. Architecture & Data Flow
`PDF upload / allowlisted HTTPS URL` → `validate_pdf_bytes` / `validate_ingest_url` → `SHA-256 dedupe` → `MetadataStore (SQLite)` → `parse_pdf_file` (PDF page index vs. printed page).

## 2. Why It Exists
Prevents malformed uploads, duplicate indexing, SSRF/untrusted downloads, and silent citation drift caused by mixing up PDF page index (0-based) with printed page numbers.

## 3. Core Intuition
- **Real example from FinanceBench:** `3M_2018_10K` has `evidence_page_num = 59` (0-based PDF index) while the printed page footer on that exact page is `60`. Preserving both separately prevents "off-by-one" broken citations.
- **Cascading deletes:** SQLite `FOREIGN KEY ... ON DELETE CASCADE` ensures deleting a document removes its metadata, chunks, and structured facts atomically.

## 4. Key Files & Functions
- `backend/app/ingestion/validator.py`: `validate_pdf_bytes`, `validate_ingest_url`, `compute_sha256`
- `backend/app/ingestion/store.py`: `MetadataStore` (`upsert_document`, `get_by_checksum`, `delete_document`, `add_chunks`, `add_facts`, `query_facts`)
- `backend/app/parsing/pdf_parser.py`: `ParsedPage`, `detect_printed_page`, `parse_pdf_file`

## 5. Common Bugs & Debugging Tips
- **Invented printed pages:** Return `None` whenever the footer isn't clearly a page number.
- **SQLite foreign keys off by default:** Always execute `PRAGMA foreign_keys = ON;` on every new connection (we do this inside `_connect()`).

## 6. 5 Interview Questions
1. Why check `%PDF-` magic bytes instead of trusting only the `.pdf` extension?
2. What is SSRF and how does `validate_ingest_url` block it?
3. Why deduplicate by SHA-256 checksum instead of filename?
4. Why distinguish `pdf_page_index` from `printed_page`?
5. Why use SQLite now instead of PostgreSQL?

## 7. Hands-On Exercise
Inspect `data/raw/financebench/financebench_open_source.jsonl` and print 5 cases where `evidence_page_num + 1` differs from the printed footer number.
