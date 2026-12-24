"""Build the public edition's static data from raw SEC EDGAR companyfacts JSON.

Reads data/raw/sec_edgar/CIK*.json (never modified) and writes index.json, snapshot.json
and companies/{TICKER}.json under web/public/data. Output shape: web/shared/types.ts.
Data rules: docs/public_edition.md. Standard library only; output is deterministic.

Tag selection
-------------
CONCEPTS lists the candidate XBRL tags for each measure in priority order. For one
measure and fiscal year, the preferred tag is the highest-priority tag present in the
*latest* filing that reports that measure-year. Each earlier filing contributes its
value under the preferred tag. If any filing reports the preferred tag together with a
higher-priority one with a different value (the preferred tag is then a narrower figure,
e.g. contract revenue next to total revenue), the higher-priority tag is preferred
instead. A filing that lacks the preferred tag contributes another candidate tag
only if that cannot be mistaken for a restatement: the value equals one already listed,
or the company has reported both tags with equal values (and never with unequal ones)
for the same period. FALLBACK_ONLY tags have a wider definition; they are used for a
year only when no filing reports a narrower candidate for it.

Equity is the parent's. A company whose parent-equity tag is missing for its latest year
(or never used), while the total including noncontrolling interests is there, uses that
total for every year instead (the tag shows it). The two definitions are never mixed within a company.

Long-term debt has two definitions (excluding / including the current portion). One is
chosen per company and never mixed: the one covering more of the latest six years,
excluding-current on a tie. The tag on each value says which was used.
OVERRIDES lists the company-specific exceptions and why; YEAR_SKIPS the single years left
out. A measure whose tag covers only part of what its name says is omitted, not shown.

Values are as filed. Besides those, the only values left out are filer errors: a figure
exactly 1,000 / 1,000,000 / 1,000,000,000 times smaller than another filing's figure for the
same period; a diluted share count more than 500x away from net profit / EPS or from the
company's median count; and a negative figure for a measure that cannot be negative
(NON_NEGATIVE), which is a sign error or a net amount under a gross tag.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from datetime import date
from decimal import Decimal
from itertools import pairwise
from multiprocessing import Pool
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
MIN_YEAR = 2010
SNAPSHOT_YEARS = 6
ANNUAL_FORMS = frozenset(
    {"10-K", "10-K/A", "10-KT", "10-KT/A", "20-F", "20-F/A", "40-F", "40-F/A"}
)

IT, SOFT, SEMI = "IT Services", "Software & Internet", "Semiconductors & Hardware"
FIN, HEALTH, CONS, IND = "Financials", "Healthcare", "Consumer", "Industrials & Energy"

# (ticker, CIK, display name, sector, aliases). Names follow fetch_sec_bulk.DEFAULT_TICKERS;
# CIKs follow data/processed/sec_bulk_manifest.json.
COMPANIES: list[tuple[str, str, str, str, tuple[str, ...]]] = [
    ("INFY", "0001067491", "Infosys", IT, ("infosys limited",)),
    ("WIT", "0001123799", "Wipro", IT, ("wipro", "wipro limited")),
    ("ACN", "0001467373", "Accenture", IT, ("accenture",)),
    ("CTSH", "0001058290", "Cognizant", IT, ("cognizant", "cognizant technology solutions")),
    ("IBM", "0000051143", "IBM", IT, ("international business machines", "big blue")),
    ("EPAM", "0001352010", "EPAM Systems", IT, ("epam systems",)),
    ("GIB", "0001061574", "CGI Inc", IT, ("cgi", "cgi inc", "cgi group")),
    ("AAPL", "0000320193", "Apple", SEMI, ("apple", "apple inc")),
    ("MSFT", "0000789019", "Microsoft", SOFT, ("microsoft",)),
    ("GOOGL", "0001652044", "Alphabet", SOFT, ("alphabet", "google", "goog")),
    ("AMZN", "0001018724", "Amazon", SOFT, ("amazon", "amazon.com")),
    ("META", "0001326801", "Meta Platforms", SOFT, ("meta platforms", "facebook", "fb")),
    ("ORCL", "0001341439", "Oracle", SOFT, ("oracle",)),
    ("CRM", "0001108524", "Salesforce", SOFT, ("salesforce", "salesforce.com")),
    ("ADBE", "0000796343", "Adobe", SOFT, ("adobe",)),
    ("INTU", "0000896878", "Intuit", SOFT, ("intuit",)),
    ("NOW", "0001373715", "ServiceNow", SOFT, ("servicenow", "service now")),
    ("CSCO", "0000858877", "Cisco", SEMI, ("cisco", "cisco systems")),
    ("NFLX", "0001065280", "Netflix", SOFT, ("netflix",)),
    ("PLTR", "0001321655", "Palantir", SOFT, ("palantir",)),
    ("UBER", "0001543151", "Uber", SOFT, ("uber technologies",)),
    ("SHOP", "0001594805", "Shopify", SOFT, ("shopify",)),
    ("NVDA", "0001045810", "NVIDIA", SEMI, ("nvidia",)),
    ("AMD", "0000002488", "AMD", SEMI, ("advanced micro devices",)),
    ("INTC", "0000050863", "Intel", SEMI, ("intel",)),
    ("AVGO", "0001730168", "Broadcom", SEMI, ("broadcom",)),
    ("QCOM", "0000804328", "Qualcomm", SEMI, ("qualcomm",)),
    ("TXN", "0000097476", "Texas Instruments", SEMI, ("texas instruments",)),
    ("MU", "0000723125", "Micron Technology", SEMI, ("micron", "micron technology")),
    ("TSM", "0001046179", "TSMC", SEMI, ("tsmc", "taiwan semiconductor")),
    ("JPM", "0000019617", "JPMorgan Chase", FIN,
     ("jpmorgan", "jp morgan", "jpmorgan chase", "j.p. morgan", "chase")),
    ("BAC", "0000070858", "Bank of America", FIN, ("bank of america", "bofa", "boa")),
    ("WFC", "0000072971", "Wells Fargo", FIN, ("wells fargo", "wells")),
    ("C", "0000831001", "Citigroup", FIN, ("citigroup", "citi", "citibank")),
    ("GS", "0000886982", "Goldman Sachs", FIN, ("goldman sachs", "goldman")),
    ("MS", "0000895421", "Morgan Stanley", FIN, ("morgan stanley",)),
    ("V", "0001403161", "Visa", FIN, ("visa",)),
    ("MA", "0001141391", "Mastercard", FIN, ("mastercard", "master card")),
    ("PYPL", "0001633917", "PayPal", FIN, ("paypal",)),
    ("AXP", "0000004962", "American Express", FIN, ("american express", "amex")),
    ("JNJ", "0000200406", "Johnson & Johnson", HEALTH,
     ("johnson & johnson", "johnson and johnson", "j&j")),
    ("UNH", "0000731766", "UnitedHealth", HEALTH,
     ("unitedhealth", "united health", "unitedhealth group")),
    ("PFE", "0000078003", "Pfizer", HEALTH, ("pfizer",)),
    ("MRK", "0000310158", "Merck", HEALTH, ("merck",)),
    ("ABBV", "0001551152", "AbbVie", HEALTH, ("abbvie",)),
    ("LLY", "0000059478", "Eli Lilly", HEALTH, ("eli lilly", "lilly")),
    ("WMT", "0000104169", "Walmart", CONS, ("walmart", "wal-mart")),
    ("COST", "0000909832", "Costco", CONS, ("costco",)),
    ("HD", "0000354950", "Home Depot", CONS, ("home depot", "the home depot")),
    ("PG", "0000080424", "Procter & Gamble", CONS,
     ("procter & gamble", "procter and gamble", "p&g")),
    ("KO", "0000021344", "Coca-Cola", CONS, ("coca-cola", "coca cola", "coke")),
    ("PEP", "0000077476", "PepsiCo", CONS, ("pepsico", "pepsi")),
    ("MCD", "0000063908", "McDonald's", CONS, ("mcdonald's", "mcdonalds")),
    ("NKE", "0000320187", "Nike", CONS, ("nike",)),
    ("TSLA", "0001318605", "Tesla", IND, ("tesla",)),
    ("GE", "0000040545", "GE Aerospace", IND, ("ge aerospace", "general electric")),
    ("CAT", "0000018230", "Caterpillar", IND, ("caterpillar",)),
    ("MMM", "0000066740", "3M", IND, ("3m",)),
    # ExxonMobil Holdings: the raw file for this CIK has no annual filings yet.
    ("XOM", "0002115436", "ExxonMobil", IND, ("exxonmobil", "exxon", "exxon mobil")),
    ("CVX", "0000093410", "Chevron", IND, ("chevron",)),
]


def _gaap(*tags: str) -> list[str]:
    return [f"us-gaap:{t}" for t in tags]


def _ifrs(*tags: str) -> list[str]:
    return [f"ifrs-full:{t}" for t in tags]


CONTRACT_EX = "RevenueFromContractWithCustomerExcludingAssessedTax"
CONTRACT_IN = "RevenueFromContractWithCustomerIncludingAssessedTax"

CONCEPTS: dict[str, list[str]] = {
    # Totals before contract revenue, which is only a slice of total revenue for many filers.
    "revenue": _gaap("Revenues", "RevenuesNetOfInterestExpense", CONTRACT_EX, CONTRACT_IN,
                     "SalesRevenueNet", "SalesRevenueGoodsNet")
    + _ifrs("Revenue", "RevenueFromContractsWithCustomers"),
    "cost_of_revenue": _gaap("CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold",
                             "CostOfServices")
    + _ifrs("CostOfSales"),
    "gross_profit": _gaap("GrossProfit") + _ifrs("GrossProfit"),
    "operating_profit": _gaap("OperatingIncomeLoss") + _ifrs("ProfitLossFromOperatingActivities"),
    "net_profit": _gaap("NetIncomeLoss", "ProfitLoss",
                        "NetIncomeLossAvailableToCommonStockholdersBasic")
    + _ifrs("ProfitLossAttributableToOwnersOfParent", "ProfitLoss"),
    "rd_expense": _gaap("ResearchAndDevelopmentExpense",
                        "ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost")
    + _ifrs("ResearchAndDevelopmentExpense"),
    "sga_expense": _gaap("SellingGeneralAndAdministrativeExpense")
    + _ifrs("SellingGeneralAndAdministrativeExpense"),
    "income_tax": _gaap("IncomeTaxExpenseBenefit")
    + _ifrs("IncomeTaxExpenseContinuingOperations"),
    "eps_diluted": _gaap("EarningsPerShareDiluted", "EarningsPerShareBasicAndDiluted")
    + _ifrs("DilutedEarningsLossPerShare"),
    "diluted_shares": _gaap("WeightedAverageNumberOfDilutedSharesOutstanding")
    + _ifrs("AdjustedWeightedAverageShares"),
    "assets": _gaap("Assets") + _ifrs("Assets"),
    "liabilities": _gaap("Liabilities") + _ifrs("Liabilities"),
    "equity": _gaap(
        "StockholdersEquity",
        "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest")
    + _ifrs("EquityAttributableToOwnersOfParent", "Equity"),
    # Not CashAndDueFromBanks: it leaves out banks' interest-bearing deposits, most of the total.
    "cash": _gaap("CashAndCashEquivalentsAtCarryingValue",
                  "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents")
    + _ifrs("CashAndCashEquivalents"),
    "current_assets": _gaap("AssetsCurrent") + _ifrs("CurrentAssets"),
    "current_liabilities": _gaap("LiabilitiesCurrent") + _ifrs("CurrentLiabilities"),
    "long_term_debt": [],  # filled per company from DEBT
    "inventory": _gaap("InventoryNet") + _ifrs("Inventories"),
    "operating_cash_flow": _gaap(
        "NetCashProvidedByUsedInOperatingActivities",
        "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations")
    + _ifrs("CashFlowsFromUsedInOperatingActivities"),
    "capex": _gaap("PaymentsToAcquirePropertyPlantAndEquipment",
                   "PaymentsToAcquireProductiveAssets",
                   "PaymentsToAcquireOtherPropertyPlantAndEquipment")
    + _ifrs("PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"),
    # The cash flow total first: the other tags can leave out preferred dividends or
    # dividend equivalents.
    "dividends_paid": _gaap("PaymentsOfDividends", "PaymentsOfOrdinaryDividends",
                            "PaymentsOfDividendsCommonStock")
    + _ifrs("DividendsPaidClassifiedAsFinancingActivities",
            "DividendsPaidToEquityHoldersOfParentClassifiedAsFinancingActivities",
            "DividendsPaid"),
    "buybacks": _gaap("PaymentsForRepurchaseOfCommonStock")
    + _ifrs("PaymentsToAcquireOrRedeemEntitysShares"),
    "stock_comp": _gaap("ShareBasedCompensation", "AllocatedShareBasedCompensationExpense")
    + _ifrs("AdjustmentsForSharebasedPayments"),
}

DEBT = {
    "noncurrent": _gaap("LongTermDebtNoncurrent", "LongTermDebtAndCapitalLeaseObligations")
    + _ifrs("LongtermBorrowings", "NoncurrentPortionOfNoncurrentBorrowings"),
    "total": _gaap("LongTermDebt",
                   "LongTermDebtAndCapitalLeaseObligationsIncludingCurrentMaturities")
    + _ifrs("Borrowings"),
}

# (ticker, measure) -> candidate tags used instead of the defaults; empty = leave it out.
OVERRIDES: dict[tuple[str, str], list[str]] = {
    # Oracle's income statement has no cost of revenue or gross profit line; its tags
    # under these names are partial amounts.
    ("ORCL", "cost_of_revenue"): [],
    ("ORCL", "gross_profit"): [],
    # Only one component of the costs: products at UnitedHealth (no medical costs) and Intuit
    # (no service costs), purchased crude oil and products at Chevron, provisions at Citigroup.
    ("UNH", "cost_of_revenue"): [],
    ("INTU", "cost_of_revenue"): [],
    ("CVX", "cost_of_revenue"): [],
    ("C", "cost_of_revenue"): [],
    # GE's CostOfGoodsSold leaves out cost of services; only the combined tag is a total.
    ("GE", "cost_of_revenue"): _gaap("CostOfGoodsAndServicesSold"),
    # Costco tagged a gross profit once (FY2019), and it excludes membership fees.
    ("COST", "gross_profit"): [],
    # These two report no operating profit; the tag held the sum of segment profits.
    ("GE", "operating_profit"): [],
    ("JNJ", "operating_profit"): [],
    # J&J's ResearchAndDevelopmentExpense is a note amount; the income statement line is this.
    ("JNJ", "rd_expense"): _gaap("ResearchAndDevelopmentExpenseExcludingAcquiredInProcessCost"),
    # 3M's tag is the "basic research and application" part; its R&D total is not in the data.
    ("MMM", "rd_expense"): [],
    # Adobe's income statement R&D line carries the software variant of the tag.
    ("ADBE", "rd_expense"): _gaap(
        "ResearchAndDevelopmentExpenseSoftwareExcludingAcquiredInProcessCost"),
    # ProfitLoss includes noncontrolling interests; the reported profit is the parent's.
    ("GE", "net_profit"): _gaap("NetIncomeLoss",
                                "NetIncomeLossAvailableToCommonStockholdersBasic"),
    ("CAT", "net_profit"): _gaap("NetIncomeLoss",
                                 "NetIncomeLossAvailableToCommonStockholdersBasic"),
    # Until 2022 American Express's balance sheet total had its own tag; its
    # CashAndCashEquivalentsAtCarryingValue is cash equivalents only.
    ("AXP", "cash"): _gaap("CashCashEquivalentsAndFederalFundsSold",
                           "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"),
    # Chevron's total including restricted cash is 8 to 24% above its cash line.
    ("CVX", "cash"): _gaap("CashAndCashEquivalentsAtCarryingValue"),
    # CGI's tag is shares bought by its compensation trust, not its share buybacks.
    ("GIB", "buybacks"): [],
    # Oracle's debt is notes payable; its only LongTermDebt value is a stray zero.
    ("ORCL", "long_term_debt"): _gaap("LongTermNotesPayable"),
    # Both tags sit on Adobe's non-current debt line.
    ("ADBE", "long_term_debt"): _gaap("LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"),
    # Tesla's LongTermDebt is the non-current part from FY2016 but all debt before that.
    ("TSLA", "long_term_debt"): _gaap("LongTermDebtAndCapitalLeaseObligations",
                                      "LongTermDebtNoncurrent", "LongTermDebt"),
    # TSMC's debt is mostly bonds, which LongtermBorrowings does not include.
    ("TSM", "long_term_debt"): [],
    # These filers' ShareBasedCompensation is zero, negative or partial in several years.
    ("BAC", "stock_comp"): _gaap("AllocatedShareBasedCompensationExpense"),
    ("MA", "stock_comp"): _gaap("AllocatedShareBasedCompensationExpense",
                                "ShareBasedCompensation"),
    # P&G's "Revenues" for FY2012-14 is a geographic slice; net sales is the total.
    ("PG", "revenue"): _gaap("SalesRevenueNet", "Revenues",
                             "RevenueFromContractWithCustomerExcludingAssessedTax"),
    # Shopify tagged its total revenue as service revenue before 2017.
    ("SHOP", "revenue"): _gaap("Revenues",
                               "RevenueFromContractWithCustomerExcludingAssessedTax",
                               "SalesRevenueServicesNet"),
    # All of Nike's inventory is finished goods.
    ("NKE", "inventory"): _gaap("InventoryNet", "InventoryFinishedGoodsNetOfReserves"),
}

# (ticker, measure, year) left out: the tag means something narrower or different that year.
YEAR_SKIPS = frozenset({
    ("GOOGL", "dividends_paid", "FY2015"),  # Class C stock adjustment payment, not a dividend
    ("CRM", "long_term_debt", "FY2014"),    # term loan only; convertible notes are separate
    ("CRM", "capex", "FY2016"),             # a building purchase of $425M is a separate line
    ("TSLA", "long_term_debt", "FY2013"),   # zero loans; convertible notes are separate
})

# Wider definitions than the tags ahead of them (they include noncontrolling interests or
# restricted cash), so they never sit beside them in one measure-year.
FALLBACK_ONLY = frozenset({
    "us-gaap:StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest",
    "ifrs-full:Equity",
    "us-gaap:CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents",
})

INSTANT = frozenset({"assets", "liabilities", "equity", "cash", "current_assets",
                     "current_liabilities", "long_term_debt", "inventory"})
NON_NEGATIVE = frozenset({
    "revenue", "cost_of_revenue", "rd_expense", "sga_expense", "diluted_shares", "assets",
    "liabilities", "cash", "current_assets", "current_liabilities", "long_term_debt",
    "inventory", "capex", "dividends_paid", "buybacks", "stock_comp"})
MEASURES = list(CONCEPTS)
FINANCIAL_ABSENT = {"cost_of_revenue", "gross_profit", "operating_profit", "current_assets",
                    "current_liabilities", "inventory"}


def fmt(value: int | Decimal) -> str:
    """Plain decimal string: no exponent, no trailing fractional zeros."""
    text = format(Decimal(value), "f")
    if "." in text:
        text = text.rstrip("0").rstrip(".")
    return "0" if text == "-0" else text


def day(text: str) -> date:
    return date.fromisoformat(text)


def is_annual(entry: dict) -> bool:
    start = entry.get("start")
    return bool(start) and 340 <= (day(entry["end"]) - day(start)).days <= 380


def base_year(end: str) -> int:
    d = day(end)
    return d.year - 1 if d.month == 1 and d.day <= 10 else d.year


def concept_entries(payload: dict, tag: str, unit: str) -> list[dict]:
    taxonomy, name = tag.split(":")
    concept = payload.get("facts", {}).get(taxonomy, {}).get(name)
    if not concept:
        return []
    return [e for e in concept.get("units", {}).get(unit, []) if e.get("form") in ANNUAL_FORMS]


def choose_currency(payload: dict) -> str | None:
    """The currency covering the most years of the core measures (non-USD wins a tie,
    because USD columns in non-US filings are convenience translations)."""
    coverage: dict[str, set] = defaultdict(set)
    for measure in ("revenue", "net_profit", "assets"):
        for tag in CONCEPTS[measure]:
            taxonomy, name = tag.split(":")
            units = payload.get("facts", {}).get(taxonomy, {}).get(name, {}).get("units", {})
            for unit, entries in units.items():
                if len(unit) == 3:
                    coverage[unit].update(
                        (measure, e["end"][:4]) for e in entries if e.get("form") in ANNUAL_FORMS
                    )
    if not coverage:
        return None
    return max(sorted(coverage), key=lambda u: (len(coverage[u]), u != "USD"))


def find_years(payload: dict, currency: str) -> dict[str, dict]:
    """Fiscal year label -> {start, end}, from annual-length flows and each filing's `fy`."""
    support: dict[str, set] = defaultdict(set)  # end -> accns
    starts: dict[str, Counter] = defaultdict(Counter)
    primary: dict[str, str] = {}  # accn -> latest end it reports
    fy_votes: dict[str, Counter] = defaultdict(Counter)
    for measure in ("revenue", "net_profit", "operating_cash_flow"):
        for tag in CONCEPTS[measure]:
            for e in concept_entries(payload, tag, currency):
                if not is_annual(e):
                    continue
                end, accn = e["end"], e["accn"]
                support[end].add(accn)
                starts[end][e["start"]] += 1
                primary[accn] = max(end, primary.get(accn, ""))
                if e.get("fy"):
                    fy_votes[accn][int(e["fy"])] += 1

    primary_ends = Counter(primary.values())
    accepted: list[str] = []
    for end in sorted(support, key=lambda x: (-primary_ends[x], -len(support[x]), x)):
        # Anything closer than 300 days to a better-supported year end is a transition
        # or trailing-twelve-month period, not a fiscal year.
        if all(abs((day(end) - day(other)).days) >= 300 for other in accepted):
            accepted.append(end)

    offsets = Counter(
        votes.most_common(1)[0][0] - base_year(primary[accn])
        for accn, votes in fy_votes.items()
    )
    offset = max(sorted(offsets), key=lambda o: offsets[o]) if offsets else 0

    years: dict[str, dict] = {}
    for end in accepted:  # best supported first, so it wins a label collision
        year = base_year(end) + offset
        label = f"FY{year}"
        if year >= MIN_YEAR and label not in years:
            years[label] = {"start": starts[end].most_common(1)[0][0], "end": end}
    return dict(sorted(years.items()))


def collect(payload: dict, tags: list[str], unit: str, instant: bool, years: dict) -> dict:
    """year -> accn -> {tag: (filed, form, value)} for the given candidate tags."""
    ends = {period["end"]: label for label, period in years.items()}
    near: dict[str, str] = {}

    def label_for(end: str) -> str | None:
        if instant:
            return ends.get(end)
        if end not in near:
            near[end] = next(
                (lab for known, lab in ends.items() if abs((day(end) - day(known)).days) <= 7), ""
            )
        return near[end] or None

    out: dict[str, dict] = {}
    for tag in tags:
        for e in concept_entries(payload, tag, unit):
            if e.get("val") is None or (bool(e.get("start")) if instant else not is_annual(e)):
                continue
            label = label_for(e["end"])
            if label:
                slot = out.setdefault(label, {}).setdefault(e["accn"], {})
                slot.setdefault(tag, (e["filed"], e["form"], fmt(e["val"])))
    return out


def tag_equivalence(by_year: dict, tags: list[str]) -> set[frozenset]:
    """Tag pairs this company has reported with equal values, and never with unequal ones."""
    same: set[frozenset] = set()
    differ: set[frozenset] = set()
    for filings in by_year.values():
        for values in filings.values():
            present = [t for t in tags if t in values]
            for i, a in enumerate(present):
                for b in present[i + 1:]:
                    (same if values[a][2] == values[b][2] else differ).add(frozenset((a, b)))
    return same - differ


def select(filings: dict, tags: list[str], equivalent: set) -> list[tuple]:
    """One (filed, accn, form, value, tag) per filing, oldest first."""
    order = sorted(filings, key=lambda a: (next(iter(filings[a].values()))[0], a), reverse=True)
    preferred = next(t for t in tags if t in filings[order[0]])
    for higher in tags[: tags.index(preferred)]:
        if any(higher in v and preferred in v and v[higher][2] != v[preferred][2]
               for v in filings.values()):
            preferred = higher
            break
    chosen: dict[str, str] = {a: preferred for a in order if preferred in filings[a]}
    listed = {filings[a][preferred][2] for a in chosen}
    for accn in order:
        if accn in chosen:
            continue
        for tag in tags:
            found = filings[accn].get(tag)
            if found and (found[2] in listed or frozenset((tag, preferred)) in equivalent):
                chosen[accn] = tag
                break
    rows = [(filings[a][t][0], a, filings[a][t][1], filings[a][t][2], t) for a, t in chosen.items()]
    return sorted(rows)


SCALES = (Decimal(10**3), Decimal(10**6), Decimal(10**9))


def drop_scale_errors(by_year: dict) -> int:
    """Remove values that are a power of 1,000 smaller than another filing's value."""
    dropped = 0
    for year, filings in list(by_year.items()):
        sizes = [abs(Decimal(x[2])) for values in filings.values() for x in values.values()]
        for accn, values in list(filings.items()):
            for tag, x in list(values.items()):
                small = abs(Decimal(x[2]))
                if small and any(abs(big / small / scale - 1) <= Decimal("0.02")
                                 for big in sizes for scale in SCALES):
                    del values[tag]
                    dropped += 1
            if not values:
                del filings[accn]
        if not filings:
            del by_year[year]
    return dropped


def drop_values(by_year: dict, is_bad) -> int:
    """Remove every value for which is_bad(Decimal) holds; returns how many."""
    dropped = 0
    for year, filings in list(by_year.items()):
        for accn, values in list(filings.items()):
            for tag, x in list(values.items()):
                if is_bad(Decimal(x[2])):
                    del values[tag]
                    dropped += 1
            if not values:
                del filings[accn]
        if not filings:
            del by_year[year]
    return dropped


def drop_outlying_shares(shares: dict) -> int:
    """Remove share counts more than 500x away from the company's median count."""
    counts = sorted(Decimal(x[2]) for filings in shares.values()
                    for values in filings.values() for x in values.values())
    middle = counts[len(counts) // 2] if len(counts) >= 3 else Decimal(0)
    if middle <= 0:
        return 0
    return drop_values(shares, lambda v: v > 0 and not Decimal("0.002") <= v / middle <= 500)


def drop_wider_tags(by_year: dict) -> None:
    for year, filings in list(by_year.items()):
        if not any(t not in FALLBACK_ONLY for values in filings.values() for t in values):
            continue
        for accn, values in list(filings.items()):
            for tag in FALLBACK_ONLY & values.keys():
                del values[tag]
            if not values:
                del filings[accn]


def drop_impossible_shares(shares: dict, net: dict, eps: dict) -> int:
    """Remove share counts that disagree with the same filing's net profit / EPS by 500x."""
    dropped = 0
    for year, filings in list(shares.items()):
        for accn, values in list(filings.items()):
            profit = [Decimal(x[2]) for x in net.get(year, {}).get(accn, {}).values()]
            per_share = [Decimal(x[2]) for x in eps.get(year, {}).get(accn, {}).values()]
            if not profit or not per_share or not profit[0] or not per_share[0]:
                continue
            implied = abs(profit[0] / per_share[0])
            for tag, x in list(values.items()):
                count = Decimal(x[2])
                if count and not Decimal("0.002") <= implied / count <= 500:
                    del values[tag]
                    dropped += 1
            if not values:
                del filings[accn]
        if not filings:
            del shares[year]
    return dropped


def debt_tags(payload: dict, currency: str, years: dict) -> list[str]:
    recent = dict(list(years.items())[-SNAPSHOT_YEARS:])
    covered = {kind: len(collect(payload, tags, currency, True, recent))
               for kind, tags in DEBT.items()}
    return DEBT["total" if covered["total"] > covered["noncurrent"] else "noncurrent"]


SPLIT_FACTORS = [Decimal(n) for n in (2, 3, 4, 5, 6, 7, 8, 10, 15, 20, 25, 30, 40, 50)]
SPLIT_FACTORS += [Decimal("1.5"), Decimal("1.3333333333")]  # 3-for-2; 1-for-3 bonus (Wipro)


def split_factor(old: Decimal, new: Decimal) -> Decimal | None:
    """The split ratio (new shares per old share) if two share counts look split-related."""
    if old <= 0 or new <= 0:
        return None
    ratio = new / old
    for factor in SPLIT_FACTORS:
        for candidate in (factor, 1 / factor):
            if abs(ratio / candidate - 1) <= Decimal("0.02"):
                return candidate
    return None


def eps_splits(eps_series: dict, net_series: dict) -> list[tuple]:
    """Large splits visible only in EPS: it divides by 4x or more while profit holds."""
    seen = []
    for year, rows in eps_series.items():
        profit = {r[1]: Decimal(r[3]) for r in net_series.get(year, [])}
        for before, after in pairwise(rows):
            old, new = Decimal(before[3]), Decimal(after[3])
            if old * new <= 0 or min(abs(old), abs(new)) < Decimal("0.05"):
                continue
            factor = split_factor(new, old)
            if not factor or Decimal("0.25") < factor < 4:
                continue
            if before[1] in profit and after[1] in profit and close(
                    profit[before[1]], profit[after[1]], "0.02"):
                seen.append((before[0], after[0], factor))
    return seen


def find_splits(share_series: dict, extra: list | None = None) -> list[tuple[str, str, Decimal]]:
    """(last filing date before, first filing date after, factor) for each split."""
    windows: list[list] = []
    seen = list(extra or [])
    for rows in share_series.values():
        for before, after in pairwise(rows):
            factor = split_factor(Decimal(before[3]), Decimal(after[3]))
            if factor:
                seen.append((before[0], after[0], factor))
    # Intersect the windows that describe the same event.
    for low, high, factor in sorted(seen, key=lambda s: (s[2], s[0], s[1])):
        for w in windows:
            if w[2] == factor and low < w[1] and high > w[0]:
                w[0], w[1] = max(w[0], low), min(w[1], high)
                break
        else:
            windows.append([low, high, factor])
    return sorted((w[0], w[1], w[2]) for w in windows)


def is_restated(measure: str, rows: list[tuple], splits: list) -> bool:
    values = [Decimal(r[3]) for r in rows]
    if len(set(values)) < 2:
        return False
    if measure not in ("eps_diluted", "diluted_shares") or not splits:
        return True
    latest = rows[-1]
    for row, value in zip(rows[:-1], values[:-1], strict=True):
        factor = Decimal(1)
        for low, high, f in splits:
            if row[0] <= low and latest[0] >= high:
                factor *= f
        target = values[-1]
        if measure == "diluted_shares":
            if abs(value * factor / target - 1) > Decimal("0.02"):
                return True
        else:
            # Per-share figures are rounded to the cent before and after a split.
            slack = max(Decimal("0.011"), abs(target) * Decimal("0.02"))
            if abs(value / factor - target) > slack:
                return True
    return False


def close(left: Decimal, right: Decimal, tolerance: str) -> bool:
    return abs(left - right) <= Decimal(tolerance) * max(abs(left), abs(right))


TEMP_TOTAL = "TemporaryEquityCarryingAmountIncludingPortionAttributableToNoncontrollingInterests"
NCI_EQUITY = "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"
TEMP_FALLBACKS = ("TemporaryEquityRedemptionValue",
                  "TemporaryEquityValueExcludingAdditionalPaidInCapital")


def balance_check(payload: dict, currency: str, years: dict, facts: dict) -> list[tuple]:
    """assets = liabilities + total equity (incl. NCI) + redeemable/temporary equity."""
    names = [
        "us-gaap:Assets", "us-gaap:Liabilities", f"us-gaap:{NCI_EQUITY}",
        "us-gaap:StockholdersEquity", "us-gaap:MinorityInterest", f"us-gaap:{TEMP_TOTAL}",
        "us-gaap:TemporaryEquityCarryingAmountAttributableToParent",
        "us-gaap:RedeemableNoncontrollingInterestEquityCarryingAmount",
        "ifrs-full:Assets", "ifrs-full:Liabilities", "ifrs-full:Equity",
        *(f"us-gaap:{t}" for t in TEMP_FALLBACKS),
    ]
    raw = collect(payload, names, currency, True, years)
    results = []
    for year, rows in facts.get("assets", {}).items():
        accn = rows[-1][1]
        v = {t.split(":")[1]: Decimal(x[2]) for t, x in raw.get(year, {}).get(accn, {}).items()}
        equity = v.get("Equity", v.get(NCI_EQUITY))
        if equity is None and "MinorityInterest" not in v:
            equity = v.get("StockholdersEquity")
        if "Assets" not in v or "Liabilities" not in v or equity is None:
            continue
        temp = v.get(TEMP_TOTAL)
        if temp is None:
            temp = v.get("TemporaryEquityCarryingAmountAttributableToParent", Decimal(0)) + v.get(
                "RedeemableNoncontrollingInterestEquityCarryingAmount", Decimal(0))
        if not temp:
            temp = next((v[t] for t in TEMP_FALLBACKS if t in v), Decimal(0))
        total = v["Liabilities"] + equity + temp
        results.append((year, close(v["Assets"], total, "0.005"), v["Assets"], total))
    return results


def same_filing(facts: dict, year: str, measures: tuple) -> list[Decimal] | None:
    """Values of several measures from the newest filing that reports all of them."""
    maps = [{r[1]: (r[0], r[3]) for r in facts.get(m, {}).get(year, [])} for m in measures]
    common = set(maps[0]).intersection(*maps[1:])
    if not common:
        return None
    accn = max(common, key=lambda a: (maps[0][a][0], a))
    return [Decimal(m[accn][1]) for m in maps]


def build_company(spec: tuple, raw_dir: str) -> dict | None:
    """Extract one company; None when the raw file is missing or has no annual data."""
    ticker, cik, name, sector, aliases = spec
    path = Path(raw_dir) / f"CIK{cik}.json"
    if not path.exists():
        return None
    with path.open(encoding="utf-8") as handle:
        payload = json.load(handle, parse_float=Decimal)
    return extract(payload, ticker, cik, name, sector, aliases)


def extract(payload: dict, ticker: str, cik: str, name: str, sector: str,
            aliases: tuple = ()) -> dict | None:
    currency = choose_currency(payload)
    years = find_years(payload, currency) if currency else {}
    if not years:
        return None

    facts: dict[str, dict[str, list]] = {}
    collected: dict[str, dict] = {}
    scale_errors = sign_errors = 0
    for measure in MEASURES:
        tags = OVERRIDES.get((ticker, measure))
        if tags is None:
            tags = (debt_tags(payload, currency, years) if measure == "long_term_debt"
                    else CONCEPTS[measure])
        unit = {"eps_diluted": f"{currency}/shares", "diluted_shares": "shares"}.get(
            measure, currency)
        by_year = collect(payload, tags, unit, measure in INSTANT, years)
        for year in list(by_year):
            if (ticker, measure, year) in YEAR_SKIPS:
                del by_year[year]
        if measure in NON_NEGATIVE:
            sign_errors += drop_values(by_year, lambda v: v < 0)
        if measure == "equity":
            drop_nci_equity(payload, currency, years, by_year)
        drop_wider_tags(by_year)
        if measure == "equity" and (list(years)[-1] not in by_year or not any(
                concept_entries(payload, t, currency) for t in PARENT_EQUITY)):
            by_year = including_nci_equity(payload, currency, years) or by_year
        if measure == "diluted_shares":
            scale_errors += drop_impossible_shares(
                by_year, collected.get("net_profit", {}), collected.get("eps_diluted", {}))
            scale_errors += drop_outlying_shares(by_year)
        if measure != "eps_diluted":
            scale_errors += drop_scale_errors(by_year)
        collected[measure] = by_year
        equivalent = tag_equivalence(by_year, tags)
        series = {y: select(by_year[y], tags, equivalent) for y in sorted(by_year)}
        if series:
            facts[measure] = series
    # Years that no measure reports (only reachable through a dropped tag) are removed.
    used_years = {y for series in facts.values() for y in series}
    years = {y: p for y, p in years.items() if y in used_years}

    filings = sorted({(r[0], r[1], r[2]) for s in facts.values() for rows in s.values()
                      for r in rows})
    filing_index = {accn: i for i, (_, accn, _) in enumerate(filings)}
    tags_used = sorted({r[4] for s in facts.values() for rows in s.values() for r in rows})
    tag_index = {t: i for i, t in enumerate(tags_used)}

    company = {
        "ticker": ticker, "name": name, "cik": cik, "sector": sector, "currency": currency,
        "filings": [{"accn": a, "form": f, "filed": d} for d, a, f in filings],
        "tags": tags_used,
        "years": years,
        "facts": {
            m: {y: [[filing_index[r[1]], r[3], tag_index[r[4]]] for r in rows]
                for y, rows in series.items()}
            for m, series in facts.items()
        },
    }

    splits = find_splits(facts.get("diluted_shares", {}),
                         eps_splits(facts.get("eps_diluted", {}), facts.get("net_profit", {})))
    if splits:
        company["splits"] = [{"factor": fmt(f), "before": low, "after": high}
                             for low, high, f in splits]
    discontinued = discontinued_operations(payload, currency, years, facts)
    if discontinued:
        company["discontinued"] = {
            year: {"value": value, "filing": filing_index[accn], "tag": tag}
            for year, (value, accn, tag) in discontinued.items()
        }
    restated = []
    for measure, series in facts.items():
        for year, rows in series.items():
            if is_restated(measure, rows, splits):
                first, last = Decimal(rows[0][3]), Decimal(rows[-1][3])
                base = max(abs(first), abs(last))
                pct = float(abs(last - first) / base) if base else 0.0
                restated.append((pct, ticker, measure, year, rows[0][3], rows[-1][3]))

    checks: dict[str, list] = {"balance_sheet": balance_check(payload, currency, years, facts),
                               "gross_profit": [], "eps": []}
    to_common = [f"us-gaap:NetIncomeLossAvailableToCommonStockholders{kind}"
                 for kind in ("Diluted", "Basic")]
    available = collect(payload, to_common, currency, False, years)
    for year in years:
        v = same_filing(facts, year, ("gross_profit", "revenue", "cost_of_revenue"))
        if v:
            checks["gross_profit"].append((year, close(v[0], v[1] - v[2], "0.005"),
                                           v[0], v[1] - v[2]))
        v = same_filing(facts, year, ("net_profit", "eps_diluted", "diluted_shares"))
        if v:
            product = v[1] * v[2]
            # Diluted EPS divides income available to common holders, where reported.
            rows = facts["net_profit"][year]
            shared = [r for r in rows if any(x[1] == r[1] for x in facts["eps_diluted"][year])
                      and any(x[1] == r[1] for x in facts["diluted_shares"][year])]
            common = available.get(year, {}).get(shared[-1][1], {})
            if common:
                v[0] = Decimal(common.get(to_common[0], common.get(to_common[1]))[2])
            # EPS is rounded to 0.01, which alone can exceed 2% for small EPS values.
            ok = close(v[0], product, "0.02") or abs(v[0] - product) <= abs(v[2]) * Decimal(
                "0.005")
            checks["eps"].append((year, ok, v[0], product))

    latest = list(years)[-1]
    summary = {
        "ticker": ticker, "name": name,
        "aliases": [a for a in aliases if a != ticker.lower()],
        "sector": sector, "currency": currency,
        "latestYear": latest, "latestEnd": years[latest]["end"], "firstYear": next(iter(years)),
    }
    recent = list(years)[-SNAPSHOT_YEARS:]
    snapshot = {"years": {
        y: {"end": years[y]["end"],
            "values": {m: facts[m][y][-1][3] for m in MEASURES if y in facts.get(m, {})}}
        for y in recent
    }}
    missing = [m for m in MEASURES if latest not in facts.get(m, {})
               and not (sector == FIN and m in FINANCIAL_ABSENT)]
    return {
        "company": company, "summary": summary, "snapshot": snapshot, "checks": checks,
        "restated": restated, "missing": missing, "splits": splits,
        "scale_errors": scale_errors, "sign_errors": sign_errors,
        "facts": sum(len(s) for s in facts.values()),
        "reported": sum(len(r) for s in facts.values() for r in s.values()),
    }


def drop_nci_equity(payload: dict, currency: str, years: dict, by_year: dict) -> None:
    """Equity is the parent's. A total that includes noncontrolling interests is only
    usable as a fallback when that filing shows no noncontrolling interest."""
    nci = collect(payload, ["us-gaap:MinorityInterest", "ifrs-full:NoncontrollingInterests"],
                  currency, True, years)
    for year, filings in list(by_year.items()):
        for accn, values in list(filings.items()):
            has_nci = any(Decimal(x[2]) for x in nci.get(year, {}).get(accn, {}).values())
            if has_nci:
                values.pop(f"us-gaap:{NCI_EQUITY}", None)
                values.pop("ifrs-full:Equity", None)
            if not values:
                del filings[accn]
        if not filings:
            del by_year[year]


PARENT_EQUITY = ("us-gaap:StockholdersEquity",
                 "ifrs-full:EquityAttributableToOwnersOfParent")


def including_nci_equity(payload: dict, currency: str, years: dict) -> dict:
    """Total equity including noncontrolling interests, for every year; empty when the latest
    year has none. A parent-only tag counts only in a filing that shows no such interest,
    where the two are the same figure."""
    wide = {f"us-gaap:{NCI_EQUITY}", "ifrs-full:Equity"}
    by_year = collect(payload, CONCEPTS["equity"], currency, True, years)
    nci = collect(payload, ["us-gaap:MinorityInterest", "ifrs-full:NoncontrollingInterests"],
                  currency, True, years)
    for year, filings in list(by_year.items()):
        for accn, values in list(filings.items()):
            has_nci = any(Decimal(x[2]) for x in nci.get(year, {}).get(accn, {}).values())
            if wide & values.keys():
                for tag in values.keys() - wide:
                    del values[tag]
            elif has_nci:
                del filings[accn]
        if not filings:
            del by_year[year]
    latest = by_year.get(list(years)[-1], {})
    return by_year if any(wide & values.keys() for values in latest.values()) else {}


# Parent's share first; the plain tag can include noncontrolling interests.
DISCONTINUED = ("us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTaxAttributableToReportingEntity",
                "us-gaap:IncomeLossFromDiscontinuedOperationsNetOfTax",
                "ifrs-full:ProfitLossFromDiscontinuedOperations")
CONTINUING = ("IncomeLossFromContinuingOperations", "ProfitLossFromContinuingOperations")
CONTINUING_WITH_NCI = "IncomeLossFromContinuingOperationsIncludingPortionAttributableToNoncontrollingInterest"
NCI_PROFIT = "NetIncomeLossAttributableToNoncontrollingInterest"
MATERIAL = Decimal("0.05")


def discontinued_operations(payload: dict, currency: str, years: dict, facts: dict) -> dict:
    """year -> (value, accn, tag): profit or loss from discontinued operations, from the
    filing that gives the year's latest net profit, when at least 5% of that profit. Left out
    if it disagrees with net profit less continuing operations in the same filing."""
    names = [*DISCONTINUED, f"us-gaap:{CONTINUING[0]}", f"ifrs-full:{CONTINUING[1]}",
             f"us-gaap:{CONTINUING_WITH_NCI}", f"us-gaap:{NCI_PROFIT}"]
    raw = collect(payload, names, currency, False, years)
    found = {}
    for year, rows in facts.get("net_profit", {}).items():
        accn, net = rows[-1][1], Decimal(rows[-1][3])
        values = raw.get(year, {}).get(accn, {})
        tag = next((t for t in DISCONTINUED if t in values), None)
        if tag is None:
            continue
        amount = Decimal(values[tag][2])
        if not amount or abs(amount) < MATERIAL * abs(net):
            continue
        by_name = {t.split(":")[1]: Decimal(x[2]) for t, x in values.items()}
        continuing = [by_name[n] for n in CONTINUING if n in by_name]
        if CONTINUING_WITH_NCI in by_name:
            continuing.append(by_name[CONTINUING_WITH_NCI] - by_name.get(NCI_PROFIT, 0))
        slack = Decimal("0.02") * max(abs(net), abs(amount))
        if continuing and all(abs(net - c - amount) > slack for c in continuing):
            continue
        found[year] = (values[tag][2], accn, tag)
    return found


def assemble(results: list[dict]) -> tuple[dict, dict]:
    totals = []
    labels = {"balance_sheet": "Assets = liabilities + equity",
              "gross_profit": "Gross profit = revenue - cost of revenue",
              "eps": "Diluted EPS x diluted shares = profit to common holders (within 2%)"}
    for key, label in labels.items():
        rows = [row for r in results for row in r["checks"][key]]
        totals.append({"name": label, "passed": sum(row[1] for row in rows), "total": len(rows)})
    index = {
        "generatedFrom": "SEC EDGAR companyfacts",
        "dataThrough": max(f["filed"] for r in results for f in r["company"]["filings"]),
        "companies": [r["summary"] for r in results],
        "stats": {
            "companies": len(results),
            "facts": sum(r["facts"] for r in results),
            "reportedValues": sum(r["reported"] for r in results),
            "filings": sum(len(r["company"]["filings"]) for r in results),
            "restatedFacts": sum(len(r["restated"]) for r in results),
            "checks": totals,
        },
    }
    snapshot = {"companies": {r["summary"]["ticker"]: r["snapshot"] for r in results}}
    return index, snapshot


def write_json(path: Path, data: dict) -> None:
    text = json.dumps(data, separators=(",", ":"), ensure_ascii=False)
    path.write_text(text, encoding="utf-8", newline="\n")


def report(results: list[dict], index: dict) -> None:
    print("\n=== Latest year: missing measures ===")
    for r in results:
        s = r["summary"]
        print(f"{s['ticker']:6}{s['currency']} {s['firstYear']}-{s['latestYear']} "
              f"(ends {s['latestEnd']}): {', '.join(r['missing']) or '-'}")
    print("\n=== Scale-error values left out ===")
    print({r["summary"]["ticker"]: r["scale_errors"] for r in results if r["scale_errors"]})
    print("\n=== Negative values left out ===")
    print({r["summary"]["ticker"]: r["sign_errors"] for r in results if r["sign_errors"]})
    print("\n=== Splits detected ===")
    for r in results:
        if r["splits"]:
            print(r["summary"]["ticker"], [(low, high, f"{f:.4g}") for low, high, f in r["splits"]])
    print("\n=== Largest restatements (first filed -> latest) ===")
    everything = sorted((x for r in results for x in r["restated"]), reverse=True)
    for pct, ticker, measure, year, first, last in everything[:40]:
        print(f"{ticker:6}{measure:22}{year}  {first} -> {last} ({pct:.0%})")
    print("\n=== Failed checks ===")
    for r in results:
        for key, rows in r["checks"].items():
            bad = [row for row in rows if not row[1]]
            if bad:
                print(f"{r['summary']['ticker']:6}{key}: " + "; ".join(
                    f"{y} {a:f} vs {b:f}" for y, _, a, b in bad))
    print("\n=== Stats ===")
    print(json.dumps(index["stats"]))


def main() -> None:
    parser = argparse.ArgumentParser(description="Build web/public/data from SEC companyfacts.")
    parser.add_argument("--raw-dir", type=Path, default=ROOT / "data" / "raw" / "sec_edgar")
    parser.add_argument("--out-dir", type=Path, default=ROOT / "web" / "public" / "data")
    parser.add_argument("--jobs", type=int, default=6, help="Worker processes (max 6).")
    args = parser.parse_args()

    jobs = max(1, min(6, args.jobs))
    work = [(spec, str(args.raw_dir)) for spec in COMPANIES]
    if jobs == 1:
        built = [build_company(*item) for item in work]
    else:
        with Pool(jobs) as pool:
            built = pool.starmap(build_company, work, chunksize=1)
    for spec, result in zip(COMPANIES, built, strict=True):
        if result is None:
            print(f"skipped {spec[0]}: no annual data", file=sys.stderr)
    results = sorted((r for r in built if r), key=lambda r: r["summary"]["ticker"])
    if not results:
        sys.exit(f"no company data found in {args.raw_dir}")

    index, snapshot = assemble(results)
    companies_dir = args.out_dir / "companies"
    companies_dir.mkdir(parents=True, exist_ok=True)
    wanted = {f"{r['summary']['ticker']}.json" for r in results}
    for stale in companies_dir.glob("*.json"):
        if stale.name not in wanted:
            stale.unlink()
    for r in results:
        write_json(companies_dir / f"{r['summary']['ticker']}.json", r["company"])
    write_json(args.out_dir / "snapshot.json", snapshot)
    write_json(args.out_dir / "index.json", index)
    report(results, index)


if __name__ == "__main__":
    main()
