"""Tests for scripts/build_public_data.py: synthetic payloads and the generated files."""

from __future__ import annotations

import json
import sys
from decimal import Decimal
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts"))

import build_public_data as build

DATA = ROOT / "web" / "public" / "data"


def entry(end, val, accn, filed, fy, start=None, form="10-K"):
    row = {"end": end, "val": val, "accn": accn, "filed": filed, "fy": fy, "form": form}
    if start:
        row["start"] = start
    return row


def payload(concepts: dict) -> dict:
    """{"us-gaap:Tag" or "us-gaap:Tag|unit": [entries]} -> companyfacts shape."""
    facts: dict = {}
    for key, entries in concepts.items():
        name, _, unit = key.partition("|")
        taxonomy, tag = name.split(":")
        units = facts.setdefault(taxonomy, {}).setdefault(tag, {}).setdefault("units", {})
        units[unit or "USD"] = entries
    return {"facts": facts}


def run(concepts: dict, ticker: str = "TEST"):
    return build.extract(payload(concepts), ticker, "0000000001", "Test Co", "Consumer")


def values(result, measure, year):
    company = result["company"]
    return [
        (value, company["filings"][f]["filed"], company["tags"][t].split(":")[1])
        for f, value, t in company["facts"][measure][year]
    ]


def test_year_ending_early_february_uses_company_convention():
    # Home Depot style: the year ended 1 February 2026 is "fiscal 2025".
    result = run({"us-gaap:Revenues": [
        entry("2025-02-02", 100, "a", "2025-03-01", 2024, "2024-01-29"),
        entry("2025-02-02", 100, "b", "2026-03-01", 2025, "2024-01-29"),
        entry("2026-02-01", 110, "b", "2026-03-01", 2025, "2025-02-03"),
    ]})
    assert list(result["company"]["years"]) == ["FY2024", "FY2025"]
    assert result["company"]["years"]["FY2025"]["end"] == "2026-02-01"


def test_january_year_end_labelled_with_end_year():
    result = run({"us-gaap:Revenues": [
        entry("2025-01-31", 100, "a", "2025-03-01", 2025, "2024-02-01"),
        entry("2026-01-31", 110, "b", "2026-03-01", 2026, "2025-02-01"),
    ]})
    assert list(result["company"]["years"]) == ["FY2025", "FY2026"]


def test_52_53_week_year_ending_first_days_of_january():
    # Both of these periods end in calendar 2023; they must not share a label.
    result = run({"us-gaap:Revenues": [
        entry("2023-01-01", 100, "a", "2023-02-01", 2022, "2022-01-03"),
        entry("2023-12-31", 110, "b", "2024-02-01", 2023, "2023-01-02"),
        entry("2023-01-01", 80, "b", "2024-02-01", 2023, "2022-01-03"),
    ]})
    assert list(result["company"]["years"]) == ["FY2022", "FY2023"]
    assert values(result, "revenue", "FY2022") == [
        ("100", "2023-02-01", "Revenues"), ("80", "2024-02-01", "Revenues")]
    assert len(result["restated"]) == 1


def test_quarters_and_pre_2010_and_non_annual_forms_ignored():
    result = run({"us-gaap:Revenues": [
        entry("2009-12-31", 1, "a", "2010-02-01", 2009, "2009-01-01"),
        entry("2024-12-31", 100, "b", "2025-02-01", 2024, "2024-01-01"),
        entry("2024-12-31", 30, "b", "2025-02-01", 2024, "2024-10-01"),
        entry("2024-12-31", 999, "c", "2025-03-01", 2024, "2024-01-01", form="8-K"),
    ]})
    assert list(result["company"]["years"]) == ["FY2024"]
    assert values(result, "revenue", "FY2024") == [("100", "2025-02-01", "Revenues")]


def test_total_revenue_preferred_over_contract_slice():
    both = [
        entry("2023-12-31", 100, "a", "2024-02-01", 2023, "2023-01-01"),
    ]
    slice_only = [
        entry("2023-12-31", 60, "a", "2024-02-01", 2023, "2023-01-01"),
        entry("2023-12-31", 60, "b", "2025-02-01", 2024, "2023-01-01"),
        entry("2024-12-31", 70, "b", "2025-02-01", 2024, "2024-01-01"),
    ]
    result = run({"us-gaap:Revenues": both, f"us-gaap:{build.CONTRACT_EX}": slice_only})
    # The later filing only repeats the slice; that must not look like a restatement.
    assert values(result, "revenue", "FY2023") == [("100", "2024-02-01", "Revenues")]
    assert result["restated"] == []


def test_equity_including_noncontrolling_interest_never_listed_beside_parent_equity():
    wide = "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"
    result = run({
        "us-gaap:Revenues": [entry("2023-12-31", 5, "a", "2024-02-01", 2023, "2023-01-01")],
        "us-gaap:StockholdersEquity": [entry("2023-12-31", 90, "a", "2024-02-01", 2023)],
        f"us-gaap:{wide}": [
            entry("2023-12-31", 95, "a", "2024-02-01", 2023),
            entry("2023-12-31", 95, "b", "2025-02-01", 2024),
        ],
    })
    assert values(result, "equity", "FY2023") == [("90", "2024-02-01", "StockholdersEquity")]


def test_split_is_not_counted_as_restatement():
    year = "2023-01-01"
    result = run({
        "us-gaap:Revenues": [entry("2023-12-31", 5, "a", "2024-02-01", 2023, year)],
        "us-gaap:NetIncomeLoss": [
            entry("2023-12-31", 1000, "a", "2024-02-01", 2023, year),
            entry("2023-12-31", 1000, "b", "2025-02-01", 2024, year),
        ],
        "us-gaap:EarningsPerShareDiluted|USD/shares": [
            entry("2023-12-31", Decimal("10.00"), "a", "2024-02-01", 2023, year),
            entry("2023-12-31", Decimal("2.50"), "b", "2025-02-01", 2024, year),
        ],
        "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding|shares": [
            entry("2023-12-31", 100, "a", "2024-02-01", 2023, year),
            entry("2023-12-31", 400, "b", "2025-02-01", 2024, year),
        ],
    })
    assert result["restated"] == []
    assert [v for v, _, _ in values(result, "eps_diluted", "FY2023")] == ["10", "2.5"]
    assert result["company"]["splits"] == [
        {"factor": "4", "before": "2024-02-01", "after": "2025-02-01"}]


def test_no_splits_key_without_a_split():
    rows = [entry("2023-12-31", 5, "a", "2024-02-01", 2023, "2023-01-01")]
    assert "splits" not in run({"us-gaap:Revenues": rows})["company"]


WIDE = "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"


def test_equity_switches_wholly_to_total_when_parent_tag_stops():
    result = run({
        "us-gaap:Revenues": [
            entry("2023-12-31", 5, "a", "2024-02-01", 2023, "2023-01-01"),
            entry("2024-12-31", 6, "b", "2025-02-01", 2024, "2024-01-01"),
        ],
        "us-gaap:StockholdersEquity": [entry("2023-12-31", 90, "a", "2024-02-01", 2023)],
        "us-gaap:MinorityInterest": [
            entry("2023-12-31", 5, "a", "2024-02-01", 2023),
            entry("2024-12-31", 6, "b", "2025-02-01", 2024),
        ],
        WIDE: [
            entry("2023-12-31", 95, "a", "2024-02-01", 2023),
            entry("2024-12-31", 100, "b", "2025-02-01", 2024),
        ],
    })
    tag = WIDE.split(":")[1]
    assert values(result, "equity", "FY2023") == [("95", "2024-02-01", tag)]
    assert values(result, "equity", "FY2024") == [("100", "2025-02-01", tag)]


def test_scale_errors_are_left_out_not_rescaled():
    year = "2023-01-01"
    result = run({
        "us-gaap:Revenues": [entry("2023-12-31", 5, "a", "2024-02-01", 2023, year)],
        "us-gaap:CashAndCashEquivalentsAtCarryingValue": [
            entry("2023-12-31", Decimal("3.4"), "a", "2024-02-01", 2023),
            entry("2023-12-31", 3_400_000_000, "b", "2025-02-01", 2024),
        ],
        "us-gaap:NetIncomeLoss": [entry("2023-12-31", 8_000_000, "a", "2024-02-01", 2023, year)],
        "us-gaap:EarningsPerShareDiluted|USD/shares": [
            entry("2023-12-31", 8, "a", "2024-02-01", 2023, year)],
        "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding|shares": [
            entry("2023-12-31", 1, "a", "2024-02-01", 2023, year)],
    })
    assert values(result, "cash", "FY2023") == [
        ("3400000000", "2025-02-01", "CashAndCashEquivalentsAtCarryingValue")]
    assert "diluted_shares" not in result["company"]["facts"]


def test_ifrs_uses_local_currency_over_convenience_translation():
    local = [entry(f"{y}-03-31", y, f"a{y}", f"{y}-06-01", y, f"{y - 1}-04-01", form="20-F")
             for y in (2023, 2024, 2025)]
    result = run({"ifrs-full:Revenue|INR": local, "ifrs-full:Revenue|USD": local[-1:]})
    assert result["company"]["currency"] == "INR"
    assert list(result["company"]["years"]) == ["FY2023", "FY2024", "FY2025"]


def test_output_is_deterministic(tmp_path, monkeypatch):
    raw = tmp_path / "raw"
    raw.mkdir()
    rows = [entry("2023-12-31", 5, "a", "2024-02-01", 2023, "2023-01-01")]
    (raw / "CIK0000320193.json").write_text(json.dumps(payload({"us-gaap:Revenues": rows})))
    outputs = []
    for name in ("one", "two"):
        out = tmp_path / name
        monkeypatch.setattr(sys, "argv", ["x", "--raw-dir", str(raw), "--out-dir", str(out),
                                          "--jobs", "1"])
        build.main()
        outputs.append({p.name: p.read_bytes() for p in out.rglob("*.json")})
    assert outputs[0] == outputs[1]
    assert set(outputs[0]) == {"index.json", "snapshot.json", "AAPL.json"}


YEAR = "2023-01-01"
REVENUE = [entry("2023-12-31", 500, "a", "2024-02-01", 2023, YEAR)]


def one_year(tag, value):
    return {f"us-gaap:{tag}": [entry("2023-12-31", value, "a", "2024-02-01", 2023, YEAR)]}


def test_negative_payments_are_left_out():
    result = run({"us-gaap:Revenues": REVENUE,
                  **one_year("PaymentsForRepurchaseOfCommonStock", -5),
                  **one_year("IncomeTaxExpenseBenefit", -5)})
    assert "buybacks" not in result["company"]["facts"]
    assert result["sign_errors"] == 1
    assert values(result, "income_tax", "FY2023")[0][0] == "-5"  # a tax benefit is real


def test_share_count_in_thousands_is_left_out_without_eps_to_compare():
    tag = "us-gaap:WeightedAverageNumberOfDilutedSharesOutstanding|shares"
    result = run({
        "us-gaap:Revenues": [entry(f"{y}-12-31", 5, f"a{y}", f"{y + 1}-02-01", y, f"{y}-01-01")
                             for y in (2021, 2022, 2023)],
        tag: [entry(f"{y}-12-31", n, f"a{y}", f"{y + 1}-02-01", y, f"{y}-01-01")
              for y, n in ((2021, 20_473), (2022, 43_000_000), (2023, 48_000_000))]})
    assert list(result["company"]["facts"]["diluted_shares"]) == ["FY2022", "FY2023"]


def test_cash_and_due_from_banks_is_not_cash():
    due = {"us-gaap:CashAndDueFromBanks": [entry("2023-12-31", 9, "a", "2024-02-01", 2023)]}
    wide = "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"
    total = {f"us-gaap:{wide}": [entry("2023-12-31", 90, "a", "2024-02-01", 2023)]}
    assert "cash" not in run({"us-gaap:Revenues": REVENUE, **due})["company"]["facts"]
    result = run({"us-gaap:Revenues": REVENUE, **due, **total})
    assert values(result, "cash", "FY2023") == [("90", "2024-02-01", wide)]


def test_total_dividends_preferred_over_common_only():
    result = run({"us-gaap:Revenues": REVENUE, **one_year("PaymentsOfDividendsCommonStock", 7),
                  **one_year("PaymentsOfDividends", 8)})
    assert values(result, "dividends_paid", "FY2023")[0][0] == "8"


@pytest.mark.parametrize(("ticker", "tag", "measure"), [
    ("UNH", "CostOfGoodsAndServicesSold", "cost_of_revenue"),
    ("MMM", "ResearchAndDevelopmentExpense", "rd_expense"),
    ("JNJ", "ResearchAndDevelopmentExpense", "rd_expense"),
    ("GE", "CostOfGoodsSold", "cost_of_revenue"),
    ("JNJ", "OperatingIncomeLoss", "operating_profit"),
])
def test_partial_tags_are_omitted(ticker, tag, measure):
    concepts = {"us-gaap:Revenues": REVENUE, **one_year(tag, 16)}
    assert measure in run(concepts)["company"]["facts"]
    assert measure not in run(concepts, ticker)["company"]["facts"]


def test_single_year_skip():
    concepts = {"us-gaap:Revenues": [entry("2015-12-31", 5, "a", "2016-02-01", 2015, "2015-01-01")],
                "us-gaap:PaymentsOfDividends": [
                    entry("2015-12-31", 47, "a", "2016-02-01", 2015, "2015-01-01")]}
    assert "dividends_paid" in run(concepts)["company"]["facts"]
    assert "dividends_paid" not in run(concepts, "GOOGL")["company"]["facts"]


# --- checks on the generated files -------------------------------------------------------

needs_output = pytest.mark.skipif(not (DATA / "index.json").exists(),
                                  reason="web/public/data has not been built")


def load(name: str) -> dict:
    return json.loads((DATA / name).read_text(encoding="utf-8"))


def latest(ticker: str, measure: str, year: str) -> str:
    return load(f"companies/{ticker}.json")["facts"][measure][year][-1][1]


@needs_output
@pytest.mark.parametrize(("ticker", "year", "millions"), [
    ("AAPL", "FY2024", 391_035),
    ("MSFT", "FY2025", 281_724),
    ("NVDA", "FY2025", 130_497),
    ("WMT", "FY2025", 680_985),
    ("JPM", "FY2024", 177_556),
])
def test_known_revenue(ticker, year, millions):
    assert latest(ticker, "revenue", year) == str(millions * 1_000_000)


@needs_output
@pytest.mark.parametrize(("ticker", "measure", "year", "millions"), [
    ("JNJ", "rd_expense", "FY2023", 15_085),
    ("ADBE", "rd_expense", "FY2024", 3_944),
    ("JPM", "cash", "FY2024", 469_317),
    ("BAC", "cash", "FY2024", 290_114),
    ("AXP", "cash", "FY2024", 40_640),
    ("ORCL", "long_term_debt", "FY2025", 85_297),
    ("TSLA", "long_term_debt", "FY2018", 9_404),
    ("AAPL", "dividends_paid", "FY2017", 12_769),
    ("AVGO", "dividends_paid", "FY2022", 7_032),
    ("GE", "net_profit", "FY2013", 13_057),
    ("CAT", "net_profit", "FY2016", -67),
])
def test_known_values_of_corrected_measures(ticker, measure, year, millions):
    assert round(Decimal(latest(ticker, measure, year)) / 1_000_000) == millions


@needs_output
@pytest.mark.parametrize(("ticker", "measure"), [
    ("UNH", "cost_of_revenue"), ("INTU", "cost_of_revenue"), ("CVX", "cost_of_revenue"),
    ("C", "cost_of_revenue"), ("COST", "gross_profit"), ("GE", "operating_profit"),
    ("JNJ", "operating_profit"), ("MMM", "rd_expense"), ("GE", "buybacks:FY2016"),
    ("GIB", "buybacks"), ("GOOGL", "dividends_paid:FY2015"), ("CRM", "long_term_debt:FY2014"),
    ("CRM", "capex:FY2016"), ("TSLA", "long_term_debt:FY2013"), ("CVX", "cash:FY2024"),
    ("GE", "cost_of_revenue:FY2017"), ("EPAM", "diluted_shares:FY2011"),
])
def test_partial_figures_are_absent(ticker, measure):
    measure, _, year = measure.partition(":")
    series = load(f"companies/{ticker}.json")["facts"].get(measure, {})
    assert year not in series if year else not series


@needs_output
def test_no_negative_value_for_a_non_negative_measure():
    for path in (DATA / "companies").glob("*.json"):
        facts = json.loads(path.read_text(encoding="utf-8"))["facts"]
        for measure in build.NON_NEGATIVE & facts.keys():
            assert all(not row[1].startswith("-")
                       for rows in facts[measure].values() for row in rows), (path.stem, measure)


@needs_output
@pytest.mark.parametrize(("ticker", "year", "end_month"), [
    ("HD", "FY2025", "2026-02"),
    ("WMT", "FY2026", "2026-01"),
    ("NVDA", "FY2026", "2026-01"),
    ("CRM", "FY2026", "2026-01"),
])
def test_fiscal_year_convention(ticker, year, end_month):
    assert load(f"companies/{ticker}.json")["years"][year]["end"].startswith(end_month)


@needs_output
@pytest.mark.parametrize(("ticker", "factors"), [
    ("NVDA", ["4", "10"]),
    ("AAPL", ["7", "4"]),
    ("GOOGL", ["20"]),
    ("AMZN", ["20"]),
    ("TSLA", ["5", "3"]),
    ("WMT", ["3"]),
    ("GE", ["0.125"]),
    ("WIT", ["1.3333333333", "2"]),
    ("SHOP", ["10"]),
    ("NOW", ["5"]),
    ("NFLX", ["7", "10"]),
])
def test_known_splits(ticker, factors):
    splits = load(f"companies/{ticker}.json")["splits"]
    assert [s["factor"] for s in splits] == factors
    assert all(s["before"] < s["after"] for s in splits)
    assert splits == sorted(splits, key=lambda s: s["before"])


@needs_output
def test_no_filing_with_per_share_data_falls_inside_a_split_window():
    for path in (DATA / "companies").glob("*.json"):
        company = json.loads(path.read_text(encoding="utf-8"))
        filed = {company["filings"][row[0]]["filed"]
                 for measure in ("eps_diluted", "diluted_shares")
                 for rows in company["facts"].get(measure, {}).values() for row in rows}
        for split in company.get("splits", []):
            assert not [d for d in filed if split["before"] < d < split["after"]], path.stem


@needs_output
@pytest.mark.parametrize("ticker", ["PG", "UNH", "CAT"])
def test_equity_uses_one_definition_where_parent_tag_is_missing(ticker):
    company = load(f"companies/{ticker}.json")
    assert list(company["years"])[-1] in company["facts"]["equity"]
    latest_tag = company["facts"]["equity"][list(company["years"])[-1]][-1][2]
    assert "IncludingPortionAttributableToNoncontrolling" in company["tags"][latest_tag]


@needs_output
def test_johnson_and_johnson_years_and_restatement():
    company = load("companies/JNJ.json")
    assert company["years"]["FY2022"]["end"] == "2023-01-01"
    assert company["years"]["FY2023"]["end"] == "2023-12-31"
    reported = [value for _, value, _ in company["facts"]["revenue"]["FY2021"]]
    assert reported[0] == "93775000000"
    assert reported[-1] == "78740000000"


@needs_output
def test_generated_files_are_consistent():
    index = load("index.json")
    snapshot = load("snapshot.json")["companies"]
    tickers = [c["ticker"] for c in index["companies"]]
    assert tickers == sorted(tickers)
    assert "XOM" not in tickers
    assert index["stats"]["companies"] == len(tickers) == len(snapshot)
    assert {p.stem for p in (DATA / "companies").glob("*.json")} == set(tickers)
    facts = reported = 0
    for summary in index["companies"]:
        company = load(f"companies/{summary['ticker']}.json")
        ends = [period["end"] for period in company["years"].values()]
        assert ends == sorted(set(ends))
        assert summary["ticker"].lower() not in summary["aliases"]
        assert summary["latestYear"] == list(company["years"])[-1]
        for series in company["facts"].values():
            for year, rows in series.items():
                assert year in company["years"]
                filing_ids = [row[0] for row in rows]
                assert filing_ids == sorted(set(filing_ids))  # oldest first, one per filing
                assert all(0 <= row[2] < len(company["tags"]) for row in rows)
                assert all(Decimal(row[1]).is_finite() for row in rows)
                facts += 1
                reported += len(rows)
    assert (facts, reported) == (index["stats"]["facts"], index["stats"]["reportedValues"])
    assert index["dataThrough"] >= max(c["latestEnd"] for c in index["companies"])


DISC = "us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax"
CONT = "us-gaap:IncomeLossFromContinuingOperations"


@pytest.mark.parametrize(("disc", "continuing", "expected"), [
    (40, 60, "40"),    # material and consistent
    (-40, 140, "-40"),  # a loss
    (40, None, "40"),  # no continuing-operations tag to verify against
    (4, 96, None),     # below 5% of net profit
    (40, 90, None),    # disagrees with net profit less continuing operations
])
def test_discontinued_operations(disc, continuing, expected):
    def row(val):
        return [entry("2023-12-31", val, "a", "2024-02-01", 2023, "2023-01-01")]

    concepts = {"us-gaap:Revenues": row(500), "us-gaap:NetIncomeLoss": row(100), DISC: row(disc)}
    if continuing is not None:
        concepts[CONT] = row(continuing)
    company = run(concepts)["company"]
    if expected is None:
        assert "discontinued" not in company
    else:
        assert company["discontinued"] == {
            "FY2023": {"value": expected, "filing": 0, "tag": DISC}}


def test_discontinued_comes_from_the_latest_net_profit_filing():
    def row(val, accn, filed, fy):
        return entry("2023-12-31", val, accn, filed, fy, "2023-01-01")

    company = run({
        "us-gaap:Revenues": [row(500, "a", "2024-02-01", 2023)],
        "us-gaap:NetIncomeLoss": [row(100, "a", "2024-02-01", 2023),
                                  row(100, "b", "2025-02-01", 2024)],
        DISC: [row(40, "a", "2024-02-01", 2023)],
    })["company"]
    assert "discontinued" not in company


@needs_output
@pytest.mark.parametrize(("ticker", "year", "value"), [
    ("JNJ", "FY2023", "21827000000"),
    ("PFE", "FY2018", "7328000000"),
    ("MMM", "FY2023", "1407000000"),
    ("GE", "FY2019", "-4366000000"),
])
def test_known_discontinued_operations(ticker, year, value):
    company = load(f"companies/{ticker}.json")
    item = company["discontinued"][year]
    assert item["value"] == value
    assert item["filing"] == company["facts"]["net_profit"][year][-1][0]


@needs_output
def test_identity_checks_mostly_pass():
    for check in load("index.json")["stats"]["checks"]:
        assert check["total"] > 300
        assert check["passed"] / check["total"] > 0.98, check


@needs_output
def test_size_budget():
    assert sum(p.stat().st_size for p in DATA.rglob("*.json")) < 6_000_000
    assert (DATA / "snapshot.json").stat().st_size < 250_000
