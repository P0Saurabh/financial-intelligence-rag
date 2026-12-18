"""Run controlled V1-V4 evaluation on the real indexed FinanceBench corpus.

Writes genuine measured JSON result files into `evaluation/results/` so the
Next.js Evaluation Dashboard and `docs/evaluation.md` display real numbers only.
"""

from __future__ import annotations

import json
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app.agents.workflow import ResearchWorkflow
from app.ingestion.store import MetadataStore
from app.schemas.documents import RagVersion

from evaluation.experiments.runner import run_benchmark


def main() -> None:
    db_path = ROOT / "data" / "processed" / "metadata.db"
    eval_path = ROOT / "data" / "processed" / "financebench_eval_set.json"
    out_dir = ROOT / "evaluation" / "results"

    if not db_path.exists() or not eval_path.exists():
        raise FileNotFoundError(
            "Run `scripts/ingest_financebench.py` first to build metadata.db and eval set."
        )

    source = MetadataStore(db_path)
    sandbox = tempfile.TemporaryDirectory()
    store = MetadataStore(Path(sandbox.name) / "benchmark.db")
    for doc in source.list_documents():
        if doc.parser_version == "financebench-extracted-page":
            store.ingest_atomic(doc, source.list_chunks(doc.document_id), [])
    workflow = ResearchWorkflow(store=store, max_retries=0, persist_runs=False)
    examples = json.loads(eval_path.read_text(encoding="utf-8"))

    # Use explicit no-filter corpus retrieval across all indexed FinanceBench pages
    prepared = [
        {
            "query_id": ex["query_id"],
            "question": ex["question"],
            "expected_answer": ex.get("expected_answer"),
            "relevant_evidence_ids": ex["relevant_evidence_ids"],
        }
        for ex in examples
    ]

    summaries = []
    for version in (RagVersion.V1, RagVersion.V2, RagVersion.V3, RagVersion.V4):
        summary = run_benchmark(
            workflow=workflow,
            examples=prepared,
            version=version,
            output_dir=out_dir,
            model_name="bm25_extractive_no_llm",
            track="financebench_extracted_pages_corpus_filters",
            k=5,
        )
        summaries.append(
            {
                "version": summary["version"],
                "run_id": summary["run_id"],
                "num_examples": summary["num_examples"],
                "recall_at_5": summary["recall_at_5"],
                "precision_at_5": summary["precision_at_5"],
                "mrr": summary["mrr"],
                "ndcg_at_5": summary["ndcg_at_5"],
                "p50_latency_ms": summary["p50_latency_ms"],
                "p95_latency_ms": summary["p95_latency_ms"],
            }
        )

    print(json.dumps(summaries, indent=2))
    sandbox.cleanup()


if __name__ == "__main__":
    main()
