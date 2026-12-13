# Omnifex AI — Evidence-Verified Financial Intelligence RAG

A **local-first, zero-cost (₹0 paid APIs)** financial research workstation that retrieves, compares, calculates, and verifies facts from official corporate filings.

> **Not a generic PDF chatbot.** Every Omnifex AI output combines traceable page/table provenance, deterministic Python `Decimal` arithmetic, unit/currency/basis normalization, and explicit abstention when evidence is missing or noncomparable.

> **Not investment advice.** Read-only research & engineering portfolio project. No live trading, stock picks, or buy/sell recommendations.

---

## Verified Snapshot (Real Measured State)

| Metric | Verified Value | Source |
|---|---|---|
| **Offline Test Suite** | **`20 / 20` passing** (`pytest`) | `backend/tests/` |
| **Frontend Build** | **0 errors** (Next.js 15 + TypeScript) | `frontend/` (`npm run build`) |
| **Indexed Filings** | **87 documents** (`14,557+` chunks, `147` facts) | TCS FY2026 (360 pp), Wipro FY2026 (548 pp), TCS Official IFRS Datasheet (`FY2011–FY2026`), FinanceBench (84 SEC filings) |
| **Local LLM Smoke Test** | **`4.79 s`** (valid JSON) | Ollama `v0.40.22` + `qwen2.5:3b` (CPU) |
| **FinanceBench Retrieval (`150 Qs`)** | **`V1` Recall@5: `0.6111`** · **`V2–V4` Recall@5: `0.5978`** (`+6.56 pp` after IDF reranker fix) | [docs/evaluation.md](docs/evaluation.md) |
| **TCS Verified `Decimal` Math** | **FY25→FY26 Revenue Growth: `4.58%`** · **FY26 Op. Margin: `25.03%`** | Official TCS Consolidated IFRS Datasheet |
| **Paid API Cost** | **₹0.00** | 100% local execution |

---

## Architecture

![Omnifex AI System Architecture](docs/assets/omnifex_architecture.jpg)

![Omnifex AI Pipeline Evolution and Measured Recall@5 Benchmark](docs/assets/omnifex_pipeline_evolution.jpg)

```mermaid
flowchart TD
    A["Official Filings (PDF & Excel)"] --> B["Validate (Magic Bytes, Size, SHA-256, SSRF)"]
    B --> C["Parse Pages & Tables (PyMuPDF / XLSX XML)"]
    C --> D["SQLite Metadata, Chunks & Gold Facts"]
    Q["User Question"] --> E["Typo & Grammar Normalization"]
    E --> F["Query Classifier & Bounded Decomposition"]
    F --> G["BM25 + Metadata Filters + RRF"]
    G --> H["IDF-Weighted Bigram Reranker"]
    H --> I["Gold-Fact Precedence + Decimal Calculators"]
    I --> J["Omnifex AI Composer (Local LLM or Extractive)"]
    J --> K["Citation, Period, Unit & Prompt-Injection Verifier"]
    K -->|"Supported / Qualified / Abstained"| L["Omnifex AI Workstation UI"]
```

---

## Quick Start (Windows PowerShell)

```powershell
# 1. Run backend test suite (20 tests, ~1s)
$env:PYTHONPATH="backend;."
.\.venv\Scripts\pytest.exe backend\tests -v

# 2. Start FastAPI backend (http://localhost:8000/docs)
.\scripts\start_local.ps1

# 3. In a second terminal, start Omnifex AI UI (http://localhost:3000)
Set-Location frontend
npm run dev
```

### Ingesting Additional Official PDFs
```powershell
.\.venv\Scripts\python.exe scripts\ingest_pdf.py `
  --pdf data\raw\indian_filings\<report>.pdf `
  --company Infosys --ticker INFY --fiscal-year FY2026 `
  --basis consolidated --currency INR --scale-unit crore
```

---

## Key Capabilities Built

- **Omnifex AI Persona** — Consistent brand identity (`OMNIFEX_SYSTEM_PROMPT`), never leaks internal runtime/model names, strictly refuses personalized investment advice.
- **Institutional UI (`frontend/`)** — 3-layer CSS design-token system (`tokens.css` → `globals.css`), sidebar shell, KPI strip, quick-prompt chips, `<mark>` term highlighting, **Full Source** evidence modal, multi-company comparison table, PDF library, and real Recall@5 benchmark bar chart.
- **Deterministic `Decimal` Engine** — Revenue growth %, operating/net margin %, YoY change, debt-to-equity, % difference, CAGR % with exact `unit / thousand / lakh / million / crore / billion` normalization and strict rejection of currency or reporting-basis mismatches.
- **Gold-Fact Precedence** — Verified official datasheet values (`TCS FY2011–FY2026`) override noisy regex-extracted PDF numbers in calculations and are passed directly into Omnifex AI's prompt to prevent hallucinated rankings.
- **Typo & Grammar Normalization** — Zero-latency `difflib` domain spell-correction fixes typos (e.g., `"best reven of which comapny"`) before classification and BM25 retrieval.
- **Security Hardening** — Constant-time `X-API-Key` auth (enabled via `OMNIFEX_API_KEY`), sliding-window rate limiter (`RATE_LIMIT_PER_MINUTE`), OWASP security headers, SSRF-safe allowlisting, PDF signature validation, secret-redacting logs, and prompt-injection detection. See [docs/security.md](docs/security.md).

---

## Hardware Profiles (Config-Driven via `.env`)

| Layer | Current Laptop (CPU-First) | Planned Upgrade (Ryzen 7 8745HS + RTX 5050 8 GB) |
|---|---|---|
| **Local LLM** | `qwen2.5:3b` (Ollama CPU) | `qwen2.5:7b` Q4 (CUDA) |
| **Embeddings** | `BAAI/bge-small-en-v1.5` (optional) | `BAAI/bge-m3` (CUDA) |
| **Reranker** | IDF-weighted bigram (built-in) | `BAAI/bge-reranker-base` (CUDA) |
| **Storage** | SQLite + local Qdrant | SQLite / Postgres + Qdrant |

---

## Documentation Index

| Document | Purpose |
|---|---|
| [Scope & Positioning](docs/scope_and_positioning.md) | What exact thing this is, general vs. specific, problem statement |
| [Architecture Specification](docs/architecture.md) | End-to-end system design, modules, API endpoints, guardrails |
| [Architecture Decision Records (ADRs)](docs/adr.md) | Why we made each core design choice & tradeoffs considered |
| [API Reference](docs/api_reference.md) | Full REST contract, headers, error codes, and PowerShell examples |
| [Data Card](docs/data_card.md) | Verified sources, licenses, ingestion status, split & leakage rules |
| [Evaluation & Benchmarks](docs/evaluation.md) | Fair protocol, metrics, real `FinanceBench` before/after results |
| [Security & Safety Grade Card](docs/security.md) | Implemented controls, OWASP headers, auth, rate limiting, checklist |
| [Troubleshooting Runbook](docs/troubleshooting.md) | Real Windows setup issues and verified fixes |
| [Phase 0 Feasibility Report](docs/phase0_report.md) | Hardware snapshots, tool checks, live Ollama smoke test |
| [Project Plan](docs/project_plan.md) | Phase 0 + 15-day roadmap + acceptance criteria |
| [Learning Notes (`00`–`07`)](docs/learning_notes/README.md) | Deep-dive engineering notes, interview Q&A, and hands-on exercises |
| [Original Spec v1.0](Financial_Intelligence_RAG_Project.md) | Complete original implementation specification |

---

## Repository Layout

```text
financial-intelligence-rag/
  backend/
    app/
      agents/         # V1-V4 bounded workflow, Omnifex AI persona, LangGraph adapter
      api/            # FastAPI endpoints
      calculators/    # Allowlisted Python Decimal financial formulas
      chunking/       # Fixed, recursive, and section/table-aware chunkers
      core/           # Config (.env), structured logging, security middleware
      ingestion/      # PDF/URL validator & SQLite MetadataStore
      llm/            # Local Ollama REST client
      parsing/        # PyMuPDF parser & conservative fact extractor
      reasoning/      # Typo normalization, intent classifier, subquery planner
      reranking/      # IDF-weighted bigram reranker
      retrieval/      # BM25, RRF fusion, optional dense adapter
      schemas/        # Pydantic domain & API contracts
      verification/   # Citation, period/unit, and prompt-injection verifier
    tests/            # 20 offline unit, security, calculator, workflow & API tests
    pyproject.toml
  frontend/           # Next.js 15 TypeScript UI with 3-layer design tokens
  evaluation/         # Metrics, runner, and genuine recorded JSON results
  scripts/            # PDF/FinanceBench/TCS-Excel ingestion, manifest, launcher
  docs/               # Architecture, data card, eval, security, phase 0, learning notes
  data/               # Gitignored raw filings, SQLite DB, manifests
  docker-compose.yml  # Optional local container packaging
  .env.example        # Config template
```

---

## Honest Limitations & Next Upgrades

- **Dense embeddings (`bge-m3`) & cross-encoder (`bge-reranker-base`)** are deferred to the RTX 5050 laptop / Colab T4 — current retrieval uses BM25 + RRF + IDF-weighted bigram reranking.
- **Infosys FY2026** and **FY2024/FY2025** annual reports are pending manual download to complete the full 3-company, 3-year PDF comparison.
- **GitHub Actions CI/CD** is intentionally removed for now per project preference (run `pytest` locally).
- **Localhost auth default:** `OMNIFEX_API_KEY` is blank for smooth local development; set a strong key before any public deployment.
