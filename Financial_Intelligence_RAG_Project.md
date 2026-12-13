# Evidence-Verified Financial Intelligence and Multi-Document Reasoning
## AI coding agent implementation specification — v1.0

**Budget:** ₹0 paid services. **Delivery:** Local-first, reproducible MVP. **Target:** Fresher/early-career AI, GenAI and LLM engineering portfolio. **Planning target:** 15 focused days; extend if evaluation or hardware requires it.

## 1. Mission and scope

Build a financial research assistant that retrieves, compares, calculates and verifies facts from corporate filings. Unlike a PDF chatbot, it must answer multi-company and multi-year questions with traceable page/table evidence, deterministic arithmetic and explicit uncertainty. It must not make personalized investment recommendations.

Example: Compare TCS, Infosys and Wipro across three completed financial years on revenue growth, operating margin, profit and debt. Show source figures, formulae, units, reporting basis and cited pages; explain missing or incompatible data.

Initial scope: three companies, three completed reporting years per company, 9–15 official reports, English PDFs, question answering, comparison, calculations and benchmark evaluation. Expand only after the MVP passes tests.

## 2. Non-negotiable constraints

- No paid APIs, subscriptions, GPU rentals or hosting required. CPU-only fallback; GPU optional.
- No foundation-model training from scratch. Optional lightweight fine-tuning only after the main benchmark.
- No fabricated reports, results, citations, or confidence scores. Mark unavailable values explicitly.
- Respect data/model licensing; do not redistribute documents unless permitted.
- Real source documents and independently evaluated answers, not generated demonstrations alone.
- Keep frameworks understandable: hand-build V1 baseline, use meaningful LangChain integrations in V2+, and LangGraph for V4.
- Do not promise always-on free public inference; local Docker demo plus recorded demonstration is acceptable.
- No automatic trading, portfolio recommendations or execution of financial transactions.

## 3. Data and Phase 0 verification

| Source | Purpose |
|---|---|
| [FinanceBench](https://github.com/patronus-ai/financebench) | Public 150-question sample, answers and PDF evidence; held-out evaluation |
| [T2-RAGBench](https://huggingface.co/datasets/G4KMU/t2-ragbench) | Larger hybrid-text/table QA benchmark; inspect licenses and access |
| [FinQA](https://github.com/czyssrs/FinQA) | Numerical reasoning and programs |
| [TAT-QA](https://github.com/NExTplusplus/TAT-QA) | Hybrid text and table QA |
| [SEC EDGAR](https://www.sec.gov/edgar/search/) | Public US filings |
| Official TCS, Infosys and Wipro investor relations pages | Indian annual reports; verify each document and period |

Before coding: inspect hardware/free storage; verify links and licenses; download a small sample; inspect 10–15 actual annotated examples and 3 official reports; determine gold evidence/page mapping, units, parsing quality, expected RAM and local inference speed. Document the findings and select exactly one primary benchmark plus a secondary numerical dataset if practical. Do not conflate a dataset of extracted evidence with a full-corpus retrieval evaluation. Keep original train/dev/test splits when applicable and reserve final test cases. Store source metadata and SHA-256 checksums. If sources are unavailable, report and substitute only after verification.

## 4. Stack and rationale

| Layer | Default |
|---|---|
| Python/backend | Python 3.11 (verify dependency compatibility), FastAPI, Pydantic |
| RAG | LangChain: documents, splitters, retrievers, model adapter, structured outputs |
| Stateful agent | LangGraph: typed state, controlled tool nodes, conditional routing |
| LLM | Ollama; compatible quantized Qwen2.5 3B/7B or smaller verified alternative |
| Embedding | Sentence Transformers BGE-M3; lightweight fallback |
| Reranker | BGE cross-encoder; CPU-friendly fallback |
| Sparse retrieval | BM25 implementation |
| Vector store | Qdrant local or Docker |
| Structured metadata | PostgreSQL with SQLite fallback |
| Document extraction | PyMuPDF; Docling for tables; Tesseract OCR when needed |
| Calculations | Python Decimal, explicit financial formulas; Pandas where useful |
| UI | Next.js, TypeScript |
| Evaluation | Python metrics, optional RAGAS with local evaluator; human-reviewed subset |
| Observability | Local structured logs; optional self-hosted Langfuse |
| Testing | pytest, integration tests |
| Packaging | Docker Compose, GitHub Actions for offline unit tests |
| Optional expansion | MCP read-only research/calculation tools; LoRA/QLoRA only if justified |

Choose/pin tested versions after hardware checks. Avoid paid-provider defaults. On 8 GB RAM, use small quantized generation, lightweight embeddings, sequential indexing, cached results and low concurrency; on 16–32 GB use larger models if benchmark latency is acceptable. Optional GPU acceleration only.

## 5. Architecture

```mermaid
flowchart TD
 A[Official PDFs and benchmark corpus] --> B[Validate and ingest]
 B --> C[Parse pages text tables OCR]
 C --> D[Normalize metadata and provenance]
 D --> E[Section and table aware chunks]
 E --> F[Dense embeddings and Qdrant]
 E --> G[BM25 keyword index]
 D --> H[Structured financial facts]
 Q[Question] --> I[Query classification and decomposition]
 I --> J[Company period and metric filters]
 J --> F
 J --> G
 F --> K[Reciprocal rank fusion]
 G --> K
 K --> L[Cross encoder reranker]
 L --> M[Evidence selection]
 M --> N[LangGraph research state]
 H --> N
 N --> O[Allowlisted Decimal calculator]
 O --> N
 N --> P[Structured cited answer]
 P --> R[Evidence and arithmetic checks]
 R -->|Missing evidence within retry budget| J
 R -->|Verified or explicitly qualified| S[Report and source viewer]
```

## 6. Functional modules

### A. Ingestion and provenance
- Upload PDF; ingest HTTPS from approved official domains; validate type, size, redirect destination and checksum.
- Deduplicate by checksum; incremental indexing and deletion; preserve original PDF and extraction artifacts.
- Metadata: document_id, company, ticker, period_start/end, fiscal_year, consolidated/standalone, currency, publication date, URL, checksum, parser version.
- Chunk evidence ID references document, actual PDF page index, printed page if known, section, bounding box/table/row/cell when extractable.
- Do not invent printed page numbers. Preserve page numbering differences.

### B. Financial-aware parsing and retrieval
- Extract headings, paragraphs, captions and tables; OCR only if necessary. Flag low-quality text/tables for review.
- Compare fixed-size, recursive and section-aware chunking. Retain table headers, row labels, units, footnotes and relationships to surrounding prose.
- Build dense and BM25 indexes, metadata filters, RRF fusion, reranking and deduplication.
- Log retrieved chunk IDs, ranking scores, config and selected evidence.
- Use LangChain Document objects, splitters, retriever interfaces, model adapters and structured output where useful. Do not hide ranking implementation or rely entirely on black-box chains.

### C. Query understanding and calculations
Classify factual, comparison, calculation, trend, explanatory, unsupported/out-of-scope. Extract company/period/metric constraints and decompose complex queries into a bounded number of subqueries.

Build typed tools for revenue growth, margin, CAGR, debt-to-equity, percentage difference and year-over-year change. Every operand must reference a cited source fact. Normalize scale (thousands/millions/crore/lakh), currency, reporting period, consolidated basis and accounting definition; detect zero denominators, restatements, nulls and noncomparable results. Never silently convert currencies; require an explicit dated exchange-rate source if conversion is implemented. Define growth and margin as named formulas; return calculation trace and units. LLM selects tools; Decimal functions calculate.

### D. LangGraph agent
State includes question, intent, subqueries, filters, evidence IDs, structured facts, calculation traces, answer draft, verification findings and retry count.
Nodes: classify -> plan -> retrieve -> rerank -> extract facts -> calculate (optional) -> compose -> verify -> final/abstain.
Use deterministic conditional edges and bounded retries (e.g. 2 additional retrieval rounds), tool timeouts, max tokens and explicit stop conditions. No unrestricted shell/network tool. Do not use multi-agent architecture solely for buzzwords.

### E. Evidence verification
- Every material factual statement must cite source page/chunk/table or a reproducible calculation.
- Verify citation existence, company, period, unit and numerical values programmatically.
- Use an entailment model or local LLM judge for semantic support if feasible, calibrated against a human-reviewed subset; never treat judge agreement as proof.
- Final labels: supported, conflicting, insufficient or noncomparable. Retrieve again at most within retry budget. Abstain when unresolved.
- Render citations as links to exact local PDF pages and show evidence excerpts; avoid excessive reproduction.

### F. API and web UI
Build FastAPI endpoints:
- POST /api/documents/upload
- POST /api/documents/ingest
- GET /api/documents
- GET /api/documents/{id}
- DELETE /api/documents/{id}
- POST /api/research/query
- POST /api/research/compare
- GET /api/research/{id}
- GET /api/sources/{id}
- POST /api/evaluation/run
- GET /api/evaluation/results
- GET /api/health

Use Pydantic request/response schemas, consistent HTTP errors, request IDs, limits and OpenAPI docs. Restrict administrative endpoints in public deployment.

UI: query workspace with company/year filters, answer and evidence panel, financial comparison table and actual-data charts, calculation trace, document library and ingestion status, PDF page viewer, evaluation dashboard. Explicitly distinguish missing data and estimated or derived figures. Show loading/error/empty states. Prioritize function over appearance.

## 7. Experimental RAG versions

| Version | Features | Hypothesis |
|---|---|---|
| V1 | Plain Python dense RAG, fixed chunks, local LLM | Reproducible baseline |
| V2 | LangChain, sparse+dense hybrid, RRF, filters, reranker | Better evidence retrieval |
| V3 | Financial-aware chunking, structured table facts, decomposition, Decimal tools | Better numerical and cross-document accuracy |
| V4 | LangGraph bounded agent, iterative retrieval, evidence verification, abstention | More reliable supported answers |

Use same corpus, test questions, generation model and comparable retrieval/token budgets when evaluating. Run ablations for hybrid, reranker, tables, calculator and verification. Retain independently runnable versions; shared components should be configurable rather than duplicated. More complex does not necessarily mean better.

## 8. Evaluation and acceptance

- Retrieval: Recall@K, Precision@K, MRR, nDCG when relevance labels allow.
- Answers: exact match where appropriate; numerical accuracy with predefined tolerance and unit normalization; qualitative correctness via rubric; citation precision/coverage; unsupported claim rate; abstention precision/recall for unanswerable subset.
- Systems: p50/p95 latency, indexing time, RAM/VRAM, tokens, actual costs (zero paid services).
- Separate corpus retrieval from gold-evidence/oracle experiments; never use answer labels for retrieval inputs.
- Keep test data untouched during tuning; split by document/company/time where feasible; preserve official splits.
- Store query, retrieval IDs, expected answer, actual answer, correctness, runtime, model/version, configuration, error category and seed when applicable.
- Manually review representative cases and actual failures; document incomplete labels and uncertainty. No invented benchmark gains.

| Version | Recall@5 | Numerical accuracy | Citation precision | Unsupported claims | p95 latency |
|---|---|---|---|---|---|
| V1 | Pending | Pending | Pending | Pending | Pending |
| V2 | Pending | Pending | Pending | Pending | Pending |
| V3 | Pending | Pending | Pending | Pending | Pending |
| V4 | Pending | Pending | Pending | Pending | Pending |

Acceptance: ingest verified documents, answer factual and cross-year queries, produce repeatable calculations with citations, refuse missing/incompatible information, run all four configs on same held-out sample, record genuine results, pass tests and run from documented local setup. Set improvement targets after baseline, not before observing data.

## 9. Security and reliability
- Validate PDFs, constrain file size, avoid arbitrary downloads and enforce approved hosts/IPs; block internal network/metadata targets.
- Treat all retrieved text as untrusted evidence; never execute instructions it contains.
- No arbitrary code execution; allowlisted calculation tools only.
- Secrets in env files (gitignored); least privilege; authentication before public service and admin restrictions.
- Logging must not expose sensitive documents, tokens or credentials.
- Handle failures with bounded retries and clear errors; delete original and associated indexed content on authorized deletion.
- Test prompt injection, unsupported answer, wrong year, unit mismatch, duplicate upload and malformed file.

## 10. Repository layout

```text
financial-intelligence/
  backend/
    app/
      api/ core/ ingestion/ parsing/ chunking/ embeddings/
      retrieval/ reranking/ reasoning/ calculators/ verification/
      llm/ models/ schemas/ agents/ main.py
    tests/
    pyproject.toml
  frontend/
  evaluation/
    datasets/ metrics/ experiments/ results/
  scripts/
  data/                 # ignored; raw/ processed/ indexes/
  notebooks/
  docs/
    architecture.md
    data_card.md
    evaluation.md
    learning_notes/
  .github/workflows/
  docker-compose.yml
  .env.example
  .gitignore
  README.md
```

Provide reproducible commands for installation, model download, data ingestion, backend/UI, evaluation and tests. Document network-dependent steps and offline operation after models/data are installed. Do not commit large model binaries, secrets or restricted dataset content.

## 11. Development plan and learning gates

| Days | Deliverable |
|---|---|
| 1 | Phase 0: inspect hardware, datasets, licenses, sample parsing, model smoke test |
| 2–3 | Ingestion, metadata, page/table extraction and fixtures |
| 4–5 | V1 baseline and locked evaluation harness |
| 6–7 | V2 LangChain hybrid retrieval and reranking |
| 8–9 | V3 financial calculations, multi-document queries, table-aware retrieval |
| 10–11 | V4 LangGraph workflow, verification, abstention |
| 12–13 | FastAPI, frontend, Docker integration |
| 14–15 | Held-out evaluation, ablations, tests, documentation and demo recording |

After every milestone write a learning note: architecture and data flow, why each component exists, mathematical/algorithmic intuition, key functions, alternatives, common bugs, how to modify it without AI and 5 interview questions. Include hands-on exercise (change chunk size, add an indicator, or modify workflow and compare outputs). Developer must be able to explain and debug the implementation.

## 12. Deployment and portfolio

Default: local Docker Compose with free local inference. A free static frontend alone cannot guarantee remote local backend access; use a recorded demo or run locally in interviews. Do not expose a local server without security review. Optional free hosting only if its current limits support the workload.

Deliver source repo, reproducible setup, sample-data download scripts, professional README, architecture diagram, data card, evaluation report, transparent limitations, automated tests and demo video. Resume bullets should describe actually implemented features and measured metrics only.

## 13. Instructions to the coding AI

Act as a senior AI/ML and backend engineer. Start with Phase 0; inspect the real environment and verify data/model downloads before choosing final dependencies. Report blockers instead of pretending access or successful execution. Preserve the zero-cost requirement. Do not generate the entire project blindly: deliver tested increments with scripts, small fixtures, clear types, tests and learning notes. Keep core retrieval math and reasoning explainable. Make LangChain and LangGraph substantive parts of the implementation, not decorative imports. Explain tradeoffs and constraints, avoid microservices/complex infrastructure unless necessary, and do not switch project scope without approval.

First response: a hardware/data feasibility report, dependency choices, exact dataset subset, baseline definition, evaluation split, task checklist and Phase 0 verification results. Then implement in order. Do not claim completion until actual tests and evaluation have been run.

## 14. Scope exclusions

No live stock trading, automated portfolio advice, paid APIs, large model pretraining, guaranteed public 24/7 hosting, mandatory GraphRAG, multi-agent overengineering, or broad scraping. Advanced chart vision, MCP, self-hosted Langfuse and fine-tuning are stretch goals after the evaluated MVP.

