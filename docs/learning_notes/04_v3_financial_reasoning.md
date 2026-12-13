# Learning Note 04 — V3 Financial Reasoning & Decimal Calculators

## 1. Architecture & Data Flow
`User question` → `classify_and_plan` (intent + entities + bounded subqueries) → `section/table-aware chunks` + `structured FinancialFacts` → `allowlisted Decimal calculators` → `CalculationTrace`.

## 2. Why It Exists
LLMs predict digits rather than executing exact arithmetic, and floating-point math introduces binary rounding bugs (`0.1 + 0.2 != 0.3`). Separating *tool selection* from *exact Decimal computation* eliminates arithmetic hallucination.

## 3. Core Rules
- Normalize scale units inside the same currency (`unit`, `thousand`, `lakh`, `million`, `crore`, `billion`).
- **Reject** currency mismatches (`INR` vs `USD`) — never silently convert.
- **Reject** reporting basis mismatches (`consolidated` vs `standalone`).
- **Reject** zero denominators with explicit error messages.

## 4. Key Files & Functions
- `backend/app/chunking/chunker.py`: `chunk_section_and_table_aware`
- `backend/app/reasoning/classifier.py`: `classify_and_plan`, `normalize_fy`
- `backend/app/calculators/financial.py`: `calc_yoy_change`, `calc_revenue_growth_pct`, `calc_margin_pct`, `calc_debt_to_equity`, `calc_percentage_difference`, `calc_cagr_pct`

## 5. 5 Interview Questions
1. Why use Python `Decimal` instead of `float` for financial calculations?
2. Why keep `LLM selects tool -> Decimal computes` instead of letting the LLM output numbers directly?
3. How do you handle `INR 10,000 lakh` vs `INR 120 crore` safely?
4. Why refuse silent currency conversion?
5. Why preserve table headers, currency, and scale unit on every table chunk?

## 6. Hands-On Exercise
Add a new allowlisted tool `calc_net_profit_growth_pct` (or `calc_operating_leverage`) in `backend/app/calculators/financial.py` and write a unit test covering a zero-denominator case.
