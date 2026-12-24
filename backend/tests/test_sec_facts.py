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
