# Learning Note 00 — Phase 0 Feasibility & Hardware Planning

## 1. Architecture & Data Flow
Phase 0 runs **before** writing pipeline code. It verifies three constraints:
`Real Hardware + Installed Runtimes` + `Verified Data Sources & Licenses` → `Config-Driven Lightweight Defaults`.

## 2. Why It Exists
Without Phase 0, developers frequently:
- Pick a 7B+ LLM or `bge-m3` embedding model that OOM-crashes their laptop.
- Discover halfway through that a dataset license restricts their use or that links are dead.
- Confuse Docker service overhead with core app requirements.

## 3. Core Intuition
- **Memory budget rule:** A quantized 4-bit `3B` LLM uses roughly ~2 GB RAM for weights plus KV-cache overhead. When Windows + IDE + browser already consume ~14 GB of 15.35 GB, running heavy Docker stacks or `7B` models locally leads to swapping and slowdowns.
- **Swap via config, not rewrites:** Using `.env` to pick `EMBEDDING_MODEL`, `RERANKER_MODEL`, `OLLAMA_MODEL`, `QDRANT_MODE=local`, and `DATABASE_URL=sqlite:///...` lets the exact same codebase scale cleanly from a budget laptop to a stronger machine or cloud GPU.

## 4. Key Tradeoffs
- `bge-small-en-v1.5` vs `bge-m3`: Smaller model is ~10x lighter and much faster on CPU, at some cost to multilingual/long-context recall. Good baseline for English corporate filings.
- Qdrant embedded (`local`) vs Docker: Zero extra background RAM during development; Docker Compose is reserved for final packaging.
- CPU-first vs CUDA: Because `nvidia-smi` failed in our probe, assuming CUDA works would break setup. CPU-first guarantees reproducibility.

## 5. Common Bugs & Debugging Tips
- **Unverified GPU:** Windows WMI can list an NVIDIA GPU even when `nvidia-smi` isn't working or drivers/CUDA toolkit aren't configured for PyTorch. Always verify inside the target Python env.
- **Free RAM vs Total RAM:** 16 GB total RAM does not mean 16 GB available for Python/Ollama. Always check *free* RAM before loading models.
- **Dataset license mix-ups:** FinanceBench's open 150-question sample is non-commercial; FinQA code is MIT; TAT-QA dataset is CC-BY-4.0. Always check *code* vs *dataset* licenses separately.

## 6. How to Modify Without AI
To upgrade this project when you get a stronger laptop (or run on Colab/Kaggle):
1. Copy `.env.example` to `.env`.
2. Change `OLLAMA_MODEL=qwen2.5:7b`, `EMBEDDING_MODEL=BAAI/bge-m3`, `RERANKER_MODEL=BAAI/bge-reranker-base`.
3. Optionally switch `DEVICE=cuda` after verifying `torch.cuda.is_available()`.
4. Re-run indexing and the **same** evaluation harness to measure the delta honestly.

## 7. 5 Interview Questions
1. **Why run Phase 0 hardware/data checks before coding a RAG pipeline?**
   To match model/index sizes to real memory limits, verify licenses/links early, and avoid building around unverified assumptions.
2. **What's the difference between total RAM and available RAM when sizing local LLMs?**
   The OS, IDE, and browser already consume memory; only free RAM is available for weights, KV-cache, and PDF parsing.
3. **Why use CPU-first defaults even if a machine lists a GTX 1650?**
   `nvidia-smi` returned an error in the probe; until runtime compatibility is confirmed inside the venv, CPU-first ensures reproducibility.
4. **Why separate `FinanceBench` full-corpus retrieval from gold-evidence QA?**
   Giving the model the gold passage tests *reasoning/math* only, hiding retrieval failures. Both tracks must be reported separately.
5. **When would you use a free cloud GPU (Colab/Kaggle) in this project?**
   For optional heavier tasks like batch `bge-m3` embeddings, larger benchmark sweeps, or LoRA/QLoRA fine-tuning after the main MVP passes.

## 8. Hands-On Exercise
After installing Ollama, pull `qwen2.5:3b` and run a single prompt asking for a JSON response. Record how long it takes and how much RAM rises in Task Manager, then add those real numbers to `docs/phase0_report.md`.
