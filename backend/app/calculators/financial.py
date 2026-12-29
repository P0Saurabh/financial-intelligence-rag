"""Deterministic Python `Decimal` financial calculators.

Strict rules:
1. LLM selects tools; Python `Decimal` computes every number.
2. Never silently convert currencies (INR vs USD -> noncomparable error).
3. Never silently mix reporting bases (consolidated vs standalone -> error).
4. Normalize scale units within the same currency (unit/thousand/lakh/million/crore).
5. Explicitly detect zero denominators and return structured CalculationTrace.
"""

from __future__ import annotations

from decimal import ROUND_HALF_UP, Decimal, InvalidOperation

from app.schemas.documents import (
    CalculationOperand,
    CalculationTrace,
    FinancialFact,
)

# Exact scale multipliers to base currency unit
SCALE_MULTIPLIERS: dict[str, Decimal] = {
    "unit": Decimal(1),
    "units": Decimal(1),
    "thousand": Decimal(1000),
    "thousands": Decimal(1000),
    "lakh": Decimal(100000),
    "lakhs": Decimal(100000),
    "million": Decimal(1000000),
    "millions": Decimal(1000000),
    "crore": Decimal(10000000),
    "crores": Decimal(10000000),
    "billion": Decimal(1000000000),
    "billions": Decimal(1000000000),
}


def normalize_to_base_unit(fact: FinancialFact) -> tuple[Decimal, str]:
    """Convert a fact's value to base currency units (e.g., INR or USD)."""
    scale_key = fact.scale_unit.strip().lower()
    if scale_key not in SCALE_MULTIPLIERS:
        raise ValueError(f"Unsupported scale unit: '{fact.scale_unit}'.")
    return fact.value * SCALE_MULTIPLIERS[scale_key], f"{fact.currency.upper()} (base)"


def _quantize(value: Decimal, places: str = "0.01") -> str:
    return str(value.quantize(Decimal(places), rounding=ROUND_HALF_UP))


def _check_comparability(a: FinancialFact, b: FinancialFact) -> str | None:
    if not a.value.is_finite() or not b.value.is_finite():
        return "Non-finite financial value."
    if a.scale_unit.lower() not in SCALE_MULTIPLIERS or b.scale_unit.lower() not in SCALE_MULTIPLIERS:
        return "Unsupported scale unit."
    if a.currency.upper() != b.currency.upper():
        return (
            f"Currency mismatch ({a.currency} vs {b.currency}); "
            "silent currency conversion is prohibited."
        )
    if a.reporting_basis != b.reporting_basis:
        return (
            f"Reporting basis mismatch ({a.reporting_basis.value} vs "
            f"{b.reporting_basis.value})."
        )
    return None


def _to_operand(name: str, fact: FinancialFact, normalized: Decimal, norm_unit: str) -> CalculationOperand:
    return CalculationOperand(
        name=name,
        value=str(normalized),
        raw_value=str(fact.value),
        currency=fact.currency.upper(),
        scale_unit=fact.scale_unit,
        normalized_unit=norm_unit,
        company=fact.company,
        fiscal_year=fact.fiscal_year,
        reporting_basis=fact.reporting_basis,
        evidence_id=fact.evidence_id,
    )


def calc_yoy_change(previous: FinancialFact, current: FinancialFact) -> CalculationTrace:
    """Absolute YoY change = current - previous (normalized to base currency unit)."""
    error = _check_comparability(previous, current)
    if error:
        return CalculationTrace(
            formula_name="yoy_change",
            expression="current - previous",
            unit=current.currency.upper(),
            error=error,
            comparable=False,
        )
    prev_val, unit = normalize_to_base_unit(previous)
    curr_val, _ = normalize_to_base_unit(current)
    diff = curr_val - prev_val
    return CalculationTrace(
        formula_name="yoy_change",
        expression="current - previous",
        result=_quantize(diff),
        unit=unit,
        operands=[
            _to_operand("previous", previous, prev_val, unit),
            _to_operand("current", current, curr_val, unit),
        ],
    )


def calc_revenue_growth_pct(previous: FinancialFact, current: FinancialFact) -> CalculationTrace:
    """Revenue growth (%) = ((current - previous) / previous) * 100."""
    error = _check_comparability(previous, current)
    if error:
        return CalculationTrace(
            formula_name="revenue_growth_pct",
            expression="((current - previous) / previous) * 100",
            unit="%",
            error=error,
            comparable=False,
        )
    prev_val, unit = normalize_to_base_unit(previous)
    curr_val, _ = normalize_to_base_unit(current)
    if prev_val == 0:
        return CalculationTrace(
            formula_name="revenue_growth_pct",
            expression="((current - previous) / previous) * 100",
            unit="%",
            operands=[
                _to_operand("previous", previous, prev_val, unit),
                _to_operand("current", current, curr_val, unit),
            ],
            error="Zero denominator: previous revenue is 0.",
            comparable=False,
        )
    growth = ((curr_val - prev_val) / prev_val) * Decimal(100)
    return CalculationTrace(
        formula_name="revenue_growth_pct",
        expression="((current - previous) / previous) * 100",
        result=_quantize(growth),
        unit="%",
        operands=[
            _to_operand("previous", previous, prev_val, unit),
            _to_operand("current", current, curr_val, unit),
        ],
    )


def calc_margin_pct(profit: FinancialFact, revenue: FinancialFact, label: str = "margin_pct") -> CalculationTrace:
    """Margin (%) = (profit / revenue) * 100."""
    error = _check_comparability(profit, revenue)
    if error:
        return CalculationTrace(
            formula_name=label,
            expression="(profit / revenue) * 100",
            unit="%",
            error=error,
            comparable=False,
        )
    profit_val, unit = normalize_to_base_unit(profit)
    rev_val, _ = normalize_to_base_unit(revenue)
    if rev_val == 0:
        return CalculationTrace(
            formula_name=label,
            expression="(profit / revenue) * 100",
            unit="%",
            operands=[
                _to_operand("profit", profit, profit_val, unit),
                _to_operand("revenue", revenue, rev_val, unit),
            ],
            error="Zero denominator: revenue is 0.",
            comparable=False,
        )
    margin = (profit_val / rev_val) * Decimal(100)
    return CalculationTrace(
        formula_name=label,
        expression="(profit / revenue) * 100",
        result=_quantize(margin),
        unit="%",
        operands=[
            _to_operand("profit", profit, profit_val, unit),
            _to_operand("revenue", revenue, rev_val, unit),
        ],
    )


def calc_debt_to_equity(debt: FinancialFact, equity: FinancialFact) -> CalculationTrace:
    """Debt-to-Equity ratio = total_debt / total_equity."""
    error = _check_comparability(debt, equity)
    if error:
        return CalculationTrace(
            formula_name="debt_to_equity",
            expression="total_debt / total_equity",
            unit="ratio",
            error=error,
            comparable=False,
        )
    debt_val, unit = normalize_to_base_unit(debt)
    eq_val, _ = normalize_to_base_unit(equity)
    if eq_val == 0:
        return CalculationTrace(
            formula_name="debt_to_equity",
            expression="total_debt / total_equity",
            unit="ratio",
            operands=[
                _to_operand("total_debt", debt, debt_val, unit),
                _to_operand("total_equity", equity, eq_val, unit),
            ],
            error="Zero denominator: total equity is 0.",
            comparable=False,
        )
    if eq_val < 0:
        return CalculationTrace(
            formula_name="debt_to_equity",
            expression="total_debt / total_equity",
            unit="ratio",
            operands=[
                _to_operand("total_debt", debt, debt_val, unit),
                _to_operand("total_equity", equity, eq_val, unit),
            ],
            error="Total equity is negative, so the ratio has no meaning.",
            comparable=False,
        )
    ratio = debt_val / eq_val
    return CalculationTrace(
        formula_name="debt_to_equity",
        expression="total_debt / total_equity",
        result=_quantize(ratio, "0.0001"),
        unit="ratio",
        operands=[
            _to_operand("total_debt", debt, debt_val, unit),
            _to_operand("total_equity", equity, eq_val, unit),
        ],
    )


def calc_percentage_difference(a: FinancialFact, b: FinancialFact) -> CalculationTrace:
    """Percentage difference (%) = (|a - b| / ((|a| + |b|) / 2)) * 100."""
    error = _check_comparability(a, b)
    if error:
        return CalculationTrace(
            formula_name="percentage_difference",
            expression="(|a - b| / ((|a| + |b|) / 2)) * 100",
            unit="%",
            error=error,
            comparable=False,
        )
    a_val, unit = normalize_to_base_unit(a)
    b_val, _ = normalize_to_base_unit(b)
    avg = (abs(a_val) + abs(b_val)) / Decimal(2)
    if avg == 0:
        return CalculationTrace(
            formula_name="percentage_difference",
            expression="(|a - b| / ((|a| + |b|) / 2)) * 100",
            unit="%",
            error="Zero denominator: average magnitude is 0.",
            comparable=False,
        )
    pct_diff = (abs(a_val - b_val) / avg) * Decimal(100)
    return CalculationTrace(
        formula_name="percentage_difference",
        expression="(|a - b| / ((|a| + |b|) / 2)) * 100",
        result=_quantize(pct_diff),
        unit="%",
        operands=[
            _to_operand("a", a, a_val, unit),
            _to_operand("b", b, b_val, unit),
        ],
    )


def calc_cagr_pct(start: FinancialFact, end: FinancialFact, periods: int) -> CalculationTrace:
    """CAGR (%) = ((end / start) ** (1 / periods) - 1) * 100."""
    if periods <= 0:
        return CalculationTrace(
            formula_name="cagr_pct",
            expression="((end / start) ** (1 / periods) - 1) * 100",
            unit="%",
            error="periods must be a positive integer.",
            comparable=False,
        )
    error = _check_comparability(start, end)
    if error:
        return CalculationTrace(
            formula_name="cagr_pct",
            expression="((end / start) ** (1 / periods) - 1) * 100",
            unit="%",
            error=error,
            comparable=False,
        )
    start_val, unit = normalize_to_base_unit(start)
    end_val, _ = normalize_to_base_unit(end)
    if start_val <= 0 or end_val < 0:
        return CalculationTrace(
            formula_name="cagr_pct",
            expression="((end / start) ** (1 / periods) - 1) * 100",
            unit="%",
            operands=[
                _to_operand("start", start, start_val, unit),
                _to_operand("end", end, end_val, unit),
            ],
            error="CAGR requires positive start value and non-negative end value.",
            comparable=False,
        )
    try:
        exponent = Decimal(1) / Decimal(str(periods))
        ratio = end_val / start_val
        cagr = ((ratio ** exponent) - Decimal(1)) * Decimal(100)
    except (InvalidOperation, ZeroDivisionError, OverflowError) as exc:
        return CalculationTrace(
            formula_name="cagr_pct",
            expression="((end / start) ** (1 / periods) - 1) * 100",
            unit="%",
            error=f"Calculation failed: {exc}",
            comparable=False,
        )
    return CalculationTrace(
        formula_name="cagr_pct",
        expression="((end / start) ** (1 / periods) - 1) * 100",
        result=_quantize(cagr),
        unit="%",
        operands=[
            _to_operand("start", start, start_val, unit),
            _to_operand("end", end, end_val, unit),
        ],
    )
