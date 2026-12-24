# Security posture — Omnifex AI

The current implementation is suitable for controlled local/private research and a separately curated read-only demo after staging. It has not received independent penetration testing. No blanket security grade is claimed.

| Control | Implementation and boundary |
|---|---|
| Authentication | Optional shared X-API-Key locally; production requires a strong key or explicit public-read-only mode. An independent operator key gates admin endpoints when configured and is required in production when admin endpoints are enabled. Legacy mode has no tenant isolation. Optional SaaS mode uses individually provisioned accounts and isolated per-account corpora, raw files and histories; there are no team roles yet. |
| Public demo | Separate approved data export; no uploads, deletes, research history or LLM inference in public mode. |
| Resource bounds | Upload Content-Length gate, bounded file read and PDF page limit, per-process/IP sliding window, two concurrent research requests. Reverse proxy limits still required. |
| PDF ingestion | Signature, extension, SHA-256 deduplication and real parser validation; atomic database ingestion, failed file cleanup. Parsing untrusted PDFs still requires an isolated runtime for internet-facing uploads. |
| URL ingestion | HTTPS exact-host allowlist, no URL credentials or nonstandard ports; validation only, no automatic fetching. DNS and redirect checks must be enforced if downloading is implemented. |
| Prompt injection | Heuristic quarantine before retrieval/model context. Optional LLM selects only existing IDs; arbitrary generated financial claims never enter the verified response. Heuristic detection cannot guarantee all attacks are caught. |
| Evidence | Verified numbers require reviewed/gold facts, source metadata and exact amount checks. Missing or conflicting data abstains. Filename and uploader-supplied metadata alone do not prove source authenticity. |
| Transport | Baseline security headers, configurable CORS; TLS and proxy protections are required in deployment. |
| Persistence | Deletion clears embedded research snapshots and invalidates cached retrieval. Dense lookup checks source content digest and SQLite existence; rebuild/remove outdated indexes when data is deleted. |

See [deployment.md](deployment.md) for configuration and pre-release checklist. Keep `.env`, private source files and database backups out of Git. Do not mount private databases in an anonymous demo.

## SaaS pilot boundary

SaaS mode requires separate operator access and disables global dense, cross-encoder and LangGraph integrations. Passwords use salted PBKDF2-HMAC-SHA256, session tokens are random and persisted only as SHA-256 hashes, and account disable/password change revokes sessions. Customer access derives from the server-side session account rather than a client-selected workspace ID. Root operator access never grants customer-corpus access through the API. The optional seed must be an explicitly approved public-only export. Tests cover document, evidence, research history and role isolation, session revocation and seed history exclusion. This is a pilot, not a security certification: single-instance rate limits, browser sessionStorage token exposure to frontend XSS, storage encryption, resource quotas, password recovery, team permissions, monitoring and penetration testing remain deployment concerns.

## Public edition (`web/`)

It stores nothing about visitors, and has no accounts, uploads, cookies or secrets. The theme choice stays in the visitor's browser.

| Risk | Control |
|---|---|
| Script injection | Content Security Policy allows only the site's own files and no inline scripts. Values are rendered as text |
| Hostile questions | Length, size and type limits. A question with any unread word is declined |
| Prompt injection | The model's output is only a structured plan. Code checks it and writes the suggested question, so model text is never shown |
| Draining the free AI allowance | Separate low limit, cached results, no AI on `/api/ask` or `/mcp`. Without a working limiter, AI is not called |
| Path tricks | Tickers are checked against the company list before any file is read |
| Rate limit evasion | IPv6 clients are limited by /64 network |
| Spreadsheet formulas in CSV | Cells that could run as formulas are escaped |
| Stale or poisoned caching | Unknown paths return 404 with `no-store` |

Limits are approximate and apply per Cloudflare location. A determined flood can still use up the daily free requests. Pages and answers keep working in the browser; the API, MCP and suggestions stop until the reset. It was reviewed internally by an adversarial AI review, not by an independent penetration test.
