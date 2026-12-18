"""Experiment runner skeleton for controlled V1â€“V4 evaluations."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

from app.agents.workflow import ResearchWorkflow
from app.schemas.documents import RagVersion, ResearchQueryRequest

from evaluation.metrics.retrieval import (
    mean_reciprocal_rank,
    ndcg_at_k,
    precision_at_k,
    recall_at_k,
)


def run_benchmark(
    workflow: ResearchWorkflow,
    examples: list[dict[str, Any]],
    version: RagVersion,
    output_dir: Path,
    model_name: str = "extractive_no_llm",
    track: str = "full_corpus",
    k: int = 5,
) -> dict[str, Any]:
    """Execute a list of benchmark questions against a single RAG version.

    Each example dict should contain:
      - `query_id`: str
      - `question`: str
      - `relevant_evidence_ids`: list[str]
      - optional `companies`, `fiscal_years`, `expected_answer`
    """
    records: list[dict[str, Any]] = []
    all_retrieved: list[list[str]] = []
    all_relevant: list[set[str]] = []
    latencies: list[float] = []

    for ex in examples:
        req = ResearchQueryRequest(
            question=ex["question"],
            version=version,
            companies=ex.get("companies"),
            fiscal_years=ex.get("fiscal_years"),
            top_k=k,
            use_llm=False,
        )
        resp = workflow.run(req)
        ret_ids = resp.retrieved_evidence_ids
        rel_ids = set(ex.get("relevant_evidence_ids", []))
        all_retrieved.append(ret_ids)
        all_relevant.append(rel_ids)
        latencies.append(resp.latency_ms)

        records.append(
            {
                "query_id": ex.get("query_id"),
                "track": track,
                "question": ex["question"],
                "expected_answer": ex.get("expected_answer"),
                "actual_answer": resp.answer,
                "calculation_trace": [c.model_dump(mode="json") for c in resp.calculations],
                "selected_evidence_ids": [c.evidence_id for c in resp.citations],
                "retrieved_chunk_ids": ret_ids,
                "verification_label": resp.verification_label.value,
                "abstained": resp.abstained,
                "retry_count": resp.retry_count,
                "latency_ms": resp.latency_ms,
                "recall_at_k": recall_at_k(ret_ids, rel_ids, k),
                "precision_at_k": precision_at_k(ret_ids, rel_ids, k),
                "ndcg_at_k": ndcg_at_k(ret_ids, rel_ids, k),
            }
        )

    sorted_lat = sorted(latencies)
    p50 = sorted_lat[len(sorted_lat) // 2] if sorted_lat else 0.0
    p95_idx = min(len(sorted_lat) - 1, int(len(sorted_lat) * 0.95)) if sorted_lat else 0
    p95 = sorted_lat[p95_idx] if sorted_lat else 0.0

    config_str = json.dumps({"version": version.value, "model": model_name, "k": k}, sort_keys=True)
    summary = {
        "run_id": f"{version.value}_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}",
        "version": version.value,
        "track": track,
        "model_name": model_name,
        "config_hash": hashlib.sha256(config_str.encode()).hexdigest()[:12],
        "num_examples": len(examples),
        f"recall_at_{k}": round(
            sum(r["recall_at_k"] for r in records) / len(records), 4
        ) if records else 0.0,
        f"precision_at_{k}": round(
            sum(r["precision_at_k"] for r in records) / len(records), 4
        ) if records else 0.0,
        "mrr": round(mean_reciprocal_rank(all_retrieved, all_relevant), 4),
        f"ndcg_at_{k}": round(
            sum(r["ndcg_at_k"] for r in records) / len(records), 4
        ) if records else 0.0,
        "p50_latency_ms": round(p50, 2),
        "p95_latency_ms": round(p95, 2),
        "records": records,
    }

    output_dir.mkdir(parents=True, exist_ok=True)
    out_path = output_dir / f"{summary['run_id']}.json"
    out_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary
