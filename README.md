# Omnifex AI — Evidence-Verified Financial Intelligence Workstation

Local-first financial filing research with deterministic Decimal calculations, provenance, safe abstention, and a Next.js interface. No paid LLM API is required. This is a research and engineering portfolio project with an optional isolated customer-workspace pilot, not investment advice or a certified financial service.

![Omnifex public edition: a question box beside Apple's revenue and the 10-K it came from](web/public/og.png)

**Live site: [omnifex.saurabhp0402.workers.dev](https://omnifex.saurabhp0402.workers.dev)**

## Two editions

| | Public edition ([`web/`](web/README.md)) | Private edition (`backend/` + `frontend/`) |
|---|---|---|
| For | Anyone with the link | You, on your own machine |
| Data | 59 companies, FY2010 onward, from SEC XBRL filings | Your PDFs, datasheets and SEC facts |
| Runs on | One Cloudflare Worker, free plan, no database | FastAPI, SQLite, Next.js, optional Ollama |
| Answers | Verified figures, comparisons, rankings, and years that later filings reported differently | Verified figures plus passage retrieval |

Both follow the same rule: code does the arithmetic, every figure names its source, and unsupported questions are declined.

Documentation: [architecture](docs/architecture.md), [public edition](docs/public_edition.md), [API reference](docs/api_reference.md), [data card](docs/data_card.md), [evaluation](docs/evaluation.md), [security](docs/security.md), [decisions](docs/adr.md), [deployment](docs/deployment.md), [troubleshooting](docs/troubleshooting.md) and [learning notes](docs/learning_notes/README.md).

The rest of this file describes the private edition.

## Current verified state (19 December 2026)

- 145 document records across 77 unique companies, 15,638 indexed chunks, 1,224 structured facts in the local research database (not bundled in Git).
- 64 TCS official-datasheet facts, 6 reviewed Wipro IFRS facts, 1,071 SEC EDGAR `10-K`/`20-F` XBRL facts (58 major companies including `INFY`, `WIT`, `AAPL`, `MSFT`, `NVDA`, `GOOGL`, `AMZN`, `META`, `JPM`, etc.), and 83 regex-extracted candidates requiring source review.
- 31 automated tests passed; Next.js production build passed. (28 December 2026: 234 backend and data tests and more than 1,200 public-site tests pass, and both production builds pass.)
- TCS FY2026 revenue: 2,670,210 INR million; FY2025–FY2026 revenue growth 4.58%; FY2026 net margin 19.87%. These are reproduced from locally indexed official datasheet records, not current market data.
- Missing years, unsupported queries and incomplete comparisons abstain rather than invent numbers.

## Architecture

```mermaid
flowchart TD
  A[PDF / official datasheet] --> B[Validation and parsing]
  B --> C[SQLite evidence and facts]
  Q[Question] --> P[Query planning and entity/period filters]
  P --> R[Cached BM25 retrieval]
  R --> F[Optional dense retrieval and RRF]
  F --> E[Evidence selection and quarantine]
  C --> E
  E --> V[Reviewed facts and provenance checks]
  V --> M[Decimal financial calculators]
  M --> O[Supported result or explicit abstention]
```

The default runs on CPU. Optional dense retrieval (Sentence Transformers + Qdrant), a cross-encoder, and a multi-node LangGraph adapter are implemented but disabled by default. Optional Ollama can select relevant existing evidence IDs; its generated prose is not accepted as a verified financial answer. Extracted passages are displayed as research material, not proof of a claim.

## Quick start

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install -e './backend[dev]'
$env:PYTHONPATH='backend;.'
.\.venv\Scripts\python.exe -m pytest backend/tests -q
.\scripts\start_local.ps1
```

In a second terminal:

```powershell
cd frontend
npm ci
npm run dev
```

- Customer research workspace: http://localhost:3000
- Separate operator console: http://localhost:3000/admin (use operator credential when configured)
- API documentation: http://localhost:8000/docs
- Configure `.env` from `.env.example` if needed. Local corpora and secrets are gitignored.

## Implementation highlights

- PDF upload validates size/signature, parses pages and tables, chunks content, and commits metadata/facts transactionally. Regex-extracted facts are pending review; use `scripts/review_fact.py` to approve individually after checking the original filing.
- Deterministic revenue growth, net/operating margin, YoY change, debt-to-equity, percentage difference and CAGR calculations. No currency conversion or unknown-period fallback.
- A cached lexical index is invalidated when the corpus changes. Source metadata and exact amounts must agree with stored facts. Suspicious instruction text is excluded from retrieval.
- Separate customer and operator key authentication, bounded query concurrency, per-IP throttling, read-only public profile and configurable CORS. Production fails startup without an explicit access mode. Public mode disables document mutations, research history and Ollama.
- Separate curated public demo export with `scripts/prepare_demo.py`. It copies only explicitly approved document IDs, without past research history or raw PDF files.

## Retrieval benchmark

Latest run: 150 FinanceBench questions, **extracted evidence-page corpus only**, 18 December 2026. No dense model, cross-encoder or live LLM was used.

| Version | Recall@5 | MRR | nDCG@5 | p95 latency |
|---|---:|---:|---:|---:|
| V1 | 0.8678 | 0.6442 | 0.6970 | 9.25 ms |
| V2 | 0.8656 | 0.6630 | 0.7075 | 10.58 ms |
| V3 | 0.8656 | 0.6630 | 0.7075 | 12.86 ms |
| V4 | 0.8656 | 0.6630 | 0.7075 | 12.08 ms |

These numbers were recorded before the search changes of 29 December 2026 (word families, filler words, section titles) and have not been measured again. This diagnostic uses corpus-aware company/year filters and an isolated extracted-page corpus. It is not directly comparable to the older recorded benchmark, is not a full-PDF retrieval test, and does not measure final answer accuracy. The strict structured-fact policy intentionally abstains when FinanceBench evidence has not been reviewed. Benchmark records are available in `evaluation/results/`.

## Deployment and documentation

- [Deployment guide](docs/deployment.md): private and public read-only modes, Docker packaging, configuration, data isolation and staging checklist.
- [Architecture specification](docs/architecture.md): modules, deployment modes, fail-closed invariants, split UI and CLI scripts.
- [API reference](docs/api_reference.md): complete live REST contract (health, research, documents, auth, operator/admin, fact review).
- [Security controls and limitations](docs/security.md)
- [Evaluation protocol](docs/evaluation.md)
- [Data card](docs/data_card.md)
- [Architecture decisions (ADRs)](docs/adr.md)
- [Troubleshooting runbook](docs/troubleshooting.md)
- [Learning notes](docs/learning_notes/README.md) (historical learning sequence)

**Limitations:** optional ML components require runtime validation; Ollama and the Docker daemon were offline during the audit. Full-corpus answer accuracy, comprehensive security testing, and a hosted deployment remain unverified. The local database has reviewed TCS figures and Wipro revenue/operating profit, while other company metrics remain incomplete. Legacy mode is single-workspace; `SAAS_MODE=true` enables an operator-provisioned isolated pilot (not yet independently penetration-tested).


### Customer workspace pilot
Enable `SAAS_MODE=true` and a separate `OMNIFEX_ADMIN_KEY` to provision isolated
customer accounts from the operator console. The existing demo remains available
when account mode is off. See [deployment instructions](docs/deployment.md)
for configuration, safe public-only seeding and limitations.
