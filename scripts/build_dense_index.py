"""Explicitly build the optional dense index from local SQLite evidence."""

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend"))
from app.core.config import get_settings
from app.ingestion.store import MetadataStore
from app.retrieval.dense import DenseRetriever

if __name__ == "__main__":
    cfg = get_settings()
    store = MetadataStore(cfg.sqlite_path)
    dense = DenseRetriever(
        cfg.embedding_model,
        cfg.qdrant_path,
        cfg.qdrant_collection,
        cfg.device,
        store,
        cfg.qdrant_url if cfg.qdrant_mode == "remote" else None,
    )
    print(f"Indexed {dense.build_index(store.list_chunks())} safe chunks.")
