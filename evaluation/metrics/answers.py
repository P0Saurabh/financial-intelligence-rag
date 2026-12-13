"""Answer accuracy, citation precision, and abstention metrics."""

from __future__ import annotations

from decimal import Decimal, InvalidOperation


def numerical_match(
    predicted: str | Decimal,
    expected: str | Decimal,
    rel_tolerance: float = 0.01,
    abs_tolerance: float = 0.01,
) -> bool:
    """Check numeric agreement within relative or absolute tolerance."""
    try:
        pred_val = Decimal(str(predicted).replace(",", "").strip())
        exp_val = Decimal(str(expected).replace(",", "").strip())
    except InvalidOperation:
        return False
    diff = abs(pred_val - exp_val)
    if diff <= Decimal(str(abs_tolerance)):
        return True
    if exp_val == 0:
        return False
    return (diff / abs(exp_val)) <= Decimal(str(rel_tolerance))


def citation_precision(cited_ids: list[str], supporting_ids: set[str]) -> float:
    if not cited_ids:
        return 0.0
    valid = sum(1 for cid in cited_ids if cid in supporting_ids)
    return valid / len(cited_ids)


def citation_coverage(material_claims_with_citation: int, total_material_claims: int) -> float:
    if total_material_claims <= 0:
        return 1.0
    return material_claims_with_citation / total_material_claims


def abstention_precision_recall(
    predicted_abstained: list[bool], expected_unanswerable: list[bool]
) -> tuple[float, float]:
    """Compute (precision, recall) on abstention decisions."""
    if len(predicted_abstained) != len(expected_unanswerable):
        raise ValueError("Input lists must have equal length.")
    tp = sum(1 for p, e in zip(predicted_abstained, expected_unanswerable) if p and e)
    fp = sum(1 for p, e in zip(predicted_abstained, expected_unanswerable) if p and not e)
    fn = sum(1 for p, e in zip(predicted_abstained, expected_unanswerable) if not p and e)
    precision = tp / (tp + fp) if (tp + fp) > 0 else 0.0
    recall = tp / (tp + fn) if (tp + fn) > 0 else 0.0
    return precision, recall
