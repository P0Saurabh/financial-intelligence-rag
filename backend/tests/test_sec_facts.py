import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from fetch_sec_edgar_facts import extract_annual_facts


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
