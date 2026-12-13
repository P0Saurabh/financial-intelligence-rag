"""Bounded Financial Research Workflow (V1–V4).

Implements the exact state flow from `docs/architecture.md`:
  classify -> plan -> retrieve -> rerank -> extract_facts -> calculate -> compose -> verify -> finalize/abstain

Runs deterministically without requiring heavy ML packages, and optionally
plugs into Ollama when `use_llm=True` and the local daemon is reachable.
"""

from __future__ import annotations

import time
import uuid
from dataclasses import dataclass, field

from app.calculators.financial import calc_margin_pct, calc_revenue_growth_pct
from app.ingestion.store import MetadataStore
from app.llm.ollama import OllamaClient
from app.reasoning.classifier import classify_and_plan
from app.reranking.reranker import LightweightReranker
from app.retrieval.bm25 import BM25Retriever
from app.retrieval.fusion import reciprocal_rank_fusion
from app.schemas.documents import (
    CalculationTrace,
    ChunkEvidence,
    FinancialFact,
    QueryIntent,
    RagVersion,
    ResearchQueryRequest,
    ResearchQueryResponse,
    VerificationFinding,
    VerificationLabel,
)
from app.verification.verifier import verify_citations

OMNIFEX_SYSTEM_PROMPT = (
    "You are Omnifex AI, an evidence-verified financial research assistant. "
    "Never refer to yourself as Ollama, Qwen, or any third-party model. "
    "If asked who you are, say you are Omnifex AI. "
    "Answer concisely using ONLY the provided corporate-filing evidence and "
    "verified Decimal calculations. Cite every material figure with its "
    "[evidence_id] and state units, currency, fiscal year, and reporting basis. "
    "If evidence is missing or noncomparable, say so directly and do not guess. "
    "Do not provide personalized investment advice."
)


@dataclass
class ResearchState:
    question: str
    version: RagVersion
    intent: QueryIntent = QueryIntent.FACTUAL
    companies: list[str] = field(default_factory=list)
    fiscal_years: list[str] = field(default_factory=list)
    metrics: list[str] = field(default_factory=list)
    subqueries: list[str] = field(default_factory=list)
    citations: list[ChunkEvidence] = field(default_factory=list)
    facts: list[FinancialFact] = field(default_factory=list)
    calculations: list[CalculationTrace] = field(default_factory=list)
    answer: str = ""
    verification_label: VerificationLabel = VerificationLabel.INSUFFICIENT
    verification_findings: list[VerificationFinding] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)
    retry_count: int = 0
    abstained: bool = False


class ResearchWorkflow:
    """Configurable V1–V4 runner sharing the same corpus and provenance store."""

    def __init__(
        self,
        store: MetadataStore,
        max_retries: int = 2,
        max_subqueries: int = 4,
        ollama_client: OllamaClient | None = None,
    ) -> None:
        self.store = store
        self.max_retries = max_retries
        self.max_subqueries = max_subqueries
        self.reranker = LightweightReranker()
        self.ollama = ollama_client

    def run(self, request: ResearchQueryRequest) -> ResearchQueryResponse:
        start = time.perf_counter()
        research_id = f"res_{uuid.uuid4().hex[:12]}"

        # Omnifex AI identity check (consistent across extractive & LLM modes)
        q_norm = request.question.strip().lower()
        if any(
            phrase in q_norm
            for phrase in ("who are you", "what ai are you", "what model are you", "which model")
        ):
            state = ResearchState(
                question=request.question,
                version=request.version,
                intent=QueryIntent.FACTUAL,
                answer=(
                    "I am Omnifex AI, an evidence-verified financial research assistant "
                    "designed to retrieve, compare, calculate, and verify facts from "
                    "official corporate filings with traceable page-level citations and "
                    "deterministic Decimal arithmetic."
                ),
                verification_label=VerificationLabel.SUPPORTED,
            )
            return self._build_response(research_id, state, start)

        # 1. Classify & Plan
        analysis = classify_and_plan(
            question=request.question,
            explicit_companies=request.companies,
            explicit_years=request.fiscal_years,
            max_subqueries=self.max_subqueries,
        )
        state = ResearchState(
            question=request.question,
            version=request.version,
            intent=analysis.intent,
            companies=analysis.companies,
            fiscal_years=analysis.fiscal_years,
            metrics=analysis.metrics,
            subqueries=analysis.subqueries,
        )

        # Hard abstain on out-of-scope investment advice
        if state.intent == QueryIntent.UNSUPPORTED:
            state.abstained = True
            state.verification_label = VerificationLabel.INSUFFICIENT
            state.answer = (
                "Omnifex AI cannot provide personalized investment recommendations, "
                "stock picks, or buy/sell advice. I can only retrieve, compare, and "
                "calculate verified facts from indexed corporate filings."
            )
            state.verification_findings = [
                VerificationFinding(
                    claim="scope_check",
                    label=VerificationLabel.INSUFFICIENT,
                    reason="Query asks for investment advice (out of scope).",
                )
            ]
            return self._build_response(research_id, state, start)

        # 2. Retrieve (+ bounded retry for V4 when initial strict filter returns nothing)
        all_chunks = self.store.list_chunks()
        retriever = BM25Retriever(all_chunks)
        valid_ids = {c.evidence_id for c in all_chunks}

        attempt = 0
        while True:
            ranked_lists: list[list[ChunkEvidence]] = []
            use_companies = state.companies if attempt == 0 else (state.companies or None)
            use_years = state.fiscal_years if attempt == 0 else None

            for sq in state.subqueries:
                hits = retriever.search(
                    query=sq,
                    top_k=max(request.top_k * 2, 10),
                    companies=use_companies,
                    fiscal_years=use_years,
                    reporting_basis=request.reporting_basis,
                )
                ranked_lists.append(hits)

            if state.version == RagVersion.V1:
                candidates = ranked_lists[0][: request.top_k] if ranked_lists else []
            else:
                fused = reciprocal_rank_fusion(ranked_lists, top_k=max(request.top_k * 2, 10))
                candidates = self.reranker.rerank(state.question, fused, top_k=request.top_k)

            state.citations = candidates

            # Only V4 runs bounded iterative retry when evidence is empty
            if (
                state.version == RagVersion.V4
                and not state.citations
                and attempt < self.max_retries
                and (use_years is not None)
            ):
                attempt += 1
                state.retry_count = attempt
                state.warnings.append(
                    f"Retry {attempt}: no evidence matched strict fiscal-year filter; broadened search across available years."
                )
                continue
            break

        # 3. Structured facts & Decimal calculations (V3 & V4)
        if state.version in (RagVersion.V3, RagVersion.V4):
            raw_facts = self.store.query_facts(
                companies=state.companies or None,
                fiscal_years=state.fiscal_years or None,
                reporting_basis=request.reporting_basis,
            )
            state.facts = self._dedupe_preferred_facts(raw_facts)
            state.calculations = self._run_relevant_calculations(state.facts, state.question)

        # 4. Compose answer
        state.answer = self._compose_answer(state, request.use_llm)

        # 5. Verify (V4 runs full programmatic verification & abstention)
        if state.version == RagVersion.V4:
            label, findings, verify_warnings = verify_citations(
                citations=state.citations,
                requested_companies=state.companies or None,
                requested_years=state.fiscal_years or None,
                calculations=state.calculations,
                valid_evidence_ids=valid_ids,
            )
            state.verification_label = label
            state.verification_findings = findings
            state.warnings.extend(verify_warnings)
            if label == VerificationLabel.INSUFFICIENT and not state.citations and not state.calculations:
                state.abstained = True
                state.answer = (
                    "Omnifex AI found insufficient verified evidence in the indexed corpus to answer this question."
                )
        else:
            state.verification_label = (
                VerificationLabel.SUPPORTED
                if (state.citations or state.calculations)
                else VerificationLabel.INSUFFICIENT
            )

        return self._build_response(research_id, state, start)

    @staticmethod
    def _dedupe_preferred_facts(facts: list[FinancialFact]) -> list[FinancialFact]:
        """Prefer verified gold datasheet facts over regex-extracted PDF facts."""
        chosen: dict[tuple[str, str, str], FinancialFact] = {}
        for f in facts:
            key = (f.company.lower(), f.fiscal_year.upper(), f.metric.lower())
            is_gold = bool(f.notes and f.notes.startswith("gold_official_datasheet"))
            existing = chosen.get(key)
            if existing is None:
                chosen[key] = f
            else:
                existing_gold = bool(
                    existing.notes and existing.notes.startswith("gold_official_datasheet")
                )
                if is_gold and not existing_gold:
                    chosen[key] = f
        return list(chosen.values())

    @classmethod
    def _run_relevant_calculations(
        cls, facts: list[FinancialFact], question: str
    ) -> list[CalculationTrace]:
        q_lower = question.lower()
        traces: list[CalculationTrace] = []
        clean_facts = cls._dedupe_preferred_facts(facts)
        by_company: dict[str, list[FinancialFact]] = {}
        for fact in clean_facts:
            by_company.setdefault(fact.company, []).append(fact)

        for company_facts in by_company.values():
            revenues = sorted(
                [f for f in company_facts if f.metric.lower() == "revenue"],
                key=lambda x: x.fiscal_year,
            )
            if "growth" in q_lower and len(revenues) >= 2:
                prev_rev, curr_rev = revenues[-2], revenues[-1]
                if prev_rev.fiscal_year != curr_rev.fiscal_year:
                    traces.append(calc_revenue_growth_pct(prev_rev, curr_rev))

            if "margin" in q_lower:
                op_profits = {
                    f.fiscal_year: f
                    for f in company_facts
                    if f.metric.lower() in ("operating_profit", "operating profit")
                }
                for rev in revenues[-3:]:
                    if rev.fiscal_year in op_profits:
                        traces.append(
                            calc_margin_pct(
                                op_profits[rev.fiscal_year], rev, label="operating_margin_pct"
                            )
                        )
        return traces

    @staticmethod
    def _best_sentence(text: str, question: str, max_len: int = 280) -> str:
        """Select the single most informative sentence instead of cutting mid-word."""
        import re

        cleaned = re.sub(r"\s+", " ", text).strip()
        # Strip bracketed section prefix for cleaner prose
        cleaned = re.sub(r"^\[[^\]]+\]\s*", "", cleaned)
        sentences = [s.strip() for s in re.split(r"(?<=[.!?])\s+", cleaned) if len(s.strip()) >= 25]
        if not sentences:
            snippet = cleaned[:max_len]
            if len(cleaned) > max_len and " " in snippet:
                snippet = snippet.rsplit(" ", 1)[0] + "…"
            return snippet

        q_terms = {
            t for t in re.findall(r"[a-z0-9]+", question.lower()) if len(t) >= 3
        }
        best = max(
            sentences,
            key=lambda s: (
                sum(1 for t in q_terms if t in s.lower()),
                1 if any(ch.isdigit() for ch in s) else 0,
                -abs(len(s) - 160),
            ),
        )
        if len(best) > max_len:
            best = best[:max_len].rsplit(" ", 1)[0] + "…"
        return best

    def _compose_answer(self, state: ResearchState, use_llm: bool) -> str:
        # Build concise verified-facts summary (latest fiscal year per company+metric, preferring gold facts)
        latest_facts: dict[tuple[str, str], FinancialFact] = {}
        for f in state.facts:
            key = (f.company, f.metric)
            prev = latest_facts.get(key)
            if prev is None or f.fiscal_year > prev.fiscal_year:
                latest_facts[key] = f
        gold_facts = sorted(
            [
                f
                for f in latest_facts.values()
                if f.notes and f.notes.startswith("gold_official_datasheet")
            ],
            key=lambda x: (x.company, x.metric),
        )
        facts_block = "\n".join(
            f"- {f.company} {f.fiscal_year} {f.metric.replace('_', ' ')}: "
            f"{f.value} {f.currency} {f.scale_unit} ({f.reporting_basis.value}) [source: {f.evidence_id}]"
            for f in gold_facts
        )

        if use_llm and self.ollama and (state.citations or gold_facts or state.calculations):
            context = "\n\n".join(
                f"[{c.evidence_id}] ({c.company}, {c.fiscal_year}, PDF p.{c.pdf_page_index})\n{c.text[:900]}"
                for c in state.citations[:5]
            )
            calc_text = "\n".join(
                f"- {t.formula_name}: {t.result} {t.unit} (sources: {', '.join(op.evidence_id for op in t.operands)})"
                for t in state.calculations
                if t.result is not None
            )
            prompt = (
                "Write a clear, concise, executive answer using ONLY the verified facts, "
                "verified calculations, and evidence below. Lead with exact numbers and units. "
                "NEVER output a blank or missing number before a unit (if a company's exact "
                "figure is missing from Verified Facts, explicitly say it is not verified yet "
                "and do NOT invent or guess which company is higher). "
                "Cite sources inline as [Company FY, source/page].\n\n"
                f"Verified Structured Facts (Official Datasheets):\n{facts_block or 'None'}\n\n"
                f"Verified Calculations:\n{calc_text or 'None'}\n\n"
                f"Supporting Text Evidence:\n{context}\n\n"
                f"Question: {state.question}"
            )
            try:
                return self.ollama.generate(
                    prompt=prompt, system=OMNIFEX_SYSTEM_PROMPT
                )
            except RuntimeError:
                state.warnings.append(
                    "Omnifex AI inference engine is currently offline; returned verified extractive evidence instead."
                )

        if not state.citations and not state.calculations and not gold_facts:
            return "Omnifex AI found no matching evidence in the indexed filings for this query."

        lines: list[str] = []
        if gold_facts:
            lines.append("Verified Structured Figures (Official Datasheets):")
            for f in gold_facts:
                lines.append(
                    f"- {f.company} {f.fiscal_year} {f.metric.replace('_', ' ').title()}: "
                    f"{f.value} {f.currency} {f.scale_unit} ({f.reporting_basis.value})"
                )
        if state.calculations:
            if lines:
                lines.append("")
            lines.append("Key Verified Metrics (Omnifex AI · Exact Decimal):")
            for calc in state.calculations:
                if calc.error:
                    lines.append(f"- {calc.formula_name}: noncomparable ({calc.error})")
                else:
                    fy_span = (
                        f"{calc.operands[0].fiscal_year} → {calc.operands[-1].fiscal_year}"
                        if calc.operands
                        else ""
                    )
                    label = calc.formula_name.replace("_", " ").title()
                    lines.append(f"- {label} ({fy_span}): {calc.result} {calc.unit}")
        if state.citations:
            if lines:
                lines.append("")
            lines.append("Supporting Evidence Summary:")
            seen_texts: set[str] = set()
            shown = 0
            for chunk in state.citations:
                if len(chunk.text.strip()) < 45:
                    continue
                excerpt = self._best_sentence(chunk.text, state.question)
                if excerpt in seen_texts:
                    continue
                seen_texts.add(excerpt)
                page_info = f"PDF p.{chunk.pdf_page_index}"
                if chunk.printed_page:
                    page_info += f", printed p.{chunk.printed_page}"
                lines.append(
                    f"- {excerpt} [{chunk.company} {chunk.fiscal_year}, {chunk.reporting_basis.value}, {page_info}]"
                )
                shown += 1
                if shown >= 3:
                    break
        return "\n".join(lines)

    def _build_response(
        self, research_id: str, state: ResearchState, start_perf: float
    ) -> ResearchQueryResponse:
        elapsed_ms = round((time.perf_counter() - start_perf) * 1000.0, 2)
        resp = ResearchQueryResponse(
            research_id=research_id,
            version=state.version,
            question=state.question,
            intent=state.intent,
            subqueries=state.subqueries,
            answer=state.answer,
            verification_label=state.verification_label,
            verification_findings=state.verification_findings,
            citations=state.citations,
            calculations=state.calculations,
            retry_count=state.retry_count,
            abstained=state.abstained,
            warnings=state.warnings,
            latency_ms=elapsed_ms,
        )
        self.store.save_research_run(
            research_id=research_id,
            version=state.version.value,
            question=state.question,
            response_dict=resp.model_dump(mode="json"),
        )
        return resp
