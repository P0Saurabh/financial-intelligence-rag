# Learning Note 06 — FastAPI, Next.js UI, CI & Local Packaging

## 1. Architecture & Data Flow
`Next.js UI (localhost:3000)` ⇄ `CORS` ⇄ `FastAPI (localhost:8000/api/*)` → `ResearchWorkflow` → `SQLite` (+ optional `Ollama` at `localhost:11434`).

## 2. Key Files
- `backend/app/main.py`: FastAPI factory, CORS middleware, `X-Request-ID` middleware.
- `backend/app/api/routes.py`: `/api/health`, `/api/documents/*`, `/api/research/*`, `/api/sources/*`, `/api/evaluation/*`.
- `frontend/src/lib/api.ts`: Typed API client reading `NEXT_PUBLIC_API_BASE_URL`.
- `frontend/src/app/page.tsx`: 4 tabs — Query Workspace, Compare Companies, Document Library, Evaluation Dashboard.
- `.github/workflows/ci.yml`: Offline `pytest` on every push/PR.
- `docker-compose.yml`: Optional Qdrant + backend container config.

## 3. Common Bugs & Debugging Tips
- **CORS errors in browser:** Confirm `allow_origins` matches your exact frontend origin (`http://localhost:3000`).
- **API Offline badge:** Make sure `uvicorn` is running before opening the UI or click the tab again after starting it.
- **No evaluation rows:** The dashboard intentionally shows an empty state until `evaluation/results/*.json` contains genuine runs.

## 4. 5 Interview Questions
1. Why attach an `X-Request-ID` header in middleware?
2. Why separate `api.ts` from React page components?
3. Why run offline unit tests in GitHub Actions instead of downloading LLMs in CI?
4. How do you deploy a local-first Ollama app safely for a portfolio demo?
5. Why use Pydantic response models on FastAPI endpoints?

## 5. Hands-On Exercise
Run `scripts/start_local.ps1` and `npm run dev` in two terminals, open `http://localhost:3000`, query a real indexed FinanceBench company, and inspect the `X-Request-ID` header in browser DevTools.
