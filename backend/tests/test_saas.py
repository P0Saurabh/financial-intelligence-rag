import fitz
from fastapi.testclient import TestClient

from app.core.config import Settings
from app.main import create_app


def test_workspace_isolation_and_revocation(tmp_path):
    cfg = Settings(saas_mode=True, saas_data_dir=tmp_path / "customers",
                   omnifex_admin_key="operator-test", omnifex_api_key="legacy-key",
                   data_raw_dir=tmp_path / "root-raw", rate_limit_per_minute=200)
    client = TestClient(create_app(cfg, str(tmp_path / "root.db")))
    admin = {"X-Admin-Key": "operator-test"}
    assert client.get("/api/health").json()["saas_mode"]
    assert client.get("/api/documents").status_code == 401
    assert client.get("/api/documents", headers={"X-API-Key": "legacy-key"}).status_code == 401
    accounts = []
    headers = []
    for name in ("alpha", "beta"):
        payload = {"email": f"{name}@example.com", "workspace": name, "password": "strong-test-password"}
        r = client.post("/api/admin/accounts", headers=admin, json=payload)
        assert r.status_code == 201, r.text
        accounts.append(r.json())
        assert "password_hash" not in r.json()
        r = client.post("/api/auth/login", json=payload)
        assert r.status_code == 200, r.text
        headers.append({"Authorization": "Bearer " + r.json()["token"]})
    a, b = headers
    assert client.get("/api/admin/accounts", headers=a).status_code == 403
    assert client.get("/api/auth/me", headers=a).json()["workspace"] == "alpha"
    assert client.post("/api/auth/login", json={"email":"alpha@example.com","password":"wrong"}).status_code == 401
    pdf = fitz.open()
    page = pdf.new_page()
    page.insert_text((72, 72), "Alpha private report FY2026. Revenue 1234567 INR crore. Confidential evidence.")
    content = pdf.tobytes()
    pdf.close()
    r = client.post("/api/documents/upload", headers=a,
                    files={"file": ("private.pdf",content,"application/pdf")},
                    data={"company":"Alpha","fiscal_year":"FY2026"})
    assert r.status_code == 201, r.text
    doc_id = r.json()["document_id"]
    assert len(client.get("/api/documents", headers=a).json()) == 1
    assert client.get("/api/documents", headers=b).json() == []
    assert client.get("/api/documents", headers=admin).json() == []
    assert client.get(f"/api/documents/{doc_id}",headers=b).status_code == 404
    assert client.delete(f"/api/documents/{doc_id}",headers=b).status_code == 404
    assert (cfg.saas_data_dir / "workspaces" / accounts[0]["id"] / "raw" / f"{doc_id}.pdf").is_file()
    query = {"question":"What is Alpha revenue FY2026?","version":"V4","use_llm":False}
    r = client.post("/api/research/query",headers=a,json=query)
    assert r.status_code == 200, r.text
    rid = r.json()["research_id"]
    assert client.get("/api/research/runs",headers=a).json()[0]["research_id"] == rid
    assert client.get("/api/research/runs",headers=b).json() == []
    assert client.get(f"/api/research/{rid}",headers=b).status_code == 404
    evidence = client.app.state.accounts.store(accounts[0]["id"]).list_chunks(doc_id)[0].evidence_id
    assert client.get(f"/api/sources/{evidence}",headers=a).status_code == 200
    assert client.get(f"/api/sources/{evidence}",headers=b).status_code == 404
    assert client.get(f"/api/sources/{evidence}",headers=admin).status_code == 404
    assert next(x for x in client.get("/api/admin/accounts", headers=admin).json() if x["id"] == accounts[0]["id"])["queries"] == 1
    assert client.patch("/api/admin/accounts/"+accounts[0]["id"],headers=admin,json={"active":False}).status_code == 200
    assert client.get("/api/documents",headers=a).status_code == 401
    assert client.post("/api/auth/password",headers=b,json={"current_password":"wrong","new_password":"new-strong-password"}).status_code == 400
    assert client.post("/api/auth/password",headers=b,json={"current_password":"strong-test-password","new_password":"new-strong-password"}).status_code == 200
    assert client.get("/api/auth/me",headers=b).status_code == 401
    assert client.post("/api/auth/login",json={"email":"beta@example.com","password":"strong-test-password"}).status_code == 401
    new_login = client.post("/api/auth/login",json={"email":"beta@example.com","password":"new-strong-password"})
    assert new_login.status_code == 200
    b = {"Authorization":"Bearer "+new_login.json()["token"]}
    assert client.post("/api/auth/logout",headers=b).status_code == 200
    assert client.get("/api/documents",headers=b).status_code == 401

def test_public_seed_copies_corpus_not_history(tmp_path):
    from app.ingestion.store import MetadataStore
    from app.schemas.documents import DocumentMetadata

    seed_path = tmp_path / "curated.db"
    seed = MetadataStore(seed_path)
    seed.upsert_document(DocumentMetadata(document_id="public1",company="PublicCo",
        fiscal_year="FY2026",filename="public.pdf",sha256_checksum="public"))
    seed.save_research_run("private_run","V4","Never copy this",{"secret":True})
    cfg = Settings(saas_mode=True, saas_data_dir=tmp_path/"customers",saas_seed_db=seed_path,
                   omnifex_admin_key="operator-test")
    client=TestClient(create_app(cfg,str(tmp_path/"root.db")))
    payload={"email":"client@example.com","workspace":"Customer","password":"long-test-password"}
    assert client.post("/api/admin/accounts",headers={"X-Admin-Key":"operator-test"},json=payload).status_code==201
    token=client.post("/api/auth/login",json=payload).json()["token"]
    headers={"Authorization":"Bearer "+token}
    assert client.get("/api/documents",headers=headers).json()[0]["document_id"]=="public1"
    assert client.get("/api/research/runs",headers=headers).json()==[]
    assert client.get("/api/research/private_run",headers=headers).status_code==404

def test_operator_review_rejects_unconfirmed_and_customer_access(tmp_path):
    from decimal import Decimal

    from app.ingestion.store import MetadataStore
    from app.schemas.documents import ChunkEvidence, DocumentMetadata, FinancialFact

    path = tmp_path / "root.db"
    store = MetadataStore(path)
    doc = DocumentMetadata(document_id="d1",company="Acme",fiscal_year="FY2026",
                           filename="test.pdf",sha256_checksum="test")
    chunk = ChunkEvidence(evidence_id="e1",document_id="d1",company="Acme",fiscal_year="FY2026",
                          pdf_page_index=0,text="Acme FY2026 consolidated revenue 123 INR crore.")
    fact = FinancialFact(fact_id="f1",document_id="d1",company="Acme",fiscal_year="FY2026",
                         metric="revenue",value=Decimal(123),evidence_id="e1",pdf_page_index=0,
                         notes="regex_extracted")
    store.ingest_atomic(doc,[chunk],[fact])
    cfg = Settings(omnifex_admin_key="review-key")
    client = TestClient(create_app(cfg,str(path)))
    admin = {"X-Admin-Key":"review-key"}
    assert client.get("/api/admin/facts/pending").status_code == 403
    assert len(client.get("/api/admin/facts/pending",headers=admin).json()) == 1
    assert client.post("/api/admin/facts/f1/review",headers=admin,json={"approved":True}).status_code == 422
    assert client.post("/api/admin/facts/f1/review",headers=admin,json={"approved":True,"source_checked":True}).status_code == 200
    assert client.get("/api/admin/facts/pending",headers=admin).json() == []
