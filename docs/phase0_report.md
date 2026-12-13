# Phase 0 — Hardware, Runtime & Data Feasibility Report

**Date:** 2026-12-14  
**Strategy:** Optimize defaults for the **current laptop** (lightweight, CPU-safe, zero-cost). Offload heavy optional jobs (large embedding batches, optional LoRA/QLoRA fine-tuning) to **free cloud GPUs/CPUs** (Google Colab / Kaggle free tier) until upgrading hardware.

---

## 1. Local Hardware Snapshot (Current Machine)

| Component | Observed Value | Planning Implication |
|---|---|---|
| **OS / Arch** | Windows (`AMD64`) | Use PowerShell scripts and cross-platform Python paths |
| **CPU** | AMD Ryzen 5 5600H (6 physical cores / 12 logical) | Solid for CPU parsing, BM25, Qdrant local, and small quantized models |
| **RAM** | **15.35 GB total** (~1.07 GB free during inspection) | Good total RAM, **tight when browser/IDE are heavy** → keep indexing sequential, concurrency = 1, and use lightweight defaults |
| **GPU** | NVIDIA GeForce GTX 1650 (detected by Windows WMI; `nvidia-smi` failed in detector) | Treat as **unverified CUDA candidate**; design **CPU-first** fallback so everything runs reliably |
| **Disk (working drive)** | **~298.6 GB free** of ~953.9 GB total | Plenty of space for PDFs, Qdrant local indexes, Ollama models, and eval logs |

> **Privacy note:** Hostnames, absolute paths, and environment variables are intentionally omitted.

---

## 2. Installed Runtimes & Missing Tools

| Tool | Status | Version / Action |
|---|---|---|
| **Python** | Installed | `3.12.7` (default), `3.10` available (`py -0`). No `3.11` yet — use `3.12.7` first; verify `docling`/`pymupdf` wheels |
| **Node.js / npm** | Installed | Node `v24.8.0`, npm `11.6.2` (ready for Next.js frontend later) |
| **Docker** | Installed | `28.0.4` (use later for final Compose packaging; run Qdrant/SQLite locally during dev to save RAM) |
| **Git** | Installed | Configured with `sha256` matching GitHub remote |
| **Ollama** | **Not installed** | Install locally for `qwen2.5:3b` (Q4) local inference, or use a free CPU/GPU notebook for larger tests |
| **`uv`** | **Not installed** | Optional fast Python env/package manager (`pip` + `venv` works out of the box) |
| **Tesseract OCR** | **Not installed** | Optional — install only if Phase 0 PDF inspection finds scanned/image-only pages |

---

## 3. Recommended Profile for This Laptop (Upgradeable Later)

**Planned future laptop (shared by user):** AMD Ryzen 7 8745HS, 16 GB RAM, 1 TB SSD, **8 GB NVIDIA GeForce RTX 5050** (Windows 11). On that machine, local `qwen2.5:7b` (Q4), `BAAI/bge-m3`, `BAAI/bge-reranker-base`, and even optional lightweight QLoRA fine-tuning become comfortable locally on CUDA.

| Layer | Now (Ryzen 5 5600H / CPU-first) | Later (Ryzen 7 8745HS + RTX 5050 8 GB / Colab T4) |
|---|---|---|
| **LLM** | `qwen2.5:3b` via Ollama (quantized, ~2 GB) | `qwen2.5:7b` Q4 (CUDA, ~4.7 GB VRAM) |
| **Embeddings** | `BAAI/bge-small-en-v1.5` (~130 MB, fast on CPU) | `BAAI/bge-m3` (CUDA) |
| **Reranker** | `cross-encoder/ms-marco-MiniLM-L-6-v2` (lightweight) | `BAAI/bge-reranker-base` / `bge-reranker-v2-m3` |
| **Vector Store** | Qdrant **embedded local mode** (no Docker RAM overhead) | Qdrant Docker / local |
| **Metadata DB** | **SQLite** (zero daemon overhead) | SQLite or PostgreSQL |
| **Training / Heavy Batch** | None locally (optional Google Colab / Kaggle T4 free tier) | Optional lightweight QLoRA (3B/7B, 4-bit) on 8 GB VRAM or Colab |

All choices remain **config-driven via `.env`**, so upgrading hardware later requires changing environment values — not rewriting code.

---

## 4. Dataset & Official Source Verification

| Source | URL Verified | License / Usage Terms | Role Selected |
|---|---|---|---|
| **FinanceBench** | [github.com/patronus-ai/financebench](https://github.com/patronus-ai/financebench) | Open 150-question sample for **non-commercial use** (full 10k+ dataset requires commercial license) | **Primary public benchmark** (held-out RAG eval) |
| **T²-RAGBench** | [huggingface.co/datasets/G4KMU/t2-ragbench](https://huggingface.co/datasets/G4KMU/t2-ragbench) | `CC-BY-4.0` | Optional expansion for larger hybrid QA |
| **FinQA** | [github.com/czyssrs/FinQA](https://github.com/czyssrs/FinQA) | `MIT` (code) | **Secondary numerical dataset** (calculation & program reasoning) |
| **TAT-QA** | [github.com/NExTplusplus/TAT-QA](https://github.com/NExTplusplus/TAT-QA) | Code: `MIT`, Dataset: `CC-BY-4.0` | Alternative hybrid text+table QA |
| **TCS IR** | [tcs.com/investor-relations/financial-statements](https://www.tcs.com/investor-relations/financial-statements) | Do not redistribute raw PDFs in Git | **MVP corpus** (3 completed FYs) |
| **Infosys IR** | [infosys.com/investors/reports-filings/quarterly-results-and-annual-reports.html](https://www.infosys.com/investors/reports-filings/quarterly-results-and-annual-reports.html) | Do not redistribute raw PDFs in Git | **MVP corpus** (3 completed FYs) |
| **Wipro IR** | [wipro.com/investors/annual-reports](https://www.wipro.com/investors/annual-reports/) | Do not redistribute raw PDFs in Git | **MVP corpus** (3 completed FYs) |

---

## 5. Selected Initial Subset & Split Strategy

- **Primary public benchmark:** `FinanceBench` (150-question open sample, non-commercial portfolio/research use).
  - Reserve a **locked held-out subset** for final evaluation; inspect 10–15 dev examples only during development.
- **Secondary numerical dataset:** `FinQA` (small dev slice for verifying deterministic `Decimal` calculator formulas & traces).
- **Custom Indian corporate filings corpus:** TCS, Infosys, Wipro — 3 completed fiscal years per company (9–15 official English PDFs), stored locally under `data/raw/` (gitignored) with SHA-256 checksums.
- **Track separation:** Keep *full-corpus retrieval evaluation* separate from *gold-evidence / oracle evaluation*.

---

## 6. Remaining Phase 0 Action Items (Before Building V1)

- [x] Download **FinanceBench** open sample (`150` questions, `929,848` bytes) to `data/raw/financebench/financebench_open_source.jsonl` (gitignored).
  - SHA-256: `a5a2aa673e573e55675fc3c0f9aa38c1cf59d2abc91edb077534f71f10a71877`
  - Companies: `32` unique (top 5: PepsiCo 11, Amcor 9, Johnson & Johnson 9, 3M 8, AMD 8)
  - Question types: `50` `metrics-generated`, `50` `domain-relevant`, `50` `novel-generated`
- [x] Install **Ollama** (`v0.40.22`) and pull `qwen2.5:3b` (`1.9 GB`, id `357c53fb659c`).
  - Live `OllamaClient` smoke test: `available: True`, latency **`4.79 s`**, returned valid JSON (`{"status": "ok", "model": "qwen2.5:3b"}`).
- [ ] Download 1 sample annual report each from TCS, Infosys, and Wipro into `data/raw/` and run `python scripts/checksum_manifest.py`.
- [ ] Install optional `[parsing,rag]` extras when ready (deferred to stronger hardware / RTX 5050 laptop or Colab GPU).
