"""Build demo/metadata.db, the database of the public read-only demo.

Reads the PDFs named in demo/filings.json. A figure is stored only when the value the company filed
with the SEC for that same report (web/public/data) also stands beside its label on a page of the
PDF. Nothing read by pattern alone is stored. The build fails if a main figure is not found.

Usage: python scripts/build_demo.py --pdf-dir <folder with the PDFs>
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sqlite3
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import replace
from decimal import Decimal
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))

from app.agents.workflow import ResearchWorkflow
from app.chunking.chunker import chunk_section_and_table_aware
from app.ingestion.store import MetadataStore
from app.parsing.pdf_parser import parse_pdf_file
from app.schemas.documents import DocumentMetadata, FinancialFact, ReportingBasis

INCOME = r"consolidated\s+statements\s+of\s+(?:income|operations)"
BALANCE = r"consolidated\s+balance\s+sheets"
# The label a figure must stand beside, and the statement it is best cited from. Debt is left out:
# the SEC data holds long-term debt only, which is not total debt.
LABELS = {
    "revenue": (r"(?:total\s+)?(?:net\s+sales|revenues?)", INCOME),
    "operating_profit": (r"(?:operating\s+income|income\s+from\s+operations)", INCOME),
    "net_profit": (r"net\s+income(?:\s+attributable\s+to\s+common\s+stockholders)?", INCOME),
    "equity": (r"total\s+(?:share|stock)holders.?\s+equity", BALANCE),
}
# Between a label and its amounts: "(loss)", the bracket that closes a row title, a row of dates.
BETWEEN = r"(?:\s*\(loss\))?\]?\s*(?:years?\s+ended\s+(?:[a-z]{3,9}\.?\s+\d{1,2},\s+\d{4}\s+)+)?"
NUMBER = r"\(?\d[\d,]*(?:\.\d+)?\)?"


def beside_label(text: str, label: str, value: Decimal) -> bool:
    """True when the value is one of the first three amounts after the label, as in a row of years."""
    shown = f"{abs(value):,}"
    shown = f"({shown})" if value < 0 else shown
    for m in re.finditer(rf"(?<![\w]){label}{BETWEEN}[$\s]*((?:{NUMBER}[$\s]*){{1,3}})", text, re.IGNORECASE):
        if shown in re.findall(NUMBER, m.group(1)):
            return True
    return False


def filed_values(entry: dict) -> tuple[str, dict[str, Decimal]]:
    """The accession number of this report and its own figures, in millions."""
    data = json.loads((ROOT / f"web/public/data/companies/{entry['ticker']}.json").read_text(encoding="utf-8"))
    year = entry["fiscal_year"]
    first = min(row[0] for row in data["facts"]["revenue"][year])
    values = {}
    for metric in LABELS:
        found = [row[1] for row in data["facts"][metric][year] if row[0] == first]
        if found:
            values[metric] = (Decimal(found[0]) / 1_000_000).normalize().quantize(Decimal(1))
    return data["filings"][first]["accn"], values


def read(job: tuple[dict, str]):
    entry, folder = job
    path = Path(folder) / entry["file"]
    pages, version = parse_pdf_file(path)
    doc = DocumentMetadata(
        document_id=f"{entry['ticker']}_{entry['fiscal_year']}".lower(),
        company=entry["company"], ticker=entry["ticker"], fiscal_year=entry["fiscal_year"],
        reporting_basis=ReportingBasis.CONSOLIDATED, currency="USD", scale_unit="million",
        source_url=entry["url"], filename=entry["file"],
        sha256_checksum=hashlib.sha256(path.read_bytes()).hexdigest(),
        parser_version=version, page_count=len(pages),
        low_quality_pages=[p.pdf_page_index for p in pages if p.low_quality],
    )
    # Only the 10-K itself, from its cover to its signatures: not a shareholder letter before it, nor
    # exhibits such as a trading policy after it. Page numbers still match the original PDF.
    report = [
        replace(p, text=re.sub(r"(?im)^\s*table of contents\s*$", "", p.text))  # a link on every page
        for p in pages if entry["first_page"] <= p.pdf_page_index + 1 <= entry["last_page"]
    ]
    chunks = chunk_section_and_table_aware(doc, report)
    page_text = {p.pdf_page_index: p.text for p in pages}
    accession, values = filed_values(entry)
    facts, missing = [], [m for m in LABELS if m not in values]
    for metric, value in values.items():
        label, statement = LABELS[metric]
        found = [c for c in chunks if beside_label(c.text, label, value)]
        found.sort(key=lambda c: (not re.search(statement, page_text[c.pdf_page_index][:600], re.IGNORECASE), c.chunk_type == "table", c.pdf_page_index))
        if not found:
            missing.append(metric)
            continue
        c = found[0]
        facts.append(FinancialFact(
            fact_id=f"{c.evidence_id}:{metric}", document_id=doc.document_id, company=doc.company,
            fiscal_year=doc.fiscal_year, metric=metric, value=value, currency="USD", scale_unit="million",
            reporting_basis=doc.reporting_basis, evidence_id=c.evidence_id, pdf_page_index=c.pdf_page_index,
            printed_page=c.printed_page, notes=f"sec_edgar_xbrl_matched_on_page:10-K:{accession}",
        ))
        if not ResearchWorkflow.fact_matches_source(facts[-1], c):
            missing.append(f"{metric} (source check)")
    return doc, chunks, facts, missing


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--pdf-dir", required=True)
    parser.add_argument("--output", default=str(ROOT / "demo/metadata.db"))
    args = parser.parse_args()
    entries = json.loads((ROOT / "demo/filings.json").read_text(encoding="utf-8"))
    with ProcessPoolExecutor(4) as pool:
        results = list(pool.map(read, [(e, args.pdf_dir) for e in entries]))
    for doc, chunks, facts, missing in results:
        where = ", ".join(f"{f.metric} {f.value:,} p{f.pdf_page_index + 1}" for f in facts)
        print(f"{doc.company} {doc.fiscal_year}: {len(chunks)} passages; {where}{'; MISSING ' + ', '.join(missing) if missing else ''}")
    if any(r[3] for r in results):
        sys.exit("Not written: a figure was not confirmed on a page.")
    output = Path(args.output)
    output.unlink(missing_ok=True)
    store = MetadataStore(output)
    for doc, chunks, facts, _ in results:
        store.ingest_atomic(doc, chunks, facts)
    del store
    conn = sqlite3.connect(output)
    conn.execute("PRAGMA journal_mode=DELETE")
    conn.execute("VACUUM")
    conn.close()
    print(f"Wrote {output} ({output.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()
