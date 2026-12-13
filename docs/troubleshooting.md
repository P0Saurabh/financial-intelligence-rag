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
