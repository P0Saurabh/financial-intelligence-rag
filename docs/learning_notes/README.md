# Learning Notes

After every major milestone (Days 1–15), add a concise learning note here so the developer can explain, debug, and modify every component independently without AI assistance.

## Required Template for Each Note

1. **Architecture & Data Flow** — Inputs, outputs, and where this module fits in the pipeline.
2. **Why It Exists** — What exact failure mode it prevents.
3. **Math / Algorithmic Intuition** — Core idea behind the method (e.g., cosine similarity, BM25, RRF, cross-encoder scoring, `Decimal` rounding).
4. **Key Functions & Data Structures** — Files, classes, and state contracts.
5. **Alternatives & Tradeoffs** — What else we could have used and why we chose this.
6. **Common Bugs & Debugging Tips** — How it usually breaks and how to spot it fast.
7. **How to Modify Without AI** — Concrete guide for extending or tuning the module.
8. **5 Interview Questions** — Plus concise answers grounded in our actual code.
9. **Hands-On Exercise** — Small experiment to run (e.g., change chunk size, add a financial ratio, adjust retry budget) and compare outputs.

## Planned Index

- [00_phase0_feasibility.md](00_phase0_feasibility.md) — Hardware check, dataset verification, Ollama smoke test *(Done)*
- [01_ingestion_and_parsing.md](01_ingestion_and_parsing.md) — PDF validation, provenance, PyMuPDF/Docling tables *(Done)*
- [02_v1_baseline_and_eval.md](02_v1_baseline_and_eval.md) — Plain baseline & locked eval harness *(Done)*
- [03_v2_hybrid_retrieval.md](03_v2_hybrid_retrieval.md) — BM25, RRF, metadata filters, reranking *(Done)*
- [04_v3_financial_reasoning.md](04_v3_financial_reasoning.md) — Table-aware chunks, decomposition, `Decimal` calculators *(Done)*
- [05_v4_langgraph_agent.md](05_v4_langgraph_agent.md) — Bounded state, retries, verification, abstention *(Done)*
- [06_api_ui_and_docker.md](06_api_ui_and_docker.md) — FastAPI, Next.js, Docker Compose *(Done)*
- [07_final_eval_and_ablations.md](07_final_eval_and_ablations.md) — Real eval findings, bug fixes & next ablations *(Done)*
- [08_public_edition_cloudflare.md](08_public_edition_cloudflare.md) — Public Cloudflare edition: static SEC data, browser-side engine, like-for-like growth *(Done)*
