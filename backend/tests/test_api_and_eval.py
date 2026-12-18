"""Tests for evaluation metrics and FastAPI endpoints."""

from __future__ import annotations

from pathlib import Path

from app.core.config import Settings
from app.main import create_app
from fastapi.testclient import TestClient

from evaluation.metrics.answers import (
    abstention_precision_recall,
    citation_coverage,
    citation_precision,
    numerical_match,
)
from evaluation.metrics.retrieval import (
    mean_reciprocal_rank,
    ndcg_at_k,
    precision_at_k,
    recall_at_k,
)


def test_retrieval_and_answer_metrics():
    ret = ["a", "b", "c", "d"]
    rel = {"b", "d"}
    assert recall_at_k(ret, rel, 2) == 0.5
    assert recall_at_k(ret, rel, 4) == 1.0
    assert precision_at_k(ret, rel, 4) == 0.5
    assert mean_reciprocal_rank([ret], [rel]) == 0.5
    assert 0.0 < ndcg_at_k(ret, rel, 4) < 1.0

    assert numerical_match("25.02", "25.00", rel_tolerance=0.01) is True
    assert numerical_match("30.00", "25.00", rel_tolerance=0.01) is False
    assert citation_precision(["a", "b"], {"b"}) == 0.5
    assert citation_coverage(3, 4) == 0.75
    p, r = abstention_precision_recall([True, False, True], [True, True, False])
    assert p == 0.5 and r == 0.5


def test_api_health_upload_dedupe_and_delete(tmp_path: Path):
    cfg = Settings(
        data_raw_dir=tmp_path / "raw",
        data_processed_dir=tmp_path / "processed",
        eval_results_dir=tmp_path / "eval",
    )
    app = create_app(settings=cfg, db_path=str(tmp_path / "api.db"))
    client = TestClient(app)

    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.json()["status"] == "ok"

    # Malformed upload rejected
    r_bad = client.post(
        "/api/documents/upload",
        data={"company": "TCS", "fiscal_year": "FY2025"},
        files={"file": ("bad.pdf", b"not a real pdf", "application/pdf")},
    )
    assert r_bad.status_code == 400

    import pymupdf
    with pymupdf.open() as pdf:
        page = pdf.new_page()
        page.insert_text((72, 72), "Revenue from operations: 100 crore. Annual financial report FY2025.")
        valid_pdf = pdf.tobytes()

    # Valid upload succeeds
    r_ok = client.post(
        "/api/documents/upload",
        data={"company": "TCS", "fiscal_year": "FY2025", "ticker": "TCS"},
        files={"file": ("tcs_fy25.pdf", valid_pdf, "application/pdf")},
    )
    assert r_ok.status_code == 201
    doc_id = r_ok.json()["document_id"]
    assert r_ok.json()["page_count"] == 1
    assert app.state.store.list_chunks(doc_id)

    # Duplicate upload rejected
    r_dup = client.post(
        "/api/documents/upload",
        data={"company": "TCS", "fiscal_year": "FY2025"},
        files={"file": ("tcs_fy25_copy.pdf", valid_pdf, "application/pdf")},
    )
    assert r_dup.status_code == 409

    # Query returns empty abstention cleanly on empty corpus
    r_q = client.post("/api/research/query", json={"question": "What was TCS revenue in FY2025?"})
    assert r_q.status_code == 200
    assert r_q.json()["abstained"] is True

    # Delete removes document
    r_del = client.delete(f"/api/documents/{doc_id}")
    assert r_del.status_code == 200
    assert client.get(f"/api/documents/{doc_id}").status_code == 404
