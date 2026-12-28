# API Reference — Omnifex AI

**Base URL (local):** `http://localhost:8000`  
**Live OpenAPI / Swagger UI:** `http://localhost:8000/docs`  
**Content types:** `application/json` (default) and `multipart/form-data` (PDF upload)

This reference matches the live route definitions in `backend/app/api/routes.py` and the middleware in `backend/app/main.py`.

---

## 1. Authentication, Headers & Concurrency

Omnifex AI supports three runtime modes controlled by environment variables: **Legacy/Private**, **Public Read-Only Demo** (`PUBLIC_READONLY_DEMO=true`), and **Customer Workspace Pilot** (`SAAS_MODE=true`).

| Header | Scope | Description |
|---|---|---|
| `X-API-Key` | Customer / legacy | Required on protected routes when `OMNIFEX_API_KEY` is set (constant-time `secrets.compare_digest`). Public paths: `/api/health`, `/docs`, `/redoc`, `/openapi.json`. |
| `Authorization: Bearer <token>` | SaaS pilot | Session token returned by `POST /api/auth/login` (12h TTL, stored only as SHA-256 hash in `accounts.sqlite3`). |
| `X-Admin-Key` | Operator (`/api/admin/*`, writes) | Required when `OMNIFEX_ADMIN_KEY` is set (mandatory and distinct from `OMNIFEX_API_KEY` in `production` when `ENABLE_ADMIN_ENDPOINTS=true`). |
| `X-Request-ID` | Request / Response | Echoed if provided, otherwise generated (`req_<hex>`). |

**Standard response headers:** `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store` on `/api/*`.

### Error Codes
- `400 Bad Request` — Invalid PDF signature/extension, file size exceeded, disallowed/non-HTTPS URL, or incorrect current password.
- `401 Unauthorized` — Missing/invalid `X-API-Key`, Bearer session, or sign-in required in SaaS mode.
- `403 Forbidden` — Operator console disabled, missing/invalid `X-Admin-Key`, or personal workspace required.
- `404 Not Found` — Missing document, research run, evidence chunk, account, or pending fact; or account mode disabled / history disabled in public demo.
- `409 Conflict` — Duplicate PDF checksum or existing account email.
- `422 Unprocessable Entity` — Invalid request body, company/`FY####`/currency/scale, unparseable PDF, or approving a fact without `source_checked: true` and matching provenance.
- `429 Too Many Requests` — Per-IP sliding-window rate limit exceeded (`Retry-After` header) **or** both concurrent query slots still busy after a 3 second wait (`BoundedSemaphore(2)`). Requests that fail authentication count towards the limit.
- `503 Service Unavailable` — The database is busy (`Retry-After` header).

---

## 2. Health & Research Endpoints

### `GET /api/health`
Public liveness and capability summary. Does not reveal private corpus counts to unauthenticated callers in SaaS mode.

Returns: `status`, `app_version`, `ollama_configured_model`, `embedding_model`, `reranker_model`, `qdrant_mode`, `database_ready`, `document_count`, `dense_enabled`, `langgraph_enabled`, `admin_enabled`, `auth_required`, `saas_mode`.

### `POST /api/research/query`
Executes the research pipeline (`V1`–`V4`) with bounded concurrency (`2` slots). In SaaS mode, increments the account's query counter and persists history inside that account's isolated SQLite database. If `ENABLE_LANGGRAPH=true` and `version == "V4"`, invokes the compiled LangGraph app.

```json
{
  "question": "What was TCS revenue growth and operating margin?",
  "version": "V4",
  "companies": ["TCS"],
  "fiscal_years": null,
  "reporting_basis": "consolidated",
  "top_k": 5,
  "use_llm": false
}
```

Key response fields: `research_id`, `version`, `intent`, `subqueries`, `answer`, `verification_label` (`supported` | `conflicting` | `insufficient` | `noncomparable`), `verification_findings`, `citations`, `calculations`, `retry_count`, `abstained`, `warnings`, `latency_ms`.

`facts` lists every verified figure used in the answer, once each, in the order it was used. A question with several metrics lists them all. Each item has `fact_id`, `company`, `fiscal_year`, `metric`, `value`, `currency`, `scale_unit`, `reporting_basis`, `evidence_id`, `pdf_page_index`, `printed_page` and `notes`. When `abstained` is true it holds only the figures that were found, and can be empty.

When `abstained` is true, the first line of `answer` is the reason: the filing is not in the library, the figure is not on record, it was read but not yet approved, or it does not agree with its source. The lines after it repeat the figures that were found.

**How a question is read**

- A figure is `supported` only when every word was understood. Otherwise `abstained` is true and `answer` names the words that were not, for example `'deferred'` or a company that is not in the library. Passages are still returned in `citations`.
- Years can be written `FY2026`, `FY26`, `FY'26`, `fiscal 2026`, `2026`, `FY2022-2026` or `FY2022 to FY2026`. "The last 3 years" and "since 2022" end at the latest year on record; growth over the last N years is measured from the year before them. `FY2025-26` means the single fiscal year FY2026, and a warning says so. Quarters and half years are declined.
- With no year, the latest fiscal year is used. Growth then compares the latest two years. CAGR covers every year on record.
- Company names match in any case. Tickers must be in capitals, because `NOW` and `COST` are also words.
- `companies` accepts names or tickers. If the question names a company or year that `companies` or `fiscal_years` leaves out, the answer abstains.
- An amount asked for "in crore", "in lakh crore", "in million" or another unit is still returned as filed. The same amount in the unit asked for is given in `warnings`, as is a change between two years. The web app shows the unit asked for first and the filed amount under it.
- Currencies are never converted. Debt to equity is declined when equity is negative.

### `POST /api/research/compare`
Side-by-side comparison across companies/years/metrics using only **deduplicated, source-verified facts** (`fact_matches_source`). Missing cells are returned as `null` and listed in `missing_data`; `missing_reasons` says in plain sentences why they are missing (no filing, not checked yet, or not on record). Mixed currencies emit a warning instead of converting silently. `companies` accepts names or tickers and is returned as sent. `fiscal_years` accepts the same forms as a question and is returned as `FY####` without repeats.

### `GET /api/research/runs`
Lists saved research runs inside the authenticated customer's personal workspace (**SaaS mode only**; returns `403` otherwise).

### `GET /api/research/{research_id}`
Returns a saved research run JSON by ID. Disabled (`404`) when `PUBLIC_READONLY_DEMO=true`.

### `GET /api/sources/{evidence_id}`
Returns the full `ChunkEvidence` record and provenance metadata for an evidence ID inside the active workspace.

---

## 3. Document Endpoints

| Method | Path | Auth | Behavior |
|---|---|---|---|
| `GET` | `/api/documents` | Workspace / API key | List indexed documents in active workspace. |
| `GET` | `/api/documents/{document_id}` | Workspace / API key | Fetch metadata for one document. |
| `POST` | `/api/documents/upload` | Customer session (SaaS) or Operator (`X-Admin-Key`) | `multipart/form-data` (`file`, `company`, `fiscal_year` as `FY####`, optional `ticker`, `reporting_basis`, 3-letter `currency`, valid `scale_unit`). Bounded read, `%PDF-` signature check, SHA-256 dedupe, PyMuPDF parse, chunking, fact extraction, atomic SQLite ingest; deletes temp file on failure. |
| `POST` | `/api/documents/ingest` | Operator (`X-Admin-Key`) | Validates an official HTTPS URL against `ALLOWED_INGEST_DOMAINS` (validation only; no automatic remote download). |
| `DELETE` | `/api/documents/{document_id}` | Customer session (SaaS) or Operator (`X-Admin-Key`) | Deletes document, cascades child chunks/facts, clears research snapshots, and deletes raw PDF file. |

---

## 4. Customer Auth Endpoints (SaaS Mode)

Return `404` when `SAAS_MODE=false`.

| Method | Path | Body / Headers | Behavior |
|---|---|---|---|
| `POST` | `/api/auth/login` | `{ email, password }` | Returns `{ token }` (12h session TTL). |
| `GET` | `/api/auth/me` | `Authorization: Bearer <token>` | Returns active account summary (never password hash/salt). |
| `POST` | `/api/auth/logout` | `Authorization: Bearer <token>` | Revokes the session token. |
| `POST` | `/api/auth/password` | `{ current_password, new_password }` (`min_length=12`) | Updates salted PBKDF2-HMAC-SHA256 hash and revokes **all** sessions for that account. |

---

## 5. Operator / Admin Endpoints (`/api/admin/*` & `/api/evaluation/*`)

All require `ENABLE_ADMIN_ENDPOINTS=true` and valid `X-Admin-Key` (when configured; mandatory in production).

| Method | Path | Behavior |
|---|---|---|
| `GET` | `/api/admin/overview` | Returns root workspace counts (`document_count`, `chunk_count`, `fact_count`, `pending_review`) and active feature flags. Never reads customer SaaS corpora. |
| `GET` | `/api/admin/accounts` | Lists provisioned customer accounts (metadata & query counts only). |
| `POST` | `/api/admin/accounts` | Creates a new customer workspace (`{ email, workspace, password }` with `min_length=12`); optionally seeds from curated `SAAS_SEED_DB` (documents/chunks/facts only — zero research history). |
| `PATCH` | `/api/admin/accounts/{account_id}` | Enables/disables an account (`{ active: bool }`); disabling immediately revokes all sessions. |
| `GET` | `/api/admin/facts/pending` | Lists up to 100 pending `regex_extracted` facts alongside their source chunk, the name of the file and whether the original PDF is stored (`original_stored`). |
| `POST` | `/api/admin/facts/{fact_id}/review` | Approves (`{ approved: true, source_checked: true }`) or rejects (`{ approved: false }`) a pending fact. Approval re-checks `fact_matches_source`. |
| `POST` | `/api/admin/facts/{fact_id}/restore` | Undoes an approval or a rejection. The fact is pending again and answers stop using it. |
| `GET` | `/api/admin/documents/{document_id}/file` | Returns the stored original PDF, for checking a pending fact. 404 when no file is stored, for example for SEC XBRL records. |
| `POST` | `/api/evaluation/run` | Placeholder instructing operators to run `evaluation/experiments/runner.py` offline. |
| `GET` | `/api/evaluation/results` | Returns the scores of each run recorded in `evaluation/results/`. The answers to single questions (`records`) stay in the files. |

---

## 6. Quick PowerShell Smoke Check

```powershell
# Public health check
Invoke-RestMethod "http://localhost:8000/api/health"

# Research query (legacy local dev mode)
Invoke-RestMethod -Method Post -Uri "http://localhost:8000/api/research/query" `
  -ContentType "application/json" `
  -Body '{"question":"What was TCS revenue growth and operating margin?","version":"V4","companies":["TCS"],"use_llm":false}'
```

---

# Public edition API (`web/`)

Served by the Cloudflare Worker at <https://omnifex.saurabhp0402.workers.dev>. No key is needed. Source: `web/worker/index.ts` and `web/worker/mcp.ts`. Types: `web/shared/types.ts`.

Every error is JSON: `{"error": "message"}`.

### `GET /api/health`

```json
{"status": "ok", "companies": 59, "dataThrough": "2026-12-16", "ai": true}
```

`ai` means the AI binding is configured, not that the model is currently reachable.

### `POST /api/ask`

Body: `{"question": "What was Apple's net margin in FY2024?"}`, 3 to 300 characters. Never uses AI. Same-origin only; other applications should use `/mcp`. Limit: 30 requests a minute per client in each Cloudflare location.

Returns an `Answer`:

| Field | Meaning |
|---|---|
| `status` | `verified` or `declined` |
| `headline` | One sentence built from verified values |
| `reason` | Why it was declined |
| `rephrasable` | A different wording might work |
| `rows` | Values by company and year |
| `calculations` | Formula, substituted numbers and result |
| `citations` | Tag, form, filing date, accession number, sec.gov link and other filed values |
| `warnings` | What to know before relying on the answer |
| `suggestions` | Questions that can be answered |

### `POST /api/suggest`

Same body. Returns `{"suggestions": ["..."]}` with at most two standard questions proposed by Workers AI and checked by code. Any failure, including the limit of 4 requests a minute, returns an empty list.

### `POST /mcp`

Read-only MCP server over streamable HTTP, stateless, plain JSON responses. Any origin may call it.

| Tool | Arguments |
|---|---|
| `ask_filings` | `question` |
| `get_company_facts` | `ticker`, optional `measures` (up to 12) and `years` (up to 10) |
| `list_companies` | optional `sector` |

### Status codes

`400` invalid JSON or question length, `403` cross-site call to a same-origin endpoint, `404` unknown path, `405` wrong method, `413` body too large, `415` not JSON, `429` too many requests, `503` data unavailable.
