import sys
import urllib.error
from pathlib import Path

import pytest
from app.ingestion.store import MetadataStore

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
import fetch_sec_bulk
from fetch_sec_edgar_facts import extract_annual_facts, ingest_into_store, write_atomically


def _entry(year: int, value: int) -> dict:
    return {
        "form": "10-K",
        "fy": year,
        "start": f"{year}-01-01",
        "end": f"{year}-12-31",
        "val": value,
        "filed": f"{year + 1}-02-01",
        "accn": f"a{year}",
    }


def test_revenue_years_survive_a_change_of_xbrl_tag():
    newer = "RevenueFromContractWithCustomerExcludingAssessedTax"
    payload = {
        "facts": {
            "us-gaap": {
                "Revenues": {"units": {"USD": [_entry(2022, 100), _entry(2023, 110)]}},
                newer: {"units": {"USD": [_entry(2023, 999), _entry(2024, 120)]}},
            }
        }
    }
    records, _ = extract_annual_facts(payload, "Example", "EX", "1", min_year=2022)
    assert {r["fiscal_year"]: r["value"] for r in records} == {
        "FY2022": "100",
        "FY2023": "110",  # the preferred tag wins where both report a year
        "FY2024": "120",
    }


def test_53_week_year_ending_in_early_january_keeps_its_own_label():
    # Johnson & Johnson: FY2022 ended 2023-01-01 and FY2023 ended 2023-12-31.
    def entry(start, end, val):
        return {"start": start, "end": end, "val": val, "form": "10-K", "fy": 2023,
                "filed": "2024-02-16", "accn": "x"}

    payload = {"facts": {"us-gaap": {"Revenues": {"units": {"USD": [
        entry("2022-01-03", "2023-01-01", 79990),
        entry("2023-01-02", "2023-12-31", 85159),
    ]}}}}}
    records, _ = extract_annual_facts(payload, "J&J", "JNJ", "200406", min_year=2021)
    assert {r["fiscal_year"]: r["value"] for r in records} == {"FY2022": "79990", "FY2023": "85159"}


def _balance(end, value, filed="2025-02-01"):
    return {"form": "10-K", "fy": 2024, "end": end, "val": value, "filed": filed, "accn": "b"}


def _payload(revenue, balances):
    return {"facts": {"us-gaap": {
        "Revenues": {"units": {"USD": [_entry(2024, revenue)]}},
        "StockholdersEquity": {"units": {"USD": balances}},
    }}}


def test_balances_come_from_the_year_end_only():
    balances = [_balance("2024-03-31", 11), _balance("2024-12-31", 99),
                _balance("2024-06-30", 12, filed="2026-02-01")]
    records, _ = extract_annual_facts(_payload(500, balances), "Example", "EX", "1")
    assert [r["value"] for r in records if r["metric"] == "equity"] == ["99"]


def test_reingesting_replaces_old_facts_and_checksum(tmp_path):
    store = MetadataStore(tmp_path / "sec.db")
    for sha, payload in (("old", _payload(500, [_balance("2024-12-31", 99)])), ("new", _payload(600, []))):
        records, unit = extract_annual_facts(payload, "Example", "EX", "1")
        ingest_into_store(store, "Example", "EX", "1", sha, records, unit)
    assert store.list_documents()[0].sha256_checksum == "new"
    assert [(f.metric, str(f.value)) for f in store.query_facts()] == [("revenue", "600")]


def _run_bulk(monkeypatch, tmp_path, fetch, *flags):
    monkeypatch.setattr(fetch_sec_bulk, "ROOT", tmp_path)
    monkeypatch.setattr(fetch_sec_bulk, "DEFAULT_TICKERS", [("EX", "Example")])
    monkeypatch.setattr(fetch_sec_bulk, "fetch_ticker_cik_map", lambda agent: {"EX": "0000000001"})
    monkeypatch.setattr(fetch_sec_bulk, "fetch_company_facts", fetch)
    monkeypatch.setattr(fetch_sec_bulk.time, "sleep", lambda seconds: None)
    monkeypatch.setattr(sys, "argv", ["fetch_sec_bulk.py", "--user-agent", "test", *flags])
    fetch_sec_bulk.main()


def test_refresh_downloads_again_and_keeps_the_old_file_on_failure(monkeypatch, tmp_path):
    saved = tmp_path / "data/raw/sec_edgar/CIK0000000001.json"

    def fetch(cik, agent):
        return b'{"facts": {}, "n": 2}', {"facts": {}}

    def offline(cik, agent):
        raise urllib.error.URLError("offline")

    saved.parent.mkdir(parents=True)
    saved.write_bytes(b'{"facts": {}, "n": 1}')
    _run_bulk(monkeypatch, tmp_path, fetch)
    assert b'"n": 1' in saved.read_bytes()
    _run_bulk(monkeypatch, tmp_path, fetch, "--refresh")
    assert b'"n": 2' in saved.read_bytes()
    _run_bulk(monkeypatch, tmp_path, offline, "--refresh")
    assert b'"n": 2' in saved.read_bytes()


def test_a_failed_write_keeps_the_old_file(monkeypatch, tmp_path):
    target = tmp_path / "facts.json"
    target.write_bytes(b"old")

    def broken(self, raw):
        with self.open("wb") as handle:
            handle.write(raw[:1])
        raise OSError("disk full")

    monkeypatch.setattr(Path, "write_bytes", broken)
    with pytest.raises(OSError, match="disk full"):
        write_atomically(target, b"new")
    assert target.read_bytes() == b"old"
    assert [p.name for p in tmp_path.iterdir()] == ["facts.json"]
