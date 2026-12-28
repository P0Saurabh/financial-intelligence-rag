# Troubleshooting & Windows Runbook

Real issues encountered on Windows and their exact verified fixes.

---

### 1. `fatal: the receiving end does not support this repository's hash algorithm`
- **Cause:** The GitHub repo was initialized with `object-format=sha256` while local `git init` defaults to `sha1`.
- **Fix:** Initialize local repo with `git init --object-format=sha256 -b main` before adding `origin` and pushing. (Already resolved in this repo.)

### 2. `winget` or `ollama` not recognized in terminal
- **Cause:** Already-open terminals cache the old `PATH` before installation.
- **Fix:** Open a **new** PowerShell window, or invoke by full path:
  - `winget`: `"$env:LOCALAPPDATA\Microsoft\WindowsApps\winget.exe"`
  - `ollama`: `"$env:LOCALAPPDATA\Programs\Ollama\ollama.exe"`

### 3. `pymupdf`: `warning: The fitz API is deprecated`
- **Fix:** Already resolved in `backend/app/parsing/pdf_parser.py` — uses `import pymupdf` first with `fitz` fallback.

### 4. Local LLM (`qwen2.5:3b`) feels slow or triggers memory swapping
- **Cause:** Background apps (browsers/IDEs) can consume 12–14 GB of a 16 GB laptop, leaving < 3 GB free RAM.
- **Fix:**
  - Close unused browser tabs (target ~4 GB free RAM before running generative synthesis).
  - Uncheck **Enable Omnifex AI generative synthesis** in the UI for instant (`< 450 ms`) verified extractive + `Decimal` answers.

### 5. Frontend shows `Engine Offline`
- **Cause:** FastAPI backend is not running on port `8000`, or CORS origin doesn't match.
- **Fix:** Start `.\scripts\start_local.ps1` and verify `http://localhost:8000/api/health` returns `{"status":"ok"}`. Keep frontend on `http://localhost:3000`.

### 6. `401 Unauthorized` or `429 Too Many Requests`
- **`401`:** `OMNIFEX_API_KEY` is set in `.env` — pass matching `X-API-Key` header (or leave blank for local dev).
- **`429`:** Per-IP limit (`RATE_LIMIT_PER_MINUTE=60`) exceeded — wait for the `Retry-After` interval.

### 7. Large PDFs or Excel files showing up in `git status`
- **Fix:** Keep raw documents inside `data/raw/` (already gitignored). Root `*.pdf`, `*.xlsx`, and `*.xls` are also ignored in `.gitignore`.

### 8. Production startup fails with `RuntimeError`
- **`Production requires OMNIFEX_API_KEY...`** — Set a ≥32-char `OMNIFEX_API_KEY`, or explicitly enable `PUBLIC_READONLY_DEMO=true` or `SAAS_MODE=true`.
- **`Production operator endpoints require a separate admin key...`** — Set a distinct ≥32-char `OMNIFEX_ADMIN_KEY` (different from `OMNIFEX_API_KEY`), or set `ENABLE_ADMIN_ENDPOINTS=false`.
- **`SaaS requires a separate operator key...`** — When `SAAS_MODE=true`, keep `PUBLIC_READONLY_DEMO=false`, `ENABLE_ADMIN_ENDPOINTS=true`, set `OMNIFEX_ADMIN_KEY`, and leave `ENABLE_DENSE`, `ENABLE_LANGGRAPH`, and `ENABLE_CROSS_ENCODER` `false`.
- **`SAAS_SEED_DB must be a separate curated public-only export...`** — Point `SAAS_SEED_DB` to an export created by `scripts/prepare_demo.py`, outside `data/tenants/`.

### 9. `/admin` returns `404` or `429 The service is busy`
- **`/admin` returns `404`:** Frontend is running with `OMNIFEX_UI_SURFACE=customer`. Use `combined` (local default) or the separate `operator` frontend host.
- **`429 The service is busy. Try again in a few seconds.`:** Both concurrent query slots (`BoundedSemaphore(2)`) stayed in use for 3 seconds. Wait briefly and retry.

### 10. Public edition: `npm run deploy` asks for credentials
- **Cause:** The `cf` tool keeps its own sign-in and does not use a Wrangler one.
- **Fix:** Run `npx cf auth login` in `web/` and approve it in the browser.

### 11. Public edition: no "Did you mean" suggestions locally
- **Cause:** Workers AI is off in local development so that no account is needed.
- **Fix:** Sign in, then start with `$env:REMOTE_AI='1'; npm run dev`. Calls use the daily AI allowance.

### 12. Public edition: a figure looks wrong
- Open its tick and follow the sec.gov link. The site shows the latest filed value, and lists other filed values for the same period.
- If the XBRL tag covers only part of the line, add an override in `scripts/build_public_data.py` with a test, and rebuild.
