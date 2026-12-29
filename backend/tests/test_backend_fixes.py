"""Regressions found in the December 2026 backend audit."""

import os
import re
import shutil
import sqlite3
import subprocess
import sys
import threading
from decimal import Decimal
from pathlib import Path

import pymupdf
import pytest
from app.core.config import Settings
from app.main import create_app
from app.parsing.fact_extractor import extract_facts_from_chunks
from app.schemas.documents import ChunkEvidence, DocumentMetadata, FinancialFact
from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[2]


def pdf(*lines):
    with pymupdf.open() as doc:
        page = doc.new_page()
        for i, line in enumerate(lines):
            page.insert_text((72, 72 + 16 * i), line)
        return doc.tobytes()


def upload(client, content, headers=None, company="Acme"):
    return client.post("/api/documents/upload", headers=headers,
                       files={"file": ("a.pdf", content, "application/pdf")},
                       data={"company": company, "fiscal_year": "FY2026"})


@pytest.fixture
def app(tmp_path):
    return create_app(Settings(data_raw_dir=tmp_path / "raw", rate_limit_per_minute=1000),
                      str(tmp_path / "a.db"))


@pytest.fixture
def saas(tmp_path):
    cfg = Settings(saas_mode=True, saas_data_dir=tmp_path / "t", omnifex_admin_key="operator",
                   data_raw_dir=tmp_path / "raw", rate_limit_per_minute=1000)
    client = TestClient(create_app(cfg, str(tmp_path / "root.db")))
    login = {"email": "a@example.com", "workspace": "a", "password": "long-test-password"}
    account = client.post("/api/admin/accounts", headers={"X-Admin-Key": "operator"}, json=login).json()
    token = client.post("/api/auth/login", json=login).json()["token"]
    return client, account["id"], {"Authorization": f"Bearer {token}"}


ROWS = ["Total revenue 255,324", "Operating profit 62,000", "Net profit 48,000", "Total debt 9,000",
        "Total equity 94,000"]


@pytest.mark.parametrize("lines", [ROWS, ["Results for the year, in INR crore.", *ROWS, "Audited figures."]])
def test_financial_rows_are_not_mistaken_for_headings(app, lines):
    assert upload(TestClient(app), pdf(*lines)).status_code == 201
    found = {f.metric: str(f.value) for f in app.state.store.query_facts()}
    assert found == {"revenue": "255324", "operating_profit": "62000", "net_profit": "48000",
                     "debt": "9000", "equity": "94000"}


def test_consecutive_headings_are_kept(app):
    assert upload(TestClient(app), pdf("Annual Report 2026", "Risk Factors", "Demand may fall.")).status_code == 201
    text = "\n".join(c.text for c in app.state.store.list_chunks())
    assert "Annual Report 2026" in text
    assert "[Risk Factors]" in text


def test_failed_sign_ins_are_rate_limited(tmp_path):
    cfg = Settings(omnifex_api_key="right-key", rate_limit_per_minute=5)
    client = TestClient(create_app(cfg, str(tmp_path / "a.db")))
    codes = [client.get("/api/documents", headers={"X-API-Key": str(i)}).status_code for i in range(8)]
    assert codes == [401] * 5 + [429] * 3


def seed_pending(store, text, value, metric="revenue"):
    doc = DocumentMetadata(document_id="d", company="Acme", fiscal_year="FY2026", filename="a.pdf",
                           sha256_checksum="d")
    shared = {"document_id": "d", "company": "Acme", "fiscal_year": "FY2026", "pdf_page_index": 0}
    store.ingest_atomic(
        doc,
        [ChunkEvidence(evidence_id="e", text=text, **shared)],
        [FinancialFact(fact_id="f", evidence_id="e", metric=metric, value=Decimal(value),
                       notes="regex_extracted", **shared)],
    )


@pytest.mark.parametrize(("text", "value"), [
    ("Total revenue was INR 1,234,567.", "1234567"),
    ("Total revenue (1,234 crore) rose.", "1234"),
    ("Total revenue was (1,234).", "-1234"),
])
def test_amounts_match_their_source_text(app, text, value):
    seed_pending(app.state.store, text, value)
    r = TestClient(app).post("/api/admin/facts/f/review", json={"approved": True, "source_checked": True})
    assert r.status_code == 200, r.text


def test_part_of_a_number_does_not_match(app):
    seed_pending(app.state.store, "Total revenue was 1,234.56 crore.", "1234")
    r = TestClient(app).post("/api/admin/facts/f/review", json={"approved": True, "source_checked": True})
    assert r.status_code == 422


def test_a_rejected_fact_cannot_be_approved_by_the_script(app, tmp_path):
    seed_pending(app.state.store, "Total revenue 100 crore", "100")
    assert TestClient(app).post("/api/admin/facts/f/review", json={"approved": False}).status_code == 200
    subprocess.run(
        [sys.executable, ROOT / "scripts/review_fact.py", "--company", "Acme", "--fact-id", "f", "--approve"],
        input="REVIEWED\n", text=True, capture_output=True, timeout=60, cwd=tmp_path, check=False,
        env={**os.environ, "DATABASE_URL": f"sqlite:///{(tmp_path / 'a.db').as_posix()}"},
    )
    assert app.state.store.query_facts()[0].notes == "regex_extracted:rejected"


@pytest.mark.parametrize("text", ["Operating profit margin was 24.6% overall.", "Net profit growth 12 percent",
                                  "Net income per share 3.40"])
def test_percentages_and_per_share_figures_are_not_amounts(text):
    chunk = ChunkEvidence(evidence_id="e", document_id="d", company="A", fiscal_year="FY2026",
                          pdf_page_index=0, text=text)
    assert extract_facts_from_chunks([chunk]) == []


def test_an_amount_after_a_percentage_is_still_found():
    chunk = ChunkEvidence(evidence_id="e", document_id="d", company="A", fiscal_year="FY2026",
                          pdf_page_index=0, text="Operating profit margin 24.6%\nOperating profit 62,000")
    assert [str(f.value) for f in extract_facts_from_chunks([chunk])] == ["62000"]


def test_compare_accepts_tickers_and_short_years(app):
    store = app.state.store
    seed_pending(store, "revenue 100", "100")
    fact = store.query_facts()[0].model_copy(update={"notes": "gold"})
    store.add_facts([fact])
    body = {"companies": ["acme", "Other"], "fiscal_years": ["FY26", "2026"], "metrics": ["revenue"],
            "reporting_basis": "unknown"}
    r = TestClient(app).post("/api/research/compare", json=body).json()
    assert r["fiscal_years"] == ["FY2026"]
    assert r["rows"][0]["company"] == "acme"
    assert r["rows"][0]["revenue"]["value"] == "100"


def test_workspace_reads_do_not_wait_for_a_writer(saas):
    client, account_id, headers = saas
    path = client.app.state.accounts.directory(account_id) / "metadata.db"
    assert client.get("/api/documents", headers=headers).status_code == 200
    writer = sqlite3.connect(path, isolation_level=None)
    try:
        writer.execute("BEGIN IMMEDIATE")
        assert client.get("/api/documents", headers=headers).status_code == 200
    finally:
        writer.close()


def test_a_busy_database_is_reported_as_503(app, monkeypatch):
    def locked():
        raise sqlite3.OperationalError("database is locked")

    monkeypatch.setattr(app.state.store, "list_documents", locked)
    r = TestClient(app).get("/api/documents")
    assert r.status_code == 503
    assert r.headers["Retry-After"]


def test_customer_search_index_follows_uploads_and_deletes(saas):
    client, _, headers = saas

    def ask():
        body = {"question": "Acme risks"}
        return client.post("/api/research/query", headers=headers, json=body).json()["citations"]

    assert ask() == []
    doc_id = upload(client, pdf("Acme faces several risks in its markets this year."), headers).json()["document_id"]
    assert len(ask()) == 1
    client.delete(f"/api/documents/{doc_id}", headers=headers)
    assert ask() == []


def test_table_search_skips_the_layout_model(tmp_path, monkeypatch):
    from app.parsing import pdf_parser

    seen = []

    class Found:
        tables = ()

    monkeypatch.setattr(pymupdf.Page, "find_tables", lambda self, **kw: seen.append(kw) or Found())
    path = tmp_path / "a.pdf"
    path.write_bytes(pdf("Total revenue 100"))
    pdf_parser.parse_pdf_file(path)
    assert seen == [{"use_layout": False}]


def test_ruled_tables_are_still_found(tmp_path):
    from app.parsing.pdf_parser import parse_pdf_file

    with pymupdf.open() as doc:
        page = doc.new_page()
        for r, row in enumerate([("Item", "FY2026"), ("Revenue", "100"), ("Net profit", "10")]):
            for c, cell in enumerate(row):
                page.draw_rect((72 + c * 120, 80 + r * 20, 192 + c * 120, 100 + r * 20))
                page.insert_text((76 + c * 120, 94 + r * 20), cell)
        doc.save(tmp_path / "t.pdf")
    pages, _ = parse_pdf_file(tmp_path / "t.pdf")
    assert pages[0].tables[0][1] == ["Revenue", "100"]


@pytest.mark.parametrize("body", ['{"question":"abc \\ud800 revenue"}', '{"question":"TCS revenue","top_k":NaN}'])
def test_unprintable_input_is_a_422(app, body):
    client = TestClient(app, raise_server_exceptions=False)
    r = client.post("/api/research/query", content=body, headers={"content-type": "application/json"})
    assert r.status_code == 422
    assert r.json()["detail"][0]["msg"]


def test_settings_reject_other_databases_and_ignore_an_empty_seed(monkeypatch):
    with pytest.raises(ValueError, match="sqlite"):
        _ = Settings(database_url="postgresql://user@host/db").sqlite_path
    monkeypatch.setenv("SAAS_SEED_DB", "")
    assert Settings().saas_seed_db is None


@pytest.mark.parametrize("newline", ["\n", "\r\n"])
def test_split_launcher_enables_accounts_with_any_line_ending(newline, tmp_path):
    shell = shutil.which("powershell") or shutil.which("pwsh")
    if not shell:
        pytest.skip("PowerShell is not installed")
    script = (ROOT / "scripts/start_split.ps1").read_text(encoding="utf-8")
    line = re.search(r"^\s*(\$template = \$template -replace .*)$", script, re.MULTILINE).group(1)
    env = tmp_path / "env"
    env.write_bytes(newline.join(["OMNIFEX_ADMIN_KEY=", "SAAS_MODE=false", "X=1", ""]).encode())
    code = (f"$key='secret'; $template = [IO.File]::ReadAllText('{env}'); {line}; "
            f"[IO.File]::WriteAllText('{env}', $template)")
    subprocess.run([shell, "-NoProfile", "-Command", code], check=True, timeout=60)
    assert env.read_bytes().decode() == newline.join(["OMNIFEX_ADMIN_KEY=secret", "SAAS_MODE=true", "X=1", ""])


@pytest.mark.parametrize("approved", [True, False])
def test_a_review_can_be_undone(app, approved):
    seed_pending(app.state.store, "Total revenue 100 crore", "100")
    client = TestClient(app)
    assert client.post("/api/admin/facts/f/restore").status_code == 404
    assert client.post("/api/admin/facts/f/review", json={"approved": approved, "source_checked": True}).status_code == 200
    assert client.get("/api/admin/facts/pending").json() == []
    assert client.post("/api/admin/facts/f/restore").status_code == 200
    assert [p["fact"]["fact_id"] for p in client.get("/api/admin/facts/pending").json()] == ["f"]
    assert not app.state.store.query_facts()[0].reviewed


def test_the_original_file_opens_for_an_operator_only(app):
    seed_pending(app.state.store, "Total revenue 100 crore", "100")
    client = TestClient(app)
    settings = app.state.settings
    assert client.get("/api/admin/documents/d/file").status_code == 404
    settings.data_raw_dir.mkdir(parents=True, exist_ok=True)
    (settings.data_raw_dir / "d.pdf").write_bytes(b"%PDF-1.4 test")
    row = client.get("/api/admin/facts/pending").json()[0]
    assert (row["filename"], row["original_stored"]) == ("a.pdf", True)
    r = client.get("/api/admin/documents/d/file")
    assert r.content == b"%PDF-1.4 test"
    assert r.headers["content-type"] == "application/pdf"
    assert client.get("/api/admin/documents/unknown/file").status_code == 404
    settings.omnifex_admin_key = "key"
    assert client.get("/api/admin/documents/d/file").status_code == 403


def test_a_query_waits_for_a_slot_and_then_says_the_service_is_busy(app, monkeypatch):
    from app.api import routes

    client = TestClient(app)
    slots = app.state.query_slots
    slots.acquire()
    slots.acquire()
    timer = threading.Timer(0.2, slots.release)
    timer.start()
    assert client.post("/api/research/query", json={"question": "Acme revenue FY2026"}).status_code == 200
    slots.acquire()
    monkeypatch.setattr(routes, "QUERY_WAIT_SECONDS", 0.05)
    r = client.post("/api/research/query", json={"question": "Acme revenue FY2026"})
    assert (r.status_code, r.json()["detail"]) == (429, "The service is busy. Try again in a few seconds.")
