"""Review local extracted facts before allowing them into verified calculations.
No network, LLM, or automated approval. An operator must check the original source.
"""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.agents.workflow import ResearchWorkflow
from app.core.config import get_settings
from app.ingestion.store import MetadataStore

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--company", required=True)
    parser.add_argument("--fact-id")
    parser.add_argument(
        "--approve",
        action="store_true",
        help="Confirm you checked metric, period, basis, currency, scale and amount against the original filing.",
    )
    args = parser.parse_args()
    store = MetadataStore(get_settings().sqlite_path)
    facts = store.query_facts(companies=[args.company])
    for f in facts:
        if not (f.notes or "").startswith("regex_extracted") or (
            args.fact_id and f.fact_id != args.fact_id
        ):
            continue
        chunk = store.get_chunk(f.evidence_id)
        print(
            f"{f.fact_id}: {f.company} {f.fiscal_year} {f.metric} {f.value} {f.currency} {f.scale_unit} ({f.reporting_basis.value})"
        )
        if chunk and args.fact_id:
            print(chunk.text)
        if args.approve:
            if not args.fact_id:
                parser.error("--approve requires one exact --fact-id")
            if not ResearchWorkflow.fact_matches_source(f, chunk):
                parser.error("Fact does not match source metadata or amount")
            if input("Type REVIEWED after checking the original source: ") != "REVIEWED":
                parser.error("Approval cancelled")
            store.add_facts([f.model_copy(update={"notes": "human_reviewed:source_checked"})])
            print("Approved one fact.")
