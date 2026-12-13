"""Tests for deterministic Decimal financial calculators."""

from __future__ import annotations

from decimal import Decimal

from app.calculators.financial import (
    calc_cagr_pct,
    calc_debt_to_equity,
    calc_margin_pct,
    calc_percentage_difference,
    calc_revenue_growth_pct,
    calc_yoy_change,
)
from app.schemas.documents import FinancialFact, ReportingBasis


def _fact(
    val: str,
    fy: str = "FY2025",
    metric: str = "revenue",
    currency: str = "INR",
    scale_unit: str = "crore",
    basis: ReportingBasis = ReportingBasis.CONSOLIDATED,
    company: str = "TCS",
) -> FinancialFact:
    return FinancialFact(
        fact_id=f"{company}_{fy}_{metric}",
        document_id=f"{company}_{fy}",
        company=company,
        fiscal_year=fy,
        metric=metric,
        value=Decimal(val),
        currency=currency,
        scale_unit=scale_unit,
        reporting_basis=basis,
        evidence_id=f"{company}_{fy}:p0:tbl0",
        pdf_page_index=0,
    )


def test_revenue_growth_and_scale_normalization():
    # 100 crore == 10,000 lakh -> exact 20% growth to 120 crore
    prev = _fact("10000", fy="FY2024", scale_unit="lakh")
    curr = _fact("120", fy="FY2025", scale_unit="crore")
    trace = calc_revenue_growth_pct(prev, curr)
    assert trace.comparable is True
    assert trace.result == "20.00"
    assert trace.unit == "%"


def test_currency_and_basis_mismatch_rejected():
    inr = _fact("100", currency="INR")
    usd = _fact("100", currency="USD")
    t_curr = calc_revenue_growth_pct(inr, usd)
    assert t_curr.comparable is False
    assert "Currency mismatch" in (t_curr.error or "")

    cons = _fact("100", basis=ReportingBasis.CONSOLIDATED)
    std = _fact("120", basis=ReportingBasis.STANDALONE)
    t_basis = calc_revenue_growth_pct(cons, std)
    assert t_basis.comparable is False
    assert "Reporting basis mismatch" in (t_basis.error or "")


def test_margin_dte_yoy_pct_diff_cagr_and_zero_denom():
    rev = _fact("200", metric="revenue")
    op = _fact("50", metric="operating_profit")
    assert calc_margin_pct(op, rev, "operating_margin_pct").result == "25.00"

    debt = _fact("25", metric="debt")
    eq = _fact("100", metric="equity")
    assert calc_debt_to_equity(debt, eq).result == "0.2500"

    zero_eq = _fact("0", metric="equity")
    assert calc_debt_to_equity(debt, zero_eq).comparable is False

    prev = _fact("100", fy="FY2023")
    curr = _fact("121", fy="FY2025")
    assert calc_yoy_change(prev, curr).result == "210000000.00"
    assert calc_cagr_pct(prev, curr, periods=2).result == "10.00"
    assert calc_percentage_difference(_fact("100"), _fact("150")).result == "40.00"
