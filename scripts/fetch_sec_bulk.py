"""Bulk fetcher for 55+ major public companies via the official SEC EDGAR API.

Uses official endpoints only (no HTML scraping):
  - https://www.sec.gov/files/company_tickers.json
  - https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json

Respects SEC fair-access policy:
  - Requires descriptive User-Agent header
  - Rate-limits to <= 5 requests/sec (0.2s delay between calls)
  - Caches raw JSON in `data/raw/sec_edgar/` (gitignored) with SHA-256 manifest

Usage:
  python scripts/fetch_sec_bulk.py --user-agent "OmnifexAI-Portfolio name@example.com" --ingest
  Add --refresh to download files that are already saved.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "backend"))
sys.path.insert(0, str(ROOT / "scripts"))
sys.path.insert(0, str(ROOT))

from app.ingestion.store import MetadataStore
from fetch_sec_edgar_facts import (
    extract_annual_facts,
    fetch_company_facts,
    ingest_into_store,
    write_atomically,
)

# 60 major public companies across IT services, Tech, Semis, Finance, Healthcare, Consumer, Energy, Industrials
DEFAULT_TICKERS: list[tuple[str, str]] = [
    # IT Services & Consulting (includes Indian IT ADRs)
    ("INFY", "Infosys"),
    ("WIT", "Wipro"),
    ("ACN", "Accenture"),
    ("CTSH", "Cognizant"),
    ("IBM", "IBM"),
    ("EPAM", "EPAM Systems"),
    ("GIB", "CGI Inc"),
    # Big Tech & Cloud / Software
    ("AAPL", "Apple"),
    ("MSFT", "Microsoft"),
    ("GOOGL", "Alphabet"),
    ("AMZN", "Amazon"),
    ("META", "Meta Platforms"),
    ("ORCL", "Oracle"),
    ("CRM", "Salesforce"),
    ("ADBE", "Adobe"),
    ("INTU", "Intuit"),
    ("NOW", "ServiceNow"),
    ("CSCO", "Cisco"),
    ("NFLX", "Netflix"),
    ("PLTR", "Palantir"),
    ("UBER", "Uber"),
    ("SHOP", "Shopify"),
    # Semiconductors & Hardware
    ("NVDA", "NVIDIA"),
    ("AMD", "AMD"),
    ("INTC", "Intel"),
    ("AVGO", "Broadcom"),
    ("QCOM", "Qualcomm"),
    ("TXN", "Texas Instruments"),
    ("MU", "Micron Technology"),
    ("TSM", "TSMC"),
    # Banking & Payments
    ("JPM", "JPMorgan Chase"),
    ("BAC", "Bank of America"),
    ("WFC", "Wells Fargo"),
    ("C", "Citigroup"),
    ("GS", "Goldman Sachs"),
    ("MS", "Morgan Stanley"),
    ("V", "Visa"),
    ("MA", "Mastercard"),
    ("PYPL", "PayPal"),
    ("AXP", "American Express"),
    # Healthcare & Pharma
    ("JNJ", "Johnson & Johnson"),
    ("UNH", "UnitedHealth"),
    ("PFE", "Pfizer"),
    ("MRK", "Merck"),
    ("ABBV", "AbbVie"),
    ("LLY", "Eli Lilly"),
    # Consumer & Retail
    ("WMT", "Walmart"),
    ("COST", "Costco"),
    ("HD", "Home Depot"),
    ("PG", "Procter & Gamble"),
    ("KO", "Coca-Cola"),
    ("PEP", "PepsiCo"),
    ("MCD", "McDonald's"),
    ("NKE", "Nike"),
    # Industrials, Auto & Energy
    ("TSLA", "Tesla"),
    ("GE", "GE Aerospace"),
    ("CAT", "Caterpillar"),
    ("MMM", "3M"),
    ("XOM", "ExxonMobil"),
    ("CVX", "Chevron"),
]


def fetch_ticker_cik_map(user_agent: str) -> dict[str, str]:
    url = "https://www.sec.gov/files/company_tickers.json"
    req = urllib.request.Request(url, headers={"User-Agent": user_agent, "Accept": "application/json"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    mapping: dict[str, str] = {}
    for item in data.values():
        ticker = str(item.get("ticker", "")).upper()
        cik = str(item.get("cik_str", "")).zfill(10)
        if ticker and cik:
            mapping[ticker] = cik
    return mapping


def main() -> None:
    parser = argparse.ArgumentParser(description="Bulk-fetch SEC EDGAR XBRL facts for 60 major companies.")
    parser.add_argument("--user-agent", required=True, help="SEC fair-access User-Agent: 'Name email@domain'")
    parser.add_argument("--min-year", type=int, default=2021)
    parser.add_argument("--delay", type=float, default=0.22, help="Seconds between requests (>=0.15s).")
    parser.add_argument("--limit", type=int, default=0, help="Optional cap on number of companies (0 = all).")
    parser.add_argument(
        "--refresh", action="store_true", help="Download again even when a saved file exists."
    )
    parser.add_argument("--ingest", action="store_true", help="Ingest facts and evidence chunks into SQLite.")
    parser.add_argument(
        "--db",
        type=Path,
        default=ROOT / "data" / "processed" / "metadata.db",
        help="SQLite database to ingest into. Use a new path to build a public-only demo.",
    )
    args = parser.parse_args()

    delay = max(0.15, args.delay)
    targets = DEFAULT_TICKERS[: args.limit] if args.limit > 0 else DEFAULT_TICKERS

    out_dir = ROOT / "data" / "raw" / "sec_edgar"
    out_dir.mkdir(parents=True, exist_ok=True)

    print(f"Resolving CIKs from SEC EDGAR for {len(targets)} companies...")
    ticker_map = fetch_ticker_cik_map(args.user_agent)
    time.sleep(delay)

    store = MetadataStore(args.db) if args.ingest else None
    results = []
    ok_count = 0
    total_facts = 0

    for idx, (ticker, company) in enumerate(targets, start=1):
        cik = ticker_map.get(ticker.upper())
        if not cik:
            results.append({"ticker": ticker, "company": company, "status": "cik_not_found"})
            continue

        raw_path = out_dir / f"CIK{cik}.json"
        try:
            if raw_path.exists() and not args.refresh:
                raw = raw_path.read_bytes()
                payload = json.loads(raw.decode("utf-8"))
                cached = True
            else:
                raw, payload = fetch_company_facts(cik, args.user_agent)
                write_atomically(raw_path, raw)
                cached = False
                time.sleep(delay)
        except (urllib.error.HTTPError, urllib.error.URLError, TimeoutError, json.JSONDecodeError) as exc:
            results.append({"ticker": ticker, "company": company, "cik": cik, "status": "error", "error": str(exc)})
            continue

        sha = hashlib.sha256(raw).hexdigest()
        records, unit_used = extract_annual_facts(
            payload, company, ticker, cik, min_year=args.min_year, preferred_unit="USD"
        )
        ingested = 0
        if store is not None and records:
            _, ingested = ingest_into_store(store, company, ticker, cik, sha, records, unit_used)

        if records:
            ok_count += 1
            total_facts += len(records)

        results.append(
            {
                "ticker": ticker,
                "company": company,
                "cik": cik,
                "status": "ok" if records else "no_annual_facts",
                "cached": cached,
                "unit": unit_used,
                "facts": len(records),
                "ingested": ingested,
                "sha256_16": sha[:16],
            }
        )
        if idx % 10 == 0 or idx == len(targets):
            print(f"  Progress: {idx}/{len(targets)} | companies_with_facts={ok_count} | total_facts={total_facts}")

    manifest_path = ROOT / "data" / "processed" / "sec_bulk_manifest.json"
    manifest_path.parent.mkdir(parents=True, exist_ok=True)
    summary = {
        "requested": len(targets),
        "companies_with_facts": ok_count,
        "total_facts": total_facts,
        "results": results,
    }
    manifest_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    print(f"\nDONE! Saved manifest to {manifest_path}")
    print(json.dumps({"requested": len(targets), "companies_with_facts": ok_count, "total_facts": total_facts}, indent=2))


if __name__ == "__main__":
    main()
