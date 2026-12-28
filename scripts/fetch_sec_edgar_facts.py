"""Fetch official structured annual facts from the SEC EDGAR XBRL API.

Uses `https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json` — no HTML
scraping, zero third-party dependencies, full SHA-256 provenance.

Default targets (foreign private issuers filing Form 20-F):
  - Infosys Limited (INFY): CIK 0001067491
  - Wipro Limited   (WIT):  CIK 0001123799

Usage:
  python scripts/fetch_sec_edgar_facts.py --user-agent "Name email@example.com"
  python scripts/fetch_sec_edgar_facts.py --cik 0001067491 --company Infosys --ticker INFY --ingest
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import urllib.error
import urllib.request
from datetime import date
from decimal import Decimal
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

DEFAULT_TARGETS = [
    {"company": "Infosys", "ticker": "INFY", "cik": "0001067491"},
    {"company": "Wipro", "ticker": "WIT", "cik": "0001123799"},
]

# Ordered candidate XBRL tags (ifrs-full for Form 20-F, us-gaap for Form 10-K)
METRIC_CONCEPTS: dict[str, list[tuple[str, str]]] = {
    "revenue": [
        ("ifrs-full", "Revenue"),
        ("us-gaap", "Revenues"),
        ("us-gaap", "RevenueFromContractWithCustomerExcludingAssessedTax"),
    ],
    "operating_profit": [
        ("ifrs-full", "ProfitLossFromOperatingActivities"),
        ("us-gaap", "OperatingIncomeLoss"),
    ],
    "net_profit": [
        ("ifrs-full", "ProfitLoss"),
        ("us-gaap", "NetIncomeLoss"),
    ],
    "equity": [
        ("ifrs-full", "Equity"),
        ("us-gaap", "StockholdersEquity"),
    ],
}

ANNUAL_FORMS = {"10-K", "20-F", "10-K/A", "20-F/A"}


def fetch_company_facts(cik: str, user_agent: str) -> tuple[bytes, dict]:
    padded = cik.zfill(10)
    url = f"https://data.sec.gov/api/xbrl/companyfacts/CIK{padded}.json"
    req = urllib.request.Request(url, headers={"User-Agent": user_agent, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    return raw, json.loads(raw.decode("utf-8"))


def write_atomically(path: Path, raw: bytes) -> None:
    """Replace a file only once the new content is fully written."""
    partial = path.with_name(path.name + ".partial")
    try:
        partial.write_bytes(raw)
        partial.replace(path)
    finally:
        partial.unlink(missing_ok=True)


def _span_days(entry: dict) -> int | None:
    """Days a figure covers, or None for a balance at one date."""
    try:
        start = date.fromisoformat(str(entry.get("start", "")))
        return (date.fromisoformat(str(entry.get("end", ""))) - start).days
    except ValueError:
        return None


def _is_full_year(entry: dict) -> bool:
    return 300 <= (_span_days(entry) or 0) <= 400


def _year_end_dates(facts_root: dict) -> set[str]:
    """Dates on which a full reported year ended."""
    return {
        str(entry.get("end"))
        for candidates in METRIC_CONCEPTS.values()
        for taxonomy, tag in candidates
        for entries in facts_root.get(taxonomy, {}).get(tag, {}).get("units", {}).values()
        for entry in entries
        if entry.get("form") in ANNUAL_FORMS and _is_full_year(entry)
    }


def extract_annual_facts(
    payload: dict,
    company: str,
    ticker: str,
    cik: str,
    min_year: int = 2022,
    preferred_unit: str = "USD",
) -> tuple[list[dict], str]:
    """Extract latest filed annual (10-K / 20-F) value per (metric, FY)."""
    facts_root = payload.get("facts", {})
    chosen: dict[tuple[str, str], dict] = {}
    unit_used = preferred_unit
    year_ends = _year_end_dates(facts_root)

    for metric, candidates in METRIC_CONCEPTS.items():
        # Companies switch tags over time (for example Revenues to
        # RevenueFromContractWithCustomer...). Earlier candidates win for each year;
        # later ones only fill years that are still missing.
        covered: set[str] = set()
        for taxonomy, tag in candidates:
            concept = facts_root.get(taxonomy, {}).get(tag)
            if not concept:
                continue
            units_map = concept.get("units", {})
            unit_key = preferred_unit if preferred_unit in units_map else next(iter(units_map.keys()), None)
            if not unit_key:
                continue
            # Prefer exact currency keys (USD / INR) rather than per-share units
            if unit_key not in ("USD", "INR"):
                continue

            for entry in units_map[unit_key]:
                form = str(entry.get("form", ""))
                if form not in ANNUAL_FORMS:
                    continue
                fy = entry.get("fy")
                end = str(entry.get("end", ""))
                val = entry.get("val")
                filed = str(entry.get("filed", ""))
                accn = str(entry.get("accn", ""))
                if fy is None or val is None or not end:
                    continue
                end_year = int(end[:4]) if end[:4].isdigit() else int(fy)
                # A 52/53-week year can end in the first days of January; it belongs to
                # the previous year (J&J FY2022 ended 2023-01-01).
                if end[5:7] == "01" and end[8:10].isdigit() and int(end[8:10]) <= 10:
                    end_year -= 1
                if end_year < min_year:
                    continue
                # Filter out quarterly/comparative fragments if frame/start spans < 300 days
                if _span_days(entry) is not None and not _is_full_year(entry):
                    continue
                # A filing also reports balances at other dates; keep only the year-end one.
                if _span_days(entry) is None and year_ends and end not in year_ends:
                    continue

                fy_label = f"FY{end_year}"
                if fy_label in covered:
                    continue
                key = (metric, fy_label)
                prev = chosen.get(key)
                # Keep most recently filed value for a given (metric, FY)
                if prev is None or (filed, end) > (prev["filed"], prev["end_date"]):
                    unit_used = unit_key
                    chosen[key] = {
                        "company": company,
                        "ticker": ticker,
                        "cik": cik.zfill(10),
                        "metric": metric,
                        "fiscal_year": fy_label,
                        "end_date": end,
                        "value": str(val),
                        "currency": unit_key,
                        "scale_unit": "unit",
                        "form": form,
                        "filed": filed,
                        "accn": accn,
                        "taxonomy": taxonomy,
                        "tag": tag,
                    }
            covered = {year for name, year in chosen if name == metric}

    ordered = sorted(chosen.values(), key=lambda r: (r["fiscal_year"], r["metric"]))
    return ordered, unit_used


def ingest_into_store(
    store: MetadataStore,
    company: str,
    ticker: str,
    cik: str,
    sha256: str,
    records: list[dict],
    unit_used: str,
) -> tuple[int, int]:
    if not records:
        return 0, 0
    doc_id = f"sec_{ticker.lower()}_{cik.zfill(10)}"
    latest_fy = max(r["fiscal_year"] for r in records)
    doc = DocumentMetadata(
        document_id=doc_id,
        company=company,
        ticker=ticker,
        fiscal_year=latest_fy,
        reporting_basis=ReportingBasis.CONSOLIDATED,
        currency=unit_used,
        scale_unit="unit",
        source_url=f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik.zfill(10)}.json",
        filename=f"CIK{cik.zfill(10)}.json",
        sha256_checksum=sha256,
        parser_version="sec-edgar-xbrl-v1",
        page_count=1,
    )
    chunks: list[ChunkEvidence] = []
    facts: list[FinancialFact] = []
    for r in records:
        eid = f"{doc_id}:{r['metric']}:{r['fiscal_year']}"
        chunks.append(
            ChunkEvidence(
                evidence_id=eid,
                document_id=doc_id,
                company=company,
                fiscal_year=r["fiscal_year"],
                reporting_basis=ReportingBasis.CONSOLIDATED,
                currency=r["currency"],
                scale_unit="unit",
                pdf_page_index=0,
                printed_page=None,
                section="sec_edgar_xbrl",
                chunk_type="table",
                text=(
                    f"{company} ({ticker}) SEC {r['form']} filed {r['filed']} "
                    f"(period end {r['end_date']}, accn {r['accn']}): "
                    f"{r['metric'].replace('_', ' ')} = {r['value']} {r['currency']} "
                    f"[{r['taxonomy']}:{r['tag']}]."
                ),
                metadata={"source": "sec_edgar_xbrl", "accn": r["accn"], "form": r["form"]},
            )
        )
        facts.append(
            FinancialFact(
                fact_id=f"{eid}:fact",
                document_id=doc_id,
                company=company,
                fiscal_year=r["fiscal_year"],
                metric=r["metric"],
                value=Decimal(r["value"]),
                currency=r["currency"],
                scale_unit="unit",
                reporting_basis=ReportingBasis.CONSOLIDATED,
                evidence_id=eid,
                pdf_page_index=0,
                printed_page=None,
                notes=f"sec_edgar_xbrl:{r['form']}:{r['accn']}",
            )
        )
    store.ingest_atomic(doc, chunks, facts, replace=True)
    return len(chunks), len(facts)


def main() -> None:
    parser = argparse.ArgumentParser(description="Fetch official SEC EDGAR XBRL company facts.")
    parser.add_argument("--user-agent", required=True, help="SEC fair-access User-Agent: 'Name email@domain'")
    parser.add_argument("--cik", help="Optional single CIK to fetch.")
    parser.add_argument("--company", help="Company name when using --cik.")
    parser.add_argument("--ticker", default="", help="Ticker when using --cik.")
    parser.add_argument("--min-year", type=int, default=2022)
    parser.add_argument("--unit", default="USD", choices=["USD", "INR"])
    parser.add_argument("--ingest", action="store_true", help="Ingest extracted facts into SQLite metadata.db.")
    args = parser.parse_args()

    targets = (
        [{"company": args.company or args.cik, "ticker": args.ticker or args.cik, "cik": args.cik}]
        if args.cik
        else DEFAULT_TARGETS
    )

    out_dir = ROOT / "data" / "raw" / "sec_edgar"
    out_dir.mkdir(parents=True, exist_ok=True)
    store = MetadataStore(ROOT / "data" / "processed" / "metadata.db") if args.ingest else None

    summary = []
    for t in targets:
        try:
            raw, payload = fetch_company_facts(t["cik"], args.user_agent)
        except urllib.error.HTTPError as exc:
            summary.append({"company": t["company"], "cik": t["cik"], "error": f"HTTP {exc.code}: {exc.reason}"})
            continue
        sha = hashlib.sha256(raw).hexdigest()
        raw_path = out_dir / f"CIK{t['cik'].zfill(10)}.json"
        write_atomically(raw_path, raw)
        records, unit_used = extract_annual_facts(
            payload, t["company"], t["ticker"], t["cik"], min_year=args.min_year, preferred_unit=args.unit
        )
        entry = {
            "company": t["company"],
            "ticker": t["ticker"],
            "cik": t["cik"].zfill(10),
            "bytes": len(raw),
            "sha256_16": sha[:16],
            "unit": unit_used,
            "facts_extracted": len(records),
            "sample": records[-4:],
        }
        if store is not None:
            chunks_n, facts_n = ingest_into_store(store, t["company"], t["ticker"], t["cik"], sha, records, unit_used)
            entry["ingested_chunks"] = chunks_n
            entry["ingested_facts"] = facts_n
        summary.append(entry)

    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
