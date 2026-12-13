# Learning Note 05 — V4 Bounded Agent, Verification & Abstention

## 1. Architecture & Data Flow
`classify -> plan -> retrieve -> rerank -> extract_facts -> calculate -> compose -> verify -> finalize / abstain`

If `V4` finds zero evidence under a strict fiscal-year filter, it performs a bounded retry (default `max_retries = 2`) broadening the year filter and appending an explicit warning.

## 2. Why It Exists
Prevents overconfident guessing, catches wrong-year/wrong-company evidence, flags prompt-injection strings embedded in untrusted documents, and refuses out-of-scope investment advice.

## 3. Verification Labels
- `supported` — evidence and/or calculations exist and pass all programmatic checks.
- `conflicting` — contradicting values detected across sources.
- `insufficient` — no valid evidence retrieved, or query is out of scope.
- `noncomparable` — currency, basis, company, or fiscal-year mismatch detected.

## 4. Key Files & Functions
- `backend/app/agents/workflow.py`: `ResearchState`, `ResearchWorkflow`
- `backend/app/verification/verifier.py`: `verify_citations`, `detect_prompt_injection`
- `backend/app/llm/ollama.py`: `OllamaClient`

## 5. 5 Interview Questions
1. Why bound agent retries (`max_retries = 2`)?
2. How does treating retrieved PDF text as untrusted data mitigate prompt injection?
3. When should the system abstain rather than answer?
4. Why avoid multi-agent architectures for this MVP?
5. How does the workflow behave when Ollama is offline?

## 6. Hands-On Exercise
Add a test case in `backend/tests/test_workflow.py` where `fiscal_year="FY2021"` is missing from the store and assert that `V4` records `retry_count >= 1` and logs a broadening warning.
