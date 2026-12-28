# Deployment guide — Omnifex AI

For a free public site, deploy the public edition: see [web/README.md](../web/README.md). This guide covers the private FastAPI and Next.js edition.

## Supported deployment modes

- **Local/private workspace**: one owner or trusted operator group, shared access key, one SQLite database; no multi-tenant authorization. Do not upload private data into a publicly accessible demo.
- **Public portfolio demo**: explicitly curated public filings only, read-only document library, deterministic financial answers, no user research history and no LLM inference. No paid API is required.
- **Customer workspace pilot**: operator-provisioned accounts, isolated SQLite corpora and private uploads, with independent research history.
- **Optional ML profile**: local or internal Qdrant, Sentence Transformers, cross-encoder and LangGraph. This needs additional dependencies, index storage and compute. The CPU-only default is independently usable.

## Clean local setup (Windows PowerShell)

From repository root:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e './backend[dev]'
Copy-Item .env.example .env # only if .env does not already exist
$env:PYTHONPATH='backend;.'
.\.venv\Scripts\python.exe -m pytest backend/tests -q
.\scripts\start_local.ps1
```

In another terminal:

```powershell
cd frontend
npm ci
npm run dev
```

Open http://localhost:3000. API documentation: http://localhost:8000/docs. The customer frontend accepts a workspace access key in Access settings, stored in sessionStorage. The separate `/admin` console uses `OMNIFEX_ADMIN_KEY` via `X-Admin-Key`; it never uses a public build-time secret. Use HTTPS outside localhost.

A fresh clone does **not** include the corpus database. Ingest authorized filings with `scripts/ingest_pdf.py`, the TCS datasheet importer, or the PDF upload interface. Regex-extracted facts are not considered verified until a human reviews them with `scripts/review_fact.py`. The verified TCS datasheet importer provides structured facts directly. After indexing the original Wipro FY2026 report, `scripts/ingest_wipro_reviewed.py --pdf <original-report-path>` imports the six inspected consolidated IFRS revenue and operating-profit facts from page 422 (PDF index 395). User-uploaded content is not automatically official or trustworthy.

## Private Docker deployment

Create `.env` from `.env.example` and choose a random `OMNIFEX_API_KEY` of at least 32 characters. Set:

```dotenv
APP_ENV=production
PUBLIC_READONLY_DEMO=false
ENABLE_ADMIN_ENDPOINTS=false
CORS_ORIGINS=https://your-frontend.example
NEXT_PUBLIC_API_BASE_URL=https://your-api.example
```

Only enable admin endpoints for a private operator-controlled workspace. Production requires an independent `OMNIFEX_ADMIN_KEY` of at least 32 characters in addition to the customer key. Use separate values. In public demo deployments, keep operator endpoints disabled and block `/admin` at the reverse proxy if desired. The compose file binds frontend and API to loopback by default; run behind an HTTPS reverse proxy with a request-body cap, request timeout and rate limiting. Keep the SQLite and raw data volume persistent. Use a single backend worker for SQLite and the process-local rate limiter. Back up the database before migrations.

```powershell
docker compose config --quiet
docker compose up --build -d
```

## Public recruiter demo

### Quick option: SEC data only

This builds a new demo database from the official SEC EDGAR API. It contains no uploaded PDFs, private documents or research history. The SEC asks for your name and email in the user agent.

```powershell
.\.venv\Scripts\python.exe scripts\fetch_sec_bulk.py --user-agent "Your Name you@example.com" --ingest --db data/demo/processed/metadata.db
```

Then follow steps 2 to 4 below.

### Option: choose your own documents

1. Select only genuinely public source documents whose redistribution is permitted. List document IDs from the private API, and use the export tool to create a **new** database. Do not mount the private database or research history.

```powershell
.\.venv\Scripts\python.exe scripts\prepare_demo.py --document-id APPROVED_ID --confirm-public
```

2. Create `.env.demo.local` with these values and your real frontend and backend addresses. Git ignores that name.

```dotenv
OMNIFEX_ENV_FILE=.env.demo.local
DATA_VOLUME=./data/demo
APP_ENV=production
PUBLIC_READONLY_DEMO=true
ENABLE_ADMIN_ENDPOINTS=false
SAAS_MODE=false
OMNIFEX_API_KEY=
CORS_ORIGINS=https://your-frontend.example
NEXT_PUBLIC_API_BASE_URL=https://your-api.example
```

Pass the file with `--env-file` every time. Without it, Compose ignores `DATA_VOLUME` and mounts your private `./data` folder.

```powershell
docker compose --env-file .env.demo.local config
```

Check in that output that the backend volume source ends in `data/demo` and that `PUBLIC_READONLY_DEMO` is `"true"`. Variables already set in your shell override the file. Then start it:

```powershell
docker compose --env-file .env.demo.local up --build -d
```

In public mode, the API does not save research runs or call Ollama.

3. Put the backend behind a resource-limited HTTPS proxy. Do not expose Qdrant or Ollama to the internet. The frontend build must use the real public API URL.
4. Test `/api/health`, a supported TCS calculation, a missing year, a forbidden upload, and a read-only demo history request.

Hosting provider, actual cost, capacity and public URL have not yet been selected or verified. A free-tier host may require persistent storage or a packaged curated database. The default deterministic profile avoids model-inference hosting costs.

## Optional ML integration

```powershell
.\.venv\Scripts\python.exe -m pip install -e './backend[rag]'
.\.venv\Scripts\python.exe scripts\build_dense_index.py
```

Then set `ENABLE_DENSE=true`, `ENABLE_CROSS_ENCODER=true`, and/or `ENABLE_LANGGRAPH=true` as appropriate. Dense indexing creates a versioned Qdrant collection and switches an alias; rebuild explicitly after corpus changes. Stale/deleted vector hits are rejected against SQLite and content digests. The default ML flags are off. Optional ML integrations have been implemented but were not exercised with real installed models during the audit.

## Current operational limitations

The legacy demo/private mode is single-workspace. The optional account mode below is a multi-tenant pilot, not an independently penetration-tested financial system. Prompt injection detection is heuristic; generated prose is intentionally excluded from verified financial answers. PDF metadata and regex table numbers need human review. URL ingestion validates an allowlisted URL but does not fetch it automatically; the offline ingestion CLI is the supported route. Docker Compose configuration was validated, but the local Docker daemon was not available for a full container build/run. Use the regression tests and a staging deployment before internet exposure.

## Split UI deployments

The customer workspace (`/`) and operator console (`/admin`) share a Next.js codebase, but are separable at runtime. Local development defaults to `combined`. Set `OMNIFEX_UI_SURFACE=customer` for the public frontend (operator routes return 404), and `OMNIFEX_UI_SURFACE=operator` on a separate internal host (the root redirects to `/admin`). The FastAPI service remains independently deployed and validates operator credentials, regardless of UI mode. Set `NEXT_PUBLIC_CUSTOMER_URL` at build time for the operator console’s return link. Add both approved frontend origins to CORS; never place an admin secret in NEXT_PUBLIC variables. Optional Compose operator: `docker compose --profile operator up --build -d`; customer serves port 3000 and operator port 3001 on loopback. The operator route is only usable when backend operator endpoints are enabled and credentials are valid.


## Customer account mode (SaaS pilot)

Set these values in the backend environment (never in NEXT_PUBLIC variables):

- SAAS_MODE=true
- ENABLE_ADMIN_ENDPOINTS=true
- OMNIFEX_ADMIN_KEY=<unique long random operator secret>
- PUBLIC_READONLY_DEMO=false
- ENABLE_DENSE=false, ENABLE_LANGGRAPH=false, ENABLE_CROSS_ENCODER=false
- SAAS_DATA_DIR=./data/tenants (Compose mounts /app/data/tenants)

For local setup, copy .env.example to .env only if it does not exist, update the above values, restart the backend with scripts/start_local.ps1, and run npm run dev in frontend. Open http://localhost:3000/admin, enter the operator key and create a customer workspace; customers use http://localhost:3000/. For separate Compose frontends run docker compose --profile operator up --build -d and use http://localhost:3001/admin for operators.
The customer signs in with the provisioned email and initial password. Each
account has a server-generated workspace ID, dedicated SQLite corpus/history,
and dedicated raw PDF directory. Root corpus data is not automatically shared.
To provision approved public content, first use scripts/prepare_demo.py with
explicit document IDs and --confirm-public, then set SAAS_SEED_DB to that
separate export. New accounts receive copies of documents, evidence and facts
only. Existing workspaces are not modified. The export must contain only data
approved for every customer; never set this to a private database.

Customer sessions expire after 12 hours; disabling an account revokes every
session. Query counts are informational (not invoices). In pilot mode there is
one account per workspace, customer-initiated password changes, no self-registration or password reset, no payments,
no organization/team roles, and no shared global vector index. Private uploaded
numerical extractions remain unverified; operator fact review applies to the
operator corpus only. The customer can export a printable report or comparison
CSV. Deploy behind TLS, with strict origins, an ingress rate limiter and encrypted
storage/backups. Back up the entire tenant directory, including accounts.sqlite3,
workspace databases and raw PDFs. Do not expose data folders or the admin
frontend publicly. Review access recovery, resource quotas, retention and
independent security testing before onboarding paying customers.

## One-command local split stack (Windows)

After installing the backend and frontend dependencies, run from the repository root:

```powershell
.\scripts\start_split.ps1
```

The launcher creates a gitignored .env only if missing, uses a randomly generated
local operator key and enables account mode for that new file. Existing settings
are preserved. It builds the frontend, starts three loopback-only processes,
checks their HTTP readiness and verifies the customer surface cannot serve
/admin. Keep the terminal open; Ctrl+C stops only the services it started.
Use the operator key in .env at http://127.0.0.1:3001/admin to provision
a customer account, then sign in at http://127.0.0.1:3000/.
Logs are under logs/local. If the build is current and uses these API URLs,
the launcher accepts -SkipBuild.
