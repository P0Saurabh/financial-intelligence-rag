"""A verified figure is only given when the metric, period and company were all understood."""

from decimal import Decimal

import pytest
from app.agents.workflow import ResearchWorkflow
from app.ingestion.store import MetadataStore
from app.reasoning.classifier import classify_and_plan, normalize_query_text
from app.reasoning.companies import CompanyIndex
from app.reasoning.question import normalize_fiscal_year, read_period, read_request
from app.schemas.documents import (
    ChunkEvidence,
    DocumentMetadata,
    FinancialFact,
    ReportingBasis,
    ResearchQueryRequest,
)

BASIS = ReportingBasis.CONSOLIDATED
COMPANIES = [
    ("TCS", "TCS", "INR"),
    ("Apple", "AAPL", "USD"),
    ("Netflix", "NFLX", "USD"),
    ("Costco", "COST", "USD"),
    ("ServiceNow", "NOW", "USD"),
]


def add_company(store, company, ticker, currency="USD", years=range(2022, 2027), **override):
    for n, year in enumerate(years):
        label = f"FY{year}"
        doc_id = f"{company}-{label}".replace(" ", "_")
        values = {
            "revenue": 1000 + 100 * n,
            "net_profit": 100 + 10 * n,
            "operating_profit": 300 + 20 * n,
            "debt": 50 + n,
            "equity": 500 + 50 * n,
        } | override
        doc = DocumentMetadata(
            document_id=doc_id, company=company, ticker=ticker, fiscal_year=label,
            reporting_basis=BASIS, currency=currency, scale_unit="million",
            filename="report.pdf", sha256_checksum=doc_id,
        )
        shared = {
            "document_id": doc_id, "company": company, "fiscal_year": label,
            "reporting_basis": BASIS, "currency": currency, "scale_unit": "million",
            "pdf_page_index": 0,
        }
        chunks = [
            ChunkEvidence(evidence_id=f"{doc_id}:{m}", text=f"{company} {label} {m} = {v}. Risks and strategy are described here.",
                          **shared)
            for m, v in values.items()
        ]
        facts = [
            FinancialFact(fact_id=f"{doc_id}:{m}:f", evidence_id=f"{doc_id}:{m}", metric=m,
                          value=Decimal(v), **shared)
            for m, v in values.items()
        ]
        store.ingest_atomic(doc, chunks, facts)


@pytest.fixture(scope="module")
def ask(tmp_path_factory):
    store = MetadataStore(tmp_path_factory.mktemp("q") / "q.db")
    for company, ticker, currency in COMPANIES:
        add_company(store, company, ticker, currency)
    workflow = ResearchWorkflow(store)
    return lambda question, **kw: workflow.run(ResearchQueryRequest(question=question, **kw))


def results(response):
    return [(c.formula_name, c.result) for c in response.calculations]


def facts(response):
    return [(f.company, f.fiscal_year, f.metric) for f in response.facts]


@pytest.mark.parametrize(
    ("question", "unread"),
    [
        ("TCS return on equity FY2026", "return"),
        ("TCS net debt FY2026", "net"),
        ("Apple deferred revenue FY2026", "deferred"),
        ("Apple equity compensation FY2026", "compensation"),
        ("Apple cost of revenue FY2026", "cost"),
        ("TCS revenue per employee FY2026", "per"),
        ("TCS unconsolidated revenue FY2026", "unconsolidated"),
        ("TCS foreign exchange revenue FY2026", "exchange"),
        ("TCS revenue quality FY2026", "quality"),
        ("TCS revenue FY24 and 25", "25"),
        ("Compare TCS and Accenture revenue FY2026", "Accenture"),
        ("Which had higher revenue in FY2026, Apple or Samsung?", "Samsung"),
        ("What was the cost of sales at Zomato in FY2026?", "Zomato"),
        ("What is Zoom's revenue now?", "Zoom"),
        ("Lockheed Martin revenue FY2026", "Martin"),
        ("TCS income and debt in FY2026", "income"),
        ("TCS 3-year revenue CAGR", "3"),
    ],
)
def test_unread_words_are_named_and_no_figure_is_given(ask, question, unread):
    r = ask(question)
    assert r.abstained
    assert f"'{unread}'" in r.answer
    assert not r.facts


@pytest.mark.parametrize("question", ["TCS revenue Q1 FY2026", "TCS revenue Q3FY24", "TCS quarterly revenue",
                                      "TCS revenue 1H25", "TCS revenue FY2026Q2"])
def test_part_years_are_declined(ask, question):
    r = ask(question)
    assert r.abstained
    assert "full fiscal years" in r.answer


@pytest.mark.parametrize(
    ("question", "expected"),
    [
        ("Netflix operating margin FY2026", [("operating_margin_pct", "27.14")]),
        ("Netflix net margin FY2026", [("net_margin_pct", "10.00")]),
        ("Apple operating margin on net sales FY2026", [("operating_margin_pct", "27.14")]),
        ("TCS net and operating margins FY2026",
         [("net_margin_pct", "10.00"), ("operating_margin_pct", "27.14")]),
        ("What was TCS revenue growth?", [("revenue_growth_pct", "7.69")]),
        ("TCS revenue growth FY2023 to 2026", [("revenue_growth_pct", "27.27")]),
        ("TCS revenue growth between FY2023 and FY2026", [("revenue_growth_pct", "27.27")]),
        ("TCS revenue growth FY2024, FY2025 and FY2026",
         [("revenue_growth_pct", "8.33"), ("revenue_growth_pct", "7.69")]),
        ("TCS revenue CAGR FY2022-2026", [("cagr_pct", "8.78")]),
        ("TCS revenue CAGR", [("cagr_pct", "8.78")]),
        ("TCS revenue CAGR over the last 4 years", [("cagr_pct", "8.78")]),
        ("TCS revenue growth over the last 3 years", [("revenue_growth_pct", "27.27")]),
        ("TCS revenue growth since 2023", [("revenue_growth_pct", "27.27")]),
        ("TCS percentage change in revenue FY2026", [("revenue_growth_pct", "7.69")]),
        ("How much did TCS revenue grow in FY2026?", [("revenue_growth_pct", "7.69")]),
        ("TCS YoY revenue growth for FY2025", [("revenue_growth_pct", "8.33")]),
        ("TCS revenue YoY FY2026", [("yoy_change", "100000000.00")]),
        ("TCS revnue growht FY2026", [("revenue_growth_pct", "7.69")]),
        ("What was TCS revenue growth and operating margin?",
         [("revenue_growth_pct", "7.69"), ("operating_margin_pct", "27.14")]),
        ("Difference in revenue between Apple and Netflix FY2026", [("percentage_difference", "0.00")]),
        ("TCS debt to equity ratio FY2026", [("debt_to_equity", "0.0771")]),
        ("Compare Apple and Netflix net profit margin in FY2026",
         [("net_margin_pct", "10.00"), ("net_margin_pct", "10.00")]),
    ],
)
def test_calculations_match_the_question(ask, question, expected):
    r = ask(question)
    assert not r.abstained, r.answer
    assert results(r) == expected


@pytest.mark.parametrize(
    ("question", "years"),
    [
        ("TCS revenue FY2025-26", ["FY2026"]),
        ("TCS revenue in 2025-26", ["FY2026"]),
        ("TCS revenue FY'24", ["FY2024"]),
        ("TCS revenue in fiscal 24", ["FY2024"]),
        ("TCS revenue for financial year 2024", ["FY2024"]),
        ("TCS revenue FY2024 and 2025", ["FY2024", "FY2025"]),
        ("TCS revenue from FY2023 to FY2025", ["FY2023", "FY2024", "FY2025"]),
        ("Show the TCS revenue trend", ["FY2022", "FY2023", "FY2024", "FY2025", "FY2026"]),
        ("What is the most recent TCS revenue?", ["FY2026"]),
        ("TCS revenue over the last 3 years", ["FY2024", "FY2025", "FY2026"]),
        ("TCS revenue in the past two fiscal years", ["FY2025", "FY2026"]),
        ("TCS revenue since 2024", ["FY2024", "FY2025", "FY2026"]),
        ("TCS revenue since FY25", ["FY2025", "FY2026"]),
    ],
)
def test_years_match_the_question(ask, question, years):
    r = ask(question)
    assert not r.abstained, r.answer
    assert [f.fiscal_year for f in r.facts] == years


def test_spans_that_are_not_fully_on_record_give_no_figure(ask):
    for question in ("TCS revenue over the last 9 years", "TCS revenue since 2030", "TCS revenue since 2015"):
        r = ask(question)
        assert r.abstained, question
        assert any("Unverified or missing" in w for w in r.warnings), question
    assert ask("TCS revenue over the last 3 years", fiscal_years=["FY2026"]).abstained
    assert ask("TCS revenue in FY2023 and the last 2 years").abstained


@pytest.mark.parametrize("question", ["TCS revenue forecast for next year", "What will TCS revenue be in FY2028?"])
def test_forecasts_are_declined_plainly(ask, question):
    r = ask(question)
    assert r.abstained
    assert "No forecasts" in r.answer


def test_an_indian_fiscal_year_is_explained(ask):
    assert ask("TCS revenue FY2025-26").warnings == ["FY2025-26 was read as FY2026."]


def test_multi_year_growth_is_labelled(ask):
    assert "not a yearly rate" in ask("TCS revenue growth FY2023 to FY2026").warnings[0]


def test_facts_list_every_figure_used(ask):
    r = ask("What was TCS revenue growth and operating margin?")
    assert facts(r) == [
        ("TCS", "FY2025", "revenue"),
        ("TCS", "FY2026", "revenue"),
        ("TCS", "FY2026", "operating_profit"),
    ]
    assert facts(ask("TCS revenue and net profit FY2026")) == [
        ("TCS", "FY2026", "revenue"),
        ("TCS", "FY2026", "net_profit"),
    ]


def test_part_of_a_question_is_never_dropped(ask):
    for question in ("Change in TCS operating margin FY2026", "TCS operating margin growth and revenue FY2026",
                     "TCS revenue and profit FY2026", "TCS revenue and gross margin FY2026"):
        assert ask(question).abstained, question


def test_filters_that_contradict_the_question_are_declined(ask):
    assert "Apple" in ask("Apple revenue FY2026", companies=["TCS"]).answer
    assert "FY2024" in ask("TCS revenue FY24", fiscal_years=["FY2026"]).answer
    r = ask("revenue", companies=["AAPL"], fiscal_years=["2025-26"])
    assert facts(r) == [("Apple", "FY2026", "revenue")]


def test_currency_is_never_converted(ask):
    r = ask("TCS revenue in USD FY2026")
    assert r.abstained
    assert any("not in USD" in w for w in r.warnings)
    assert not ask("Apple revenue in US dollars FY2026").abstained


def test_ranking_follows_the_question(tmp_path):
    store = MetadataStore(tmp_path / "rank.db")
    add_company(store, "Apple", "AAPL", years=[2026], revenue=900)
    add_company(store, "Netflix", "NFLX", years=[2026], revenue=400)
    workflow = ResearchWorkflow(store)
    low = workflow.run(ResearchQueryRequest(question="Which had the lowest revenue in FY2026, Apple or Netflix?"))
    high = workflow.run(ResearchQueryRequest(question="Which had the highest revenue in FY2026, Apple or Netflix?"))
    assert "Lowest verified value: Netflix" in low.answer
    assert "Highest verified value: Apple" in high.answer


def test_negative_equity_has_no_ratio(tmp_path):
    store = MetadataStore(tmp_path / "neg.db")
    add_company(store, "NegCo", "NEG", years=[2026], equity=-20)
    r = ResearchWorkflow(store).run(ResearchQueryRequest(question="NegCo debt to equity FY2026"))
    assert r.abstained
    assert "negative" in " ".join(r.warnings)


@pytest.mark.parametrize("question", ["What are the main risks TCS faces?", "Summarise the TCS strategy",
                                      "What risks could affect TCS revenue growth?"])
def test_qualitative_questions_still_return_passages(ask, question):
    r = ask(question)
    assert r.citations
    assert r.retrieved_evidence_ids


def test_only_misspellings_are_corrected():
    for text in ("What are the main risks TCS faces?", "asset quality and liquidity", "foreign exchange",
                 "unconsolidated operations", "Lockheed Martin charges", "investment in statements"):
        assert normalize_query_text(text) == text
    assert normalize_query_text("revnue margn of infosis comapny") == "revenue margin of infosys company"


def test_investing_by_a_company_is_not_advice():
    assert classify_and_plan("How much did Apple invest in research?").intent.value != "unsupported"
    for text in ("Should I invest in TCS?", "Is it safe to invest in Apple?", "Invest in TCS now?"):
        assert classify_and_plan(text).intent.value == "unsupported"


def doc(company, ticker=""):
    return DocumentMetadata(document_id=company, company=company, ticker=ticker, fiscal_year="FY2026",
                            filename="x.pdf", sha256_checksum=company)


def test_company_names_resolve_to_the_library():
    index = CompanyIndex([doc("Tata Consultancy Services", "TCS"), doc("Infosys Limited"),
                          doc("Meta Platforms", "META"), doc("Johnson & Johnson", "JNJ"), doc("Costco", "COST")])
    assert index.resolve("tcs") == "Tata Consultancy Services"
    assert index.resolve("INFY") == "Infosys Limited"
    assert index.find("Compare TCS with Infosys")[0] == ["Tata Consultancy Services", "Infosys Limited"]
    assert index.find("Meta and Johnson and Johnson")[0] == ["Meta Platforms", "Johnson & Johnson"]
    assert index.find("the cost of sales")[0] == []
    assert index.find("COST revenue in FY2026")[0] == ["Costco"]
    assert index.find("COST OF SALES")[0] == []


def test_period_and_request_reading():
    assert normalize_fiscal_year("fy26") == "FY2026"
    assert normalize_fiscal_year("2026") == "FY2026"
    assert normalize_fiscal_year("nonsense") == "NONSENSE"
    assert read_period("10-K for 2022-2026")[0].years == [f"FY{y}" for y in range(2022, 2027)]
    assert read_request("revenue in the 10-K income statement").unread == []


def test_a_decline_says_what_is_missing(ask, tmp_path):
    def reason(question):
        r = ask(question)
        assert r.abstained, question
        return r.answer.splitlines()[0]

    assert reason("TCS revenue FY2031") == "The library has no TCS filing for FY2031. It covers FY2022 to FY2026."
    assert reason("Infosys revenue FY2026") == "The library has no filings for Infosys."
    assert reason("TCS net profit growth FY2026").startswith("A growth rate is calculated for revenue only.")
    assert "different currencies (TCS in INR and Apple in USD)" in reason("Compare TCS and Apple revenue FY2026")
    assert "The library covers" in reason("Boeing revenue FY2026")

    store = MetadataStore(tmp_path / "waiting.db")
    add_company(store, "TCS", "TCS", "INR")
    with store._connect() as conn:
        conn.execute("UPDATE financial_facts SET notes = 'regex_extracted' WHERE fact_id = 'TCS-FY2026:revenue:f'")
    waiting = ResearchWorkflow(store).run(ResearchQueryRequest(question="TCS revenue FY2026"))
    assert "nobody has checked it yet" in waiting.answer

    add_company(store, "Apple", "AAPL")
    with store._connect() as conn:
        conn.execute("DELETE FROM financial_facts WHERE metric IN ('debt', 'equity') AND company = 'Apple'")
    ratio = ResearchWorkflow(store).run(ResearchQueryRequest(question="Apple debt to equity FY2026"))
    assert ratio.answer == "Apple consolidated debt and equity for FY2026 are not on record."


def test_a_decline_without_a_year_looks_at_every_year(tmp_path):
    store = MetadataStore(tmp_path / "waiting.db")
    add_company(store, "TCS", "TCS", "INR", years=range(2024, 2027))
    with store._connect() as conn:
        conn.execute("UPDATE financial_facts SET notes = 'regex_extracted' WHERE metric = 'net_profit'")
    for question in ("TCS net profit", "TCS net profit change", "Did TCS net profit fall?"):
        r = ResearchWorkflow(store).run(ResearchQueryRequest(question=question))
        assert r.abstained
        assert "FY2024 to FY2026 was read from the filing, but nobody has checked it yet" in r.answer, question
        assert "not on record" not in r.answer and "no earlier" not in r.answer, question


def test_everyday_indian_wording_is_read(ask):
    assert "In lakh crore: TCS FY2026 revenue is INR 0.0014 lakh crore." in ask("TCS revenue FY2026 in lakh crore").warnings
    assert not ask("TCS turnover FY2026").abstained
    assert "Name one, such as FY2026" in ask("TCS revenue last year").answer
    assert ask("TCS revenue for the latest year").abstained is False


def test_total_is_not_read_as_a_sum(ask):
    r = ask("Total revenue of Apple and Costco FY2026")
    assert "not added across companies" in " ".join(r.warnings)
    assert not ask("Total revenue of Apple FY2026").warnings


def test_an_amount_is_also_given_in_the_unit_asked_for(ask):
    change = ask("TCS operating profit change FY2026 in crore").warnings
    assert "In crore: TCS change to FY2026 is INR 2 crore." in change
    assert ask("TCS revenue FY2026 in crore").warnings == ["In crore: TCS FY2026 revenue is INR 140 crore."]
    assert ask("TCS revenue FY2026 in lakh").warnings == ["In lakh: TCS FY2026 revenue is INR 14,000 lakh."]
    assert ask("TCS revenue FY2026 in million").warnings == []
