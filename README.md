# Evidence-Verified Financial Intelligence RAG

A **local-first, zero-cost (₹0 paid APIs)** financial research assistant that retrieves, compares, calculates, and verifies facts from official corporate filings.

> **Not a generic PDF chatbot.** Every answer must be backed by traceable page/table evidence, deterministic `Decimal` arithmetic, normalized units/periods, and explicit uncertainty or abstention when evidence is missing or noncomparable.

> **Not investment advice.** This project is a research & engineering portfolio MVP. It performs no live trading, no automated portfolio recommendations, and no financial execution.

---

## Quick Orientation (Read This First)

| Question | Short Answer | Deep Dive |
|---|---|---|
| **What exact thing is this?** | An evidence-verified, multi-document financial filings RAG system with deterministic calculators and bounded agent verification. | [Scope & Positioning](docs/scope_and_positioning.md) |
| **Is it general or specific?** | **Domain-specific application** (corporate annual reports & financial filings) built on a **reusable, generalizable architecture** (hybrid retrieval + structured facts + tool-based math + verification). | [Scope & Positioning](docs/scope_and_positioning.md) |
| **What problem does it solve?** | Fixes naive PDF chatbots that drop tables, mix up units/years/consolidated vs. standalone numbers, hallucinate arithmetic, cite fake pages, and refuse to say "I don't know." | [Scope & Positioning](docs/scope_and_positioning.md) |
| **Where does data come from?** | Official investor relations annual reports (**TCS, Infosys, Wipro**, 3 completed fiscal years) + public QA/numerical benchmarks (**FinanceBench**, **T2-RAGBench**, **FinQA**, **TAT-QA**, optional **SEC EDGAR**). | [Data Card](docs/data_card.md) |
| **How will it be built?** | Progressively across 4 testable versions (**V1** plain baseline → **V2** LangChain hybrid + reranker → **V3** table/section-aware + `Decimal` tools → **V4** LangGraph bounded agent + verification). | [Architecture](docs/architecture.md) |
| **What is the execution plan?** | Phase 0 verification first, then a structured 15-day roadmap with acceptance criteria and learning notes. | [Project Plan](docs/project_plan.md) |
| **How will we prove it works?** | Locked held-out evaluation covering Recall@K, numerical accuracy, citation precision, unsupported claim rate, abstention quality, and latency/RAM — plus ablations across V1–V4. | [Evaluation Plan](docs/evaluation.md) |

---

## Architecture Overview

```mermaid
flowchart TD
    A["Official PDFs & Benchmark Corpus"] --> B["Validate & Ingest (Checksum + Metadata)"]
    B --> C["Parse Pages, Text, Tables & OCR"]
    C --> D["Normalize Metadata & Provenance"]
    D --> E["Section- & Table-Aware Chunks"]
    E --> F["Dense Embeddings & Qdrant"]
    E --> G["BM25 Keyword Index"]
    D --> H["Structured Financial Facts"]

    Q["User Question"] --> I["Query Classification & Decomposition"]
    I --> J["Company / Period / Metric Filters"]
    J --> F
    J --> G
    F --> K["Reciprocal Rank Fusion (RRF)"]
    G --> K
    K --> L["Cross-Encoder Reranker"]
    L --> M["Evidence Selection"]
    M --> N["LangGraph Research State"]
    H --> N
    N --> O["Allowlisted Decimal Calculator"]
    O --> N
    N --> P["Structured Cited Answer"]
    P --> R["Evidence & Arithmetic Verification"]
    R -->|"Missing evidence (within retry budget)"| J
    R -->|"Verified or explicitly qualified"| S["Answer + Page/Table Viewer"]
```

---

## Version Progression (V1 → V4)

Each version uses the **same corpus, test questions, generation model, and comparable retrieval budgets** so improvements are measured honestly:

| Version | Core Additions | Hypothesis |
|---|---|---|
| **V1** | Plain Python dense RAG, fixed-size chunks, local LLM | Reproducible, explainable baseline |
| **V2** | LangChain interfaces, dense + BM25 hybrid retrieval, RRF, metadata filters, cross-encoder reranker | Higher evidence Recall@K and Precision@K |
| **V3** | Financial-aware chunking, structured table facts, query decomposition, allowlisted `Decimal` calculators | Higher numerical and cross-document accuracy |
| **V4** | LangGraph bounded state machine, iterative retrieval, programmatic verification, abstention | Lower unsupported claim rate and reliable abstention |

---

## Data Sources Summary

- **Primary Indian Corporate Filings (MVP Corpus):** Official annual reports from **TCS**, **Infosys**, and **Wipro** across 3 completed reporting years (9–15 official English PDFs).
- **Public Evaluation Benchmarks:**
  - [FinanceBench](https://github.com/patronus-ai/financebench) (150-question sample with PDF evidence)
  - [T2-RAGBench](https://huggingface.co/datasets/G4KMU/t2-ragbench) (hybrid text/table QA)
  - [FinQA](https://github.com/czyssrs/FinQA) (numerical reasoning & programs)
  - [TAT-QA](https://github.com/NExTplusplus/TAT-QA) (hybrid text & table QA)
  - [SEC EDGAR](https://www.sec.gov/edgar/search/) (public US filings for reference/expansion)

> Copyrighted filings, large raw PDFs, model weights, and local indexes live under `data/` and are **gitignored**. See [Data Card](docs/data_card.md) for licensing, SHA-256 checksum rules, and Phase 0 verification.

---

## Tech Stack (Zero-Cost, Local-First)

| Layer | Default Choice |
|---|---|
| Backend & API | Python 3.11 (to be verified in Phase 0), FastAPI, Pydantic |
| RAG & Agent | LangChain (V2+), LangGraph (V4) |
| Local LLM | Ollama (quantized Qwen2.5 3B/7B or hardware-verified alternative) |
| Embeddings & Reranker | Sentence Transformers (`BGE-M3` + lightweight fallback), BGE cross-encoder |
| Retrieval & Storage | Qdrant (local/Docker), BM25, SQLite (PostgreSQL optional) |
| Parsing & OCR | PyMuPDF, Docling (tables), Tesseract OCR (only when needed) |
| Math | Python `Decimal`, explicit named formulas, Pandas where useful |
| Frontend | Next.js, TypeScript |
| Testing & CI | `pytest`, GitHub Actions (offline unit tests) |
| Packaging | Docker Compose |

---

## Planned Repository Layout

```text
financial-intelligence/
  backend/              # FastAPI app, ingestion, parsing, retrieval, calculators, agents, tests
  frontend/             # Next.js TypeScript UI (query, compare, citations, PDF viewer, eval dashboard)
  evaluation/           # datasets/, metrics/, experiments/, results/
  scripts/              # Reproducible setup, download, and indexing scripts
  data/                 # Gitignored: raw/, processed/, indexes/
  notebooks/            # Exploratory Phase 0 & error-analysis notebooks
  docs/                 # Architecture, data card, evaluation plan, scope, project plan, learning notes
  .github/workflows/    # Offline CI tests
  docker-compose.yml    # Local full-stack orchestration
  .env.example          # Environment variable template
  .gitignore
  README.md
  Financial_Intelligence_RAG_Project.md   # Full v1.0 specification
```

---

## Documentation Index

- [Phase 0 Feasibility Report (Hardware, Licenses & Laptop Profile)](docs/phase0_report.md)
- [Scope & Positioning (General vs. Specific, Problem Statement)](docs/scope_and_positioning.md)
- [Project Plan & 15-Day Roadmap](docs/project_plan.md)
- [Architecture Specification](docs/architecture.md)
- [Data Card & Source Verification](docs/data_card.md)
- [Evaluation & Benchmark Plan](docs/evaluation.md)
- [Learning Notes Index](docs/learning_notes/README.md)
- [Original v1.0 Full Specification](Financial_Intelligence_RAG_Project.md)

---

## Non-Negotiable Constraints

1. **₹0 paid services** — CPU-only fallback required; GPU optional.
2. **No fabricated data, metrics, citations, or confidence scores.**
3. **Respect licensing** — do not redistribute raw reports or restricted datasets in git.
4. **Deterministic math** — LLM selects tools; Python `Decimal` computes.
5. **No investment advice** — read-only research & evidence verification only.

---

## Current Status

- [x] Specification reviewed (`Financial_Intelligence_RAG_Project.md`)
- [x] Repository initialized with complete initial documentation and planning docs
- [x] **Phase 0 (part 1)** — Hardware snapshot, runtime check, dataset/license verification, lightweight laptop profile
- [x] **Core Backend, V1–V4 Workflow, Eval Harness, API, CI & Tests** — 14/14 offline unit, security, calculator, workflow & API tests passing (`pytest`)
- [x] **Frontend UI (Next.js + TypeScript)** — Query workspace, comparison table, document upload/library, evaluation dashboard (`npm run build` passing)
- [ ] **Deferred (later / on upgraded RTX 5050 laptop or Colab GPU)** — Heavy `[parsing,rag]` extras (`docling`, `langchain`, `langgraph`, `sentence-transformers`, `qdrant-client`), Ollama `qwen2.5:3b`/`7b` live run, real TCS/Infosys/Wipro PDFs + FinanceBench slice, and genuine V1–V4 benchmark numbers

## Quick Local Run (PowerShell)

```powershell
# 1. Backend tests (lightweight, offline)
$env:PYTHONPATH="backend;."
.\.venv\Scripts\pytest.exe backend\tests -v

# 2. Start FastAPI backend (http://localhost:8000/docs)
$env:PYTHONPATH="backend;."
.\.venv\Scripts\uvicorn.exe app.main:app --reload --port 8000

# 3. Start Next.js frontend (http://localhost:3000)
Set-Location frontend
npm run dev
```
