# Data Card & Source Verification

> **Rule:** Never fabricate documents, financial figures, or benchmark labels. Never commit copyrighted annual reports or restricted datasets to Git. Keep raw downloads under `data/` (gitignored) and record SHA-256 checksums locally.

---

## 1. Candidate Data Sources

| Source | Type | Role in Project | URL |
|---|---|---|---|
| **TCS Investor Relations** | Official Annual Reports (English PDFs) | Primary MVP corpus (3 completed fiscal years) | https://www.tcs.com/investor-relations/financial-statements |
| **Infosys Investor Relations** | Official Annual Reports (English PDFs) | Primary MVP corpus (3 completed fiscal years) | https://www.infosys.com/investors/reports-filings/quarterly-results-and-annual-reports.html |
| **Wipro Investor Relations** | Official Annual Reports (English PDFs) | Primary MVP corpus (3 completed fiscal years) | https://www.wipro.com/investors/annual-reports/ |
| **FinanceBench** | Public QA benchmark (150-question sample + PDF evidence) | Primary candidate for held-out RAG evaluation | https://github.com/patronus-ai/financebench |
| **T2-RAGBench** | Hybrid text & table QA benchmark | Candidate large-scale hybrid evaluation (verify license/access) | https://huggingface.co/datasets/G4KMU/t2-ragbench |
| **FinQA** | Financial numerical reasoning & programs | Secondary candidate for calculation/program verification | https://github.com/czyssrs/FinQA |
| **TAT-QA** | Hybrid text & table financial QA | Secondary candidate for table + text numerical QA | https://github.com/NExTplusplus/TAT-QA |
| **SEC EDGAR** | Public US filings (10-K / 10-Q) | Optional US reference corpus / expansion | https://www.sec.gov/edgar/search/ |

---

## 2. Corpus Separation Rule

> **Do not conflate extracted-evidence QA with full-corpus retrieval evaluation.**

- **Full-Corpus Retrieval Evaluation:** The system receives only the user question (and optional user-specified filters) and must retrieve the right documents/pages/tables from the entire indexed PDF corpus.
- **Gold-Evidence / Oracle Evaluation:** The system is given the gold passage/table directly to isolate *reasoning + calculation* accuracy from *retrieval* errors.
- Always report both tracks separately so retrieval bottlenecks and reasoning/math bottlenecks are never mixed up.

---

## 3. Document Metadata Schema

Every ingested PDF must store:

| Field | Example / Type | Notes |
|---|---|---|
| `document_id` | UUID or deterministic slug | Unique internal ID |
| `company` | `"Infosys Limited"` | Normalized company name |
| `ticker` | `"INFY"` | Exchange ticker |
| `period_start` | `"2024-04-01"` | ISO date |
| `period_end` | `"2025-03-31"` | ISO date |
| `fiscal_year` | `"FY2025"` | Explicit fiscal year label |
| `reporting_basis` | `"consolidated"` / `"standalone"` | Never mix silently |
| `currency` | `"INR"` / `"USD"` | Never convert silently |
| `scale_unit` | `"crore"` / `"million"` / `"lakh"` | Extracted from table header |
| `publication_date` | ISO date | If stated |
| `source_url` | Official HTTPS URL | Must match allowlist |
| `sha256_checksum` | Hex string | Deduplication & integrity |
| `parser_version` | `"pymupdf-x.y+docling-z.w"` | Reproducibility |

---

## 4. Phase 0 Verification Table (To Be Completed Before Coding)

| Source | Link Verified? | License Checked? | Sample Downloaded? | Notes / Blockers |
|---|---|---|---|---|
| TCS Annual Reports (3 FYs) | Yes | Yes (no git redistribution) | **FY2026 ingested** (`360` pp, `5,889` chunks, `36` regex candidates) + **`Q2FY27` Excel datasheet (`64` gold IFRS facts, `FY2011–FY2026`)** | `INR crore` (PDF) / `INR million` (datasheet); add FY24/FY25 PDFs |
| Infosys Annual Reports (3 FYs) | Yes | Yes (no git redistribution) | Pending | Official annual reports page verified |
| Wipro Annual Reports (3 FYs) | Yes | Yes (no git redistribution) | **FY2026 ingested** (`548` pp, `8,415` chunks, `47` regex candidates + **`6` reviewed IFRS facts** from p.422 / PDF idx `395`) | `INR million` (normalized vs TCS `crore`); add FY24/FY25 PDFs |
| FinanceBench | Yes | Yes (150-Q sample non-commercial) | **Yes (`150` Qs / `84` docs / `189` pp ingested)** | **Primary benchmark**; full 10k+ is commercial |
| T2-RAGBench | Yes | Yes (`CC-BY-4.0`) | Pending | Optional larger hybrid QA expansion |
| FinQA | Yes | Yes (`MIT` code) | Pending | **Secondary numerical dataset** |
| TAT-QA | Yes | Yes (`MIT` code, `CC-BY-4.0` data) | Pending | Alternative hybrid text+table QA |
| SEC EDGAR | Yes | Public US filings | Optional | US reference corpus / stretch |

> **Current local database total (18 Dec 2026):** `87` document records, `14,567` indexed chunks, `153` structured facts (`64` TCS official-datasheet facts, `6` reviewed Wipro IFRS facts, `83` regex-extracted candidates requiring source review via `scripts/review_fact.py` or `/admin`). Not committed to Git.

---

## 5. Split & Leakage Policy

- Preserve official `train` / `dev` / `test` splits wherever datasets define them.
- Reserve the final held-out test subset strictly for final reporting — **never tune prompts, chunk sizes, or thresholds on test examples**.
- When creating custom evaluation questions over TCS/Infosys/Wipro reports, keep a separate dev set and locked test set; document who wrote them and how gold answers were verified from the PDF.
- Never use expected answer text or gold page labels as retrieval inputs.

---

## 6. Licensing & Redistribution

- Do **not** commit official corporate annual report PDFs to this public repository unless their license explicitly permits redistribution.
- Provide reproducible download instructions/scripts instead of bundling raw third-party PDFs.
- Keep `data/raw/`, `data/processed/`, and `data/indexes/` in `.gitignore`.
