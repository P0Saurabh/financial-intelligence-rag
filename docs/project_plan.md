# Project Plan & 15-Day Roadmap

**Budget:** ₹0 paid services  
**Delivery:** Local-first, reproducible MVP  
**Planning Target:** 15 focused days (extend if evaluation or hardware requires it)

---

## Phase 0 — Environment, Data & Feasibility Verification (Before Coding)

Do **not** install heavy dependencies or write the full pipeline until Phase 0 is documented:

- [ ] Inspect host hardware: CPU cores, RAM, free disk space, GPU/VRAM (if any).
- [ ] Verify Python 3.11+ availability and package compatibility.
- [ ] Verify links and licenses for all candidate datasets: FinanceBench, T2-RAGBench, FinQA, TAT-QA, SEC EDGAR, and official TCS/Infosys/Wipro IR pages.
- [ ] Download a small sample: 10–15 actual annotated benchmark examples + 3 official annual reports (one per company).
- [ ] Inspect real PDF layout, table complexity, printed vs. PDF page numbering, units, and OCR need.
- [ ] Run a local Ollama generation smoke test and measure RAM usage & tokens/sec.
- [ ] Select **exact primary benchmark** (+ optional secondary numerical dataset) and lock the split policy.
- [ ] Record SHA-256 checksums and metadata for downloaded sample files.
- [ ] Produce a **Phase 0 Feasibility Report** (hardware profile, pinned dependencies, chosen subset, V1 baseline definition, evaluation split).

---

## 15-Day Execution Roadmap

| Days | Phase / Milestone | Key Deliverables | Gate / Check |
|---|---|---|---|
| **1** | Phase 0 Verification | Hardware report, license/link audit, sample PDFs & benchmark inspection, Ollama smoke test | Feasibility documented; no blocked dependencies |
| **2–3** | Ingestion & Parsing | Upload + allowlisted HTTPS ingest, SHA-256 dedupe, metadata schema, PyMuPDF + Docling table extraction, OCR fallback, small fixtures | Real PDFs parsed with preserved PDF/printed page mapping & flagged low-quality tables |
| **4–5** | **V1 Baseline** & Eval Harness | Plain Python dense RAG, fixed-size chunks, local LLM, locked evaluation harness (`Recall@K`, numerical accuracy, citation precision, latency) | End-to-end V1 baseline run; genuine metrics recorded |
| **6–7** | **V2 Hybrid Retrieval** | LangChain Document/splitter/retriever interfaces, BM25 + dense hybrid search, metadata filters, RRF fusion, cross-encoder reranker | Ablation comparing V1 vs. V2 on identical corpus & queries |
| **8–9** | **V3 Financial Reasoning** | Section- & table-aware chunking, structured table facts, query classification/decomposition, allowlisted `Decimal` calculators, unit/period/basis normalization | Multi-company / multi-year comparison works with calculation traces |
| **10–11** | **V4 LangGraph Agent** | Typed LangGraph state, conditional routing, bounded retry budget (e.g., 2 extra retrieval rounds), programmatic citation/number checks, abstention labels | Unsupported/ambiguous queries properly flagged or abstained |
| **12–13** | API, UI & Packaging | FastAPI endpoints + Pydantic schemas, Next.js TypeScript UI (filters, evidence viewer, comparison table, calc trace, eval dashboard), Docker Compose | Full local stack runs from documented commands |
| **14–15** | Final Eval, Docs & Demo | Held-out evaluation across V1–V4, ablations, security/edge-case tests, final README/eval report, GitHub Actions offline tests, recorded demo | All acceptance criteria passed; honest metrics & limitations published |

---

## Version Comparison Matrix

| Version | Retrieval | Parsing / Facts | Reasoning / Agent | Verification |
|---|---|---|---|---|
| **V1** | Dense only, fixed chunks | Raw text (PyMuPDF) | Direct single-pass prompt | None (baseline) |
| **V2** | Dense + BM25 + RRF + filters + reranker (LangChain) | Text + metadata | Single-pass prompt | Retrieval logging |
| **V3** | Hybrid + financial-aware chunks | Tables + structured facts (Docling) | Decomposition + `Decimal` tools | Unit/basis normalization |
| **V4** | Iterative hybrid retrieval | Tables + structured facts | LangGraph bounded state machine | Citation + arithmetic + abstention |

---

## Learning Gates (After Every Milestone)

Per the specification, after each milestone write a short note inside `docs/learning_notes/` covering:
1. Architecture and data flow
2. Why each component exists
3. Mathematical / algorithmic intuition
4. Key functions and data structures
5. Alternatives considered and tradeoffs
6. Common bugs & how to debug them
7. How to modify it without AI
8. 5 interview questions (+ concise answers)
9. 1 hands-on exercise (e.g., change chunk size, add a ratio formula, modify retry routing, compare metrics)

---

## Definition of Done (MVP Acceptance Criteria)

- [ ] Verified official PDFs ingested with checksums and complete provenance metadata.
- [ ] Answers factual and multi-year comparison queries with cited pages/tables.
- [ ] Produces repeatable `Decimal` calculations with formulas, operands, units, and reporting basis.
- [ ] Refuses/abstains on missing, conflicting, or noncomparable data instead of fabricating answers.
- [ ] All four versions (V1–V4) run on the **same corpus and held-out test set**.
- [ ] Genuine benchmark metrics and failure analysis recorded (zero invented gains).
- [ ] Core security & edge-case tests pass (prompt injection, wrong year, unit mismatch, duplicate upload, malformed PDF).
- [ ] Reproducible local setup documented (offline-capable after initial downloads).
