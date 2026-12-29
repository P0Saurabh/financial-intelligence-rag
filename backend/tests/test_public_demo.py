"""The public demo: one service with the web pages, read only, no operator access."""

import pytest
from app.core.config import Settings
from app.main import create_app
from fastapi.testclient import TestClient


@pytest.fixture
def demo(tmp_path):
    site = tmp_path / "site"
    site.mkdir()
    (site / "index.html").write_text("<h1>Omnifex</h1>", encoding="utf-8")
    cfg = Settings(_env_file=None, app_env="production", public_readonly_demo=True, enable_admin_endpoints=False,
                   static_dir=site, omnifex_api_key="", omnifex_admin_key="", saas_mode=False, rate_limit_per_minute=5)
    return TestClient(create_app(cfg, db_path=str(tmp_path / "demo.db")))


def test_pages_and_api_share_one_address(demo):
    assert "Omnifex" in demo.get("/").text
    assert demo.get("/api/health").json()["public_demo"] is True
    assert demo.get("/missing.js").status_code == 404
    assert demo.get("/../demo.db").status_code == 404


def test_page_files_do_not_use_up_the_question_limit(demo):
    for _ in range(20):
        assert demo.get("/").status_code == 200
    codes = [demo.get("/api/documents").status_code for _ in range(6)]
    assert codes == [200] * 5 + [429]


@pytest.mark.parametrize(("method", "path"), [
    ("POST", "/api/documents/upload"), ("POST", "/api/documents/ingest"), ("DELETE", "/api/documents/x"),
    ("GET", "/api/admin/overview"), ("GET", "/api/admin/facts/pending"), ("POST", "/api/admin/accounts"),
    ("POST", "/api/evaluation/run"), ("GET", "/api/research/runs"), ("GET", "/api/research/res_1"),
])
def test_visitors_cannot_change_or_read_private_things(demo, method, path):
    kwargs = {"files": {"file": ("a.pdf", b"%PDF-1.4")}} if path.endswith("upload") else {}
    assert demo.request(method, path, **kwargs).status_code in {401, 403, 404, 422}


@pytest.mark.parametrize(("text", "found"), [
    ("[Total net sales]\n416,161\n391,035\n383,285", True),
    ("Net sales growth note\n1,000", False),
    ("Net sales\n1\n2\n3\n416,161", False),
    ("Total net sales were strong. Later: 416,161", False),
    ("Revenue]\nYear Ended\nJan 26, 2025\nJan 28, 2024\n$\n416,161", True),
])
def test_a_demo_figure_must_stand_beside_its_label(text, found):
    from decimal import Decimal

    from scripts.build_demo import LABELS, beside_label

    assert beside_label(text, LABELS["revenue"][0], Decimal(416161)) is found


def test_the_shipped_demo_holds_only_confirmed_public_filings():
    import json
    from pathlib import Path

    from app.agents.workflow import ResearchWorkflow
    from app.ingestion.store import MetadataStore

    root = Path(__file__).resolve().parents[2] / "demo"
    if not (root / "metadata.db").exists():
        pytest.skip("The demo database has not been built.")
    import shutil
    import tempfile

    with tempfile.TemporaryDirectory(ignore_cleanup_errors=True) as folder:
        store = MetadataStore(shutil.copy(root / "metadata.db", folder))
        listed = json.loads((root / "filings.json").read_text(encoding="utf-8"))
        assert {d.sha256_checksum for d in store.list_documents()} and len(store.list_documents()) == len(listed)
        facts = store.query_facts()
        assert len(facts) == 4 * len(listed)
        assert all(ResearchWorkflow.fact_matches_source(f, store.get_chunk(f.evidence_id)) for f in facts)
        assert all(f.notes.startswith("sec_edgar_xbrl_matched_on_page") for f in facts)
