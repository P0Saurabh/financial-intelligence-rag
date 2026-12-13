# API Reference — Omnifex AI

**Base URL (local):** `http://localhost:8000`  
**Interactive OpenAPI / Swagger UI:** `http://localhost:8000/docs`  
**Format:** JSON (`application/json`) except PDF upload (`multipart/form-data`)

---

## Global Headers & Security

| Header | Direction | Behavior |
|---|---|---|
| `X-API-Key` | Request | Required on all routes except `/api/health`, `/docs`, `/redoc`, `/openapi.json` **when `OMNIFEX_API_KEY` is set**. Verified via constant-time `secrets.compare_digest`. |
| `X-Request-ID` | Request / Response | Echoed if supplied, otherwise generated (`req_<hex>`) for log correlation. |
| `X-Content-Type-Options` | Response | `nosniff` |
| `X-Frame-Options` | Response | `DENY` |
| `Referrer-Policy` | Response | `strict-origin-when-cross-origin` |
| `Cache-Control` | Response | `no-store` on all `/api/*` paths. |
| `Retry-After` | Response (`429`) | Seconds to wait when exceeding `RATE_LIMIT_PER_MINUTE` (default `60/min` per IP). |

### Standard Error Codes
- `400 Bad Request` — Invalid PDF signature/extension, file size exceeded, or disallowed/non-HTTPS ingestion URL.
- `401 Unauthorized` — Missing or invalid `X-API-Key` (when configured).
- `404 Not Found` — Document, research run, or evidence chunk ID does not exist.
- `409 Conflict` — Duplicate upload detected by SHA-256 checksum.
- `429 Too Many Requests` — Rate limit exceeded.

---

## Endpoints

### `GET /api/health`
Public health check (exempt from auth & rate limiting).

```json
{
  "status": "ok",
  "app_version": "0.1.0",
  "ollama_configured_model": "qwen2.5:3b",
  "embedding_model": "BAAI/bge-small-en-v1.5",
  "reranker_model": "cross-encoder/ms-marco-MiniLM-L-6-v2",
  "qdrant_mode": "local",
  "database_ready": true,
  "document_count": 87
}
```

### `POST /api/research/query`
Runs the Omnifex AI pipeline (`V1`–`V4`) with automatic typo normalization, metadata filtering, retrieval, gold-fact precedence, deterministic `Decimal` calculations, and programmatic citation verification.

**Request Body:**
```json
{
  "question": "What was TCS revenue growth and operating margin?",
  "version": "V4",
  "companies": ["TCS"],
  "fiscal_years": null,
  "reporting_basis": "consolidated",
  "top_k": 5,
  "use_llm": true
}
```

**Response Highlights:**
- `verification_label`: `supported` | `conflicting` | `insufficient` | `noncomparable`
- `abstained`: `true` when query is out-of-scope (investment advice) or lacks verified evidence
- `calculations`: exact `Decimal` traces with `formula_name`, `expression`, `result`, `unit`, and `operands[].evidence_id`
- `citations`: ranked `ChunkEvidence[]` with `pdf_page_index` (0-based), nullable `printed_page`, `currency`, `scale_unit`, and `reporting_basis`

### `POST /api/research/compare`
Structured side-by-side comparison across companies and fiscal years using `financial_facts`. Explicitly lists missing cells in `missing_data` instead of interpolating or guessing.

### `GET /api/research/{research_id}`
Retrieves a previously executed research run and full trace from SQLite.

### `GET /api/sources/{evidence_id}`
Returns the full stored evidence excerpt and provenance metadata for any citation ID.

### `POST /api/documents/upload`
`multipart/form-data` PDF upload with fields: `file`, `company`, `fiscal_year`, `ticker` (optional), `reporting_basis` (`consolidated` | `standalone`), `currency`, `scale_unit`.
Validates `%PDF-` magic bytes, extension, max size (`MAX_UPLOAD_MB`), and SHA-256 deduplication (`409` on duplicate).

### `POST /api/documents/ingest`
Validates an official HTTPS URL against `ALLOWED_INGEST_DOMAINS` and SSRF IP blocklists (requires `ENABLE_ADMIN_ENDPOINTS=true`).

### `GET /api/documents` | `GET /api/documents/{id}` | `DELETE /api/documents/{id}`
List, inspect, or delete documents. `DELETE` removes the raw PDF plus cascades to all child chunks and financial facts via SQLite foreign keys.

### `POST /api/evaluation/run` | `GET /api/evaluation/results`
`GET /api/evaluation/results` returns genuine recorded JSON evaluation files from `evaluation/results/`. Heavy benchmark runs are executed offline via `scripts/run_financebench_eval.py`.

---

## Quick PowerShell Example

```powershell
Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/research/query" `
  -ContentType "application/json" `
  -Body '{"question":"Who are you?","version":"V4","use_llm":false}'
```
