"""Evidence verification, citation checks, and prompt-injection guardrails."""

from __future__ import annotations

import re

from app.schemas.documents import (
    CalculationTrace,
    ChunkEvidence,
    VerificationFinding,
    VerificationLabel,
)

_INJECTION_PATTERNS = [
    re.compile(r"ignore\s+(all\s+)?previous\s+instructions", re.IGNORECASE),
    re.compile(r"system\s+prompt", re.IGNORECASE),
    re.compile(r"disregard\s+(the\s+)?above", re.IGNORECASE),
    re.compile(r"execute\s+(shell|code|command|python)", re.IGNORECASE),
]


def detect_prompt_injection(text: str) -> bool:
    """Return True if retrieved untrusted text contains instruction-override patterns."""
    return any(pattern.search(text) for pattern in _INJECTION_PATTERNS)


def verify_citations(
    citations: list[ChunkEvidence],
    requested_companies: list[str] | None = None,
    requested_years: list[str] | None = None,
    calculations: list[CalculationTrace] | None = None,
    valid_evidence_ids: set[str] | None = None,
) -> tuple[VerificationLabel, list[VerificationFinding], list[str]]:
    """Verify retrieved evidence and calculations programmatically.

    Returns (overall_label, findings, warnings).
    """
    findings: list[VerificationFinding] = []
    warnings: list[str] = []

    if not citations and not calculations:
        return (
            VerificationLabel.INSUFFICIENT,
            [
                VerificationFinding(
                    claim="answer_support",
                    label=VerificationLabel.INSUFFICIENT,
                    reason="No matching evidence chunks or structured financial facts were retrieved.",
                )
            ],
            warnings,
        )

    # Check for noncomparable calculations first
    if calculations:
        for calc in calculations:
            if not calc.comparable or calc.error:
                findings.append(
                    VerificationFinding(
                        claim=f"calculation:{calc.formula_name}",
                        label=VerificationLabel.NONCOMPARABLE,
                        reason=calc.error or "Calculation inputs are not comparable.",
                        evidence_ids=[op.evidence_id for op in calc.operands],
                    )
                )
            else:
                findings.append(
                    VerificationFinding(
                        claim=f"calculation:{calc.formula_name}",
                        label=VerificationLabel.SUPPORTED,
                        reason=f"Verified via Decimal formula {calc.expression} = {calc.result} {calc.unit}.",
                        evidence_ids=[op.evidence_id for op in calc.operands],
                    )
                )

    # Check citation existence and prompt-injection warnings
    req_comp_set = {c.lower() for c in requested_companies} if requested_companies else set()
    req_year_set = {y.upper() for y in requested_years} if requested_years else set()

    for chunk in citations:
        if valid_evidence_ids is not None and chunk.evidence_id not in valid_evidence_ids:
            findings.append(
                VerificationFinding(
                    claim=f"citation:{chunk.evidence_id}",
                    label=VerificationLabel.INSUFFICIENT,
                    reason="Cited evidence_id does not exist in the indexed corpus.",
                    evidence_ids=[chunk.evidence_id],
                )
            )
            continue

        if detect_prompt_injection(chunk.text):
            warnings.append(f"Potential prompt-injection text detected in evidence {chunk.evidence_id}.")
            if not req_year_set or chunk.fiscal_year.upper() in req_year_set:
                findings.append(VerificationFinding(claim=f"citation:{chunk.evidence_id}", label=VerificationLabel.INSUFFICIENT, reason="Suspicious evidence quarantined.", evidence_ids=[chunk.evidence_id]))
                continue

        if req_comp_set and chunk.company.lower() not in req_comp_set:
            findings.append(
                VerificationFinding(
                    claim=f"citation:{chunk.evidence_id}",
                    label=VerificationLabel.NONCOMPARABLE,
                    reason=f"Evidence company '{chunk.company}' does not match requested filter.",
                    evidence_ids=[chunk.evidence_id],
                )
            )
            continue

        if req_year_set and chunk.fiscal_year.upper() not in req_year_set:
            findings.append(
                VerificationFinding(
                    claim=f"citation:{chunk.evidence_id}",
                    label=VerificationLabel.NONCOMPARABLE,
                    reason=f"Evidence fiscal year '{chunk.fiscal_year}' does not match requested filter.",
                    evidence_ids=[chunk.evidence_id],
                )
            )
            continue

        findings.append(
            VerificationFinding(
                claim=f"citation:{chunk.evidence_id}",
                label=VerificationLabel.SUPPORTED,
                reason=f"Verified chunk in {chunk.company} {chunk.fiscal_year} (PDF page {chunk.pdf_page_index}).",
                evidence_ids=[chunk.evidence_id],
            )
        )

    # Check currency mixing across cited chunks
    currencies = {c.currency.upper() for c in citations}
    if len(currencies) > 1:
        warnings.append(
            f"Multiple currencies present in retrieved evidence: {sorted(currencies)}. Never convert silently."
        )

    labels = {f.label for f in findings}
    if VerificationLabel.CONFLICTING in labels:
        overall = VerificationLabel.CONFLICTING
    elif VerificationLabel.NONCOMPARABLE in labels:
        overall = VerificationLabel.NONCOMPARABLE
    elif VerificationLabel.INSUFFICIENT in labels:
        overall = VerificationLabel.INSUFFICIENT
    elif VerificationLabel.SUPPORTED in labels:
        overall = VerificationLabel.SUPPORTED
    else:
        overall = VerificationLabel.INSUFFICIENT

    return overall, findings, warnings
