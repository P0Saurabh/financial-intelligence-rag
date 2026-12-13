# Security & Safety Grade Card — Omnifex AI

**Posture:** Hardened for local-first operation and ready for protected deployment once `OMNIFEX_API_KEY` is configured.

---

## Grade Summary

| Control Area | Grade | Implementation |
|---|---|---|
| **Authentication & Rate Limiting** | **A** | Optional constant-time `X-API-Key` auth (`OMNIFEX_API_KEY` via `secrets.compare_digest`), per-IP sliding-window rate limiter (`RATE_LIMIT_PER_MINUTE=60`, HTTP `429` + `Retry-After`). |
| **HTTP Security Headers** | **A** | `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and `Cache-Control: no-store` on `/api/*`. |
| **Investment-Advice Safety** | **A** | `QueryIntent.UNSUPPORTED` detects and refuses buy/sell/stock-pick prompts as Omnifex AI; persistent disclaimer shown in UI sidebar. |
| **Arithmetic & Hallucination Guardrails** | **A** | Allowlisted Python `Decimal` tools only (`no eval/exec`); rejects currency/basis mismatches and zero denominators; feeds verified gold datasheet facts directly into prompt; abstains when evidence is missing. |
| **Ingestion & SSRF Protection** | **A-** | PDF `%PDF-` magic-byte check, max upload size cap, SHA-256 deduplication, HTTPS-only domain allowlist, blocks loopback/private/link-local/metadata IPs. |
| **Prompt-Injection Defense** | **B+** | `detect_prompt_injection()` flags override patterns in untrusted filing text and logs explicit warnings; system prompt treats all retrieved content as untrusted data. |
| **Secrets & Repo Hygiene** | **A** | `.env`, `data/`, `*.pdf`, `*.xlsx`, `*.xls`, model weights, and SQLite DBs are gitignored; structured logs redact token/secret/password patterns. |

---

## Key Implementation Files

- [security.py](file:///d:/projects/Portfolio/RAG/backend/app/core/security.py) — `SlidingWindowRateLimiter`, `check_api_key`, `apply_security_headers`
- [validator.py](file:///d:/projects/Portfolio/RAG/backend/app/ingestion/validator.py) — `validate_pdf_bytes`, `validate_ingest_url`, `compute_sha256`
- [verifier.py](file:///d:/projects/Portfolio/RAG/backend/app/verification/verifier.py) — `detect_prompt_injection`, `verify_citations`
- [logging.py](file:///d:/projects/Portfolio/RAG/backend/app/core/logging.py) — `redact_secrets`, `StructuredFormatter`
- [test_security_middleware.py](file:///d:/projects/Portfolio/RAG/backend/tests/test_security_middleware.py) — Automated tests for headers, 401 auth, and 429 rate limiting

---

## Pre-Public Deployment Checklist

- [ ] Set a strong random `OMNIFEX_API_KEY` in `.env` (never commit `.env`).
- [ ] Set `ENABLE_ADMIN_ENDPOINTS=false` if users should not trigger remote URL ingestion.
- [ ] Restrict `CORS` `allow_origins` in `backend/app/main.py` to your exact HTTPS domain.
- [ ] Place behind a TLS-terminating reverse proxy (e.g., Caddy/Nginx).
- [ ] Consider a semantic prompt-injection classifier if untrusted external uploads are enabled.
