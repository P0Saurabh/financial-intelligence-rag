"""Export an explicitly approved public-only subset to a fresh demo database."""

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.core.config import get_settings
from app.ingestion.store import MetadataStore

if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--document-id", action="append", required=True)
    parser.add_argument("--output", default="data/demo/processed/metadata.db")
    parser.add_argument(
        "--confirm-public",
        action="store_true",
        required=True,
        help="Confirm all selected source text is approved for public distribution.",
    )
    args = parser.parse_args()
    output = Path(args.output)
    if output.exists():
        parser.error("Output already exists; choose a new database path.")
    source = MetadataStore(get_settings().sqlite_path)
    docs = [source.get_document(i) for i in dict.fromkeys(args.document_id)]
    if any(d is None for d in docs):
        parser.error("Unknown document ID; no demo database exported.")
    destination = MetadataStore(output)
    all_facts = source.query_facts()
    for d in docs:
        destination.ingest_atomic(
            d,
            source.list_chunks(d.document_id),
            [f for f in all_facts if f.document_id == d.document_id],
        )
    print(
        f"Exported {len(docs)} explicitly selected documents; no research history or raw PDF files copied."
    )
