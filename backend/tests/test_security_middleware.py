"""Tests for API key auth, sliding-window rate limiter, and security headers."""

from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_security_headers_and_api_key_enforcement(tmp_path: Path):
    cfg = Settings(
        data_raw_dir=tmp_path / "raw",
        data_processed_dir=tmp_path / "processed",
        eval_results_dir=tmp_path / "eval",
        omnifex_api_key="test-secret-key",
        rate_limit_per_minute=20,
    )
    client = TestClient(create_app(settings=cfg, db_path=str(tmp_path / "sec.db")))

    # Health remains public and includes security headers
    r_health = client.get("/api/health")
    assert r_health.status_code == 200
    assert r_health.headers["X-Content-Type-Options"] == "nosniff"
    assert r_health.headers["X-Frame-Options"] == "DENY"
    assert r_health.headers["Cache-Control"] == "no-store"

    # Protected route rejects missing or wrong key
    assert client.get("/api/documents").status_code == 401
    assert (
        client.get("/api/documents", headers={"X-API-Key": "wrong"}).status_code == 401
    )

    # Valid key succeeds
    r_ok = client.get("/api/documents", headers={"X-API-Key": "test-secret-key"})
    assert r_ok.status_code == 200


def test_rate_limiter_returns_429(tmp_path: Path):
    cfg = Settings(
        data_raw_dir=tmp_path / "raw",
        data_processed_dir=tmp_path / "processed",
        eval_results_dir=tmp_path / "eval",
        rate_limit_per_minute=2,
    )
    client = TestClient(create_app(settings=cfg, db_path=str(tmp_path / "rl.db")))

    assert client.get("/api/documents").status_code == 200
    assert client.get("/api/documents").status_code == 200
    r_limited = client.get("/api/documents")
    assert r_limited.status_code == 429
    assert "Retry-After" in r_limited.headers
