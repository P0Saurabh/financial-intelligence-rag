"""Zero-dependency importer for TCS official IFRS Excel Data Sheet (`*.xlsx`).

Reads `IFRS-PnL,BS-INR` (and historical `FY*` columns from
`IFRS-PnL,BS-INR Historical`) using Python stdlib `zipfile` + `xml.etree`
and stores exact `Decimal` gold `FinancialFact` records in SQLite with full
provenance (currency = INR, scale_unit = million, basis = consolidated).
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
import xml.etree.ElementTree as ET
import zipfile
from decimal import Decimal, InvalidOperation
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT))

from app.ingestion.store import MetadataStore
from app.schemas.documents import (
    ChunkEvidence,
    DocumentMetadata,
    FinancialFact,
    ReportingBasis,
)

NS = {"s": "http://schemas.openxmlformats.org/spreadsheetml/2006/main"}
_FY_COL_RE = re.compile(r"^FY(\d{2})$", re.IGNORECASE)

_ROW_METRIC_MAP = {
    "revenue": "revenue",
    "total revenue": "revenue",
    "operating income": "operating_profit",
    "net profit after taxes": "net_profit",
    "total debt": "debt",
    "total equity": "equity",
    "total shareholders' equity": "equity",
}


def _col_letters(cell_ref: str) -> str:
    return "".join(ch for ch in cell_ref if ch.isalpha())


def _read_sheet_rows(xlsx_path: Path, sheet_name: str) -> list[dict[str, str]]:
    with zipfile.ZipFile(xlsx_path) as z:
        shared: list[str] = []
        if "xl/sharedStrings.xml" in z.namelist():
            sst = ET.fromstring(z.read("xl/sharedStrings.xml"))
            for si in sst.findall("s:si", NS):
                shared.append("".join(t.text or "" for t in si.findall(".//s:t", NS)))

        wb = ET.fromstring(z.read("xl/workbook.xml"))
        rels = ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))
        rel_map = {r.attrib["Id"]: r.attrib["Target"] for r in rels}

        target: str | None = None
        for sh in wb.findall(".//s:sheet", NS):
            if sh.attrib.get("name") == sheet_name:
                rid = sh.attrib.get(
                    "{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id"
                )
                if rid and rid in rel_map:
                    target = rel_map[rid].lstrip("/")
                    if not target.startswith("xl/"):
                        target = "xl/" + target
                break

        if not target or target not in z.namelist():
            return []

        root = ET.fromstring(z.read(target))
        rows: list[dict[str, str]] = []
        for row in root.findall(".//s:sheetData/s:row", NS):
            row_map: dict[str, str] = {}
            for c in row.findall("s:c", NS):
                ref = c.attrib.get("r", "")
                col = _col_letters(ref)
                t = c.attrib.get("t")
                v_el = c.find("s:v", NS)
                val = v_el.text if v_el is not None else ""
                if t == "s" and val.isdigit():
                    val = shared[int(val)]
                if val.strip():
                    row_map[col] = val.strip()
            if row_map:
                rows.append(row_map)
        return rows


def _extract_fy_facts(
    rows: list[dict[str, str]],
    doc_id: str,
    sheet_name: str,
) -> tuple[list[FinancialFact], list[ChunkEvidence]]:
    if not rows:
        return [], []

    header = rows[0]
    fy_cols: dict[str, str] = {}
    for col, label in header.items():
        m = _FY_COL_RE.match(label.strip())
        if m:
            fy_cols[col] = f"FY20{m.group(1)}"

    facts: list[FinancialFact] = []
    chunks: list[ChunkEvidence] = []
    for row in rows[1:]:
        label = row.get("A", "").strip().lower()
        metric = _ROW_METRIC_MAP.get(label)
        if not metric:
            continue
        for col, fy in fy_cols.items():
            raw_val = row.get(col)
            if not raw_val:
                continue
            try:
                dec_val = Decimal(raw_val.replace(",", "").strip())
            except InvalidOperation:
                continue
            eid = f"{doc_id}:{sheet_name}:{metric}:{fy}"
            fact_id = f"{eid}:fact"
            chunks.append(
                ChunkEvidence(
                    evidence_id=eid,
                    document_id=doc_id,
                    company="TCS",
                    fiscal_year=fy,
                    reporting_basis=ReportingBasis.CONSOLIDATED,
                    currency="INR",
                    scale_unit="million",
                    pdf_page_index=0,
                    printed_page=None,
                    section=sheet_name,
                    chunk_type="table",
                    text=(
                        f"TCS Consolidated IFRS ({sheet_name}) {fy} — "
                        f"{metric.replace('_', ' ')}: {dec_val} INR million."
                    ),
                    metadata={"source": "tcs_official_datasheet", "sheet": sheet_name},
                )
            )
            facts.append(
                FinancialFact(
                    fact_id=fact_id,
                    document_id=doc_id,
                    company="TCS",
                    fiscal_year=fy,
                    metric=metric,
                    value=dec_val,
                    currency="INR",
                    scale_unit="million",
                    reporting_basis=ReportingBasis.CONSOLIDATED,
                    evidence_id=eid,
                    pdf_page_index=0,
                    printed_page=None,
                    notes=f"gold_official_datasheet:{sheet_name}",
                )
            )
    return facts, chunks


def main() -> None:
    xlsx_path = ROOT / "data" / "raw" / "indian_filings" / "TCS_Data_Sheet_Q2FY27.xlsx"
    if not xlsx_path.exists():
        raise FileNotFoundError(f"Missing {xlsx_path}")

    raw_bytes = xlsx_path.read_bytes()
    checksum = hashlib.sha256(raw_bytes).hexdigest()
    doc_id = "tcs_datasheet_q2fy27_ifrs_inr"

    store = MetadataStore(ROOT / "data" / "processed" / "metadata.db")
    store.upsert_document(
        DocumentMetadata(
            document_id=doc_id,
            company="TCS",
            ticker="TCS",
            fiscal_year="FY2026",
            reporting_basis=ReportingBasis.CONSOLIDATED,
            currency="INR",
            scale_unit="million",
            filename=xlsx_path.name,
            sha256_checksum=checksum,
            parser_version="xlsx-xml-stdlib-v1",
            page_count=1,
        )
    )

    all_facts: dict[tuple[str, str], FinancialFact] = {}
    all_chunks: dict[str, ChunkEvidence] = {}
    for sheet in ("IFRS-PnL,BS-INR Historical", "IFRS-PnL,BS-INR"):
        rows = _read_sheet_rows(xlsx_path, sheet)
        facts, chunks = _extract_fy_facts(rows, doc_id, sheet)
        for f in facts:
            all_facts[(f.metric, f.fiscal_year)] = f
        for c in chunks:
            all_chunks[c.evidence_id] = c

    store.add_chunks(list(all_chunks.values()))
    store.add_facts(list(all_facts.values()))

    summary = [
        {
            "metric": f.metric,
            "fiscal_year": f.fiscal_year,
            "value": str(f.value),
            "unit": f"{f.currency} {f.scale_unit}",
        }
        for f in sorted(all_facts.values(), key=lambda x: (x.fiscal_year, x.metric))
    ]
    print(json.dumps({"document_id": doc_id, "facts_loaded": len(summary), "sample": summary}, indent=2))


if __name__ == "__main__":
    main()
