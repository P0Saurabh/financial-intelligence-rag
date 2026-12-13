"""Helper script to record SHA-256 checksums for downloaded PDFs in `data/raw/`.

Official corporate annual reports should be downloaded manually from the
verified investor relations URLs listed in `docs/data_card.md`.
"""

from __future__ import annotations

import hashlib
import json
from pathlib import Path


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            digest.update(chunk)
    return digest.hexdigest()


def main() -> None:
    raw_dir = Path("data/raw")
    if not raw_dir.exists():
        print("Directory 'data/raw' does not exist yet. Place downloaded PDFs there first.")
        return

    pdfs = sorted(raw_dir.glob("*.pdf"))
    if not pdfs:
        print("No PDF files found in 'data/raw/'.")
        return

    manifest = [
        {
            "filename": p.name,
            "size_bytes": p.stat().st_size,
            "sha256": sha256_file(p),
        }
        for p in pdfs
    ]
    out_path = Path("data/processed/raw_manifest.json")
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"Wrote checksum manifest for {len(manifest)} PDF(s) to {out_path}")


if __name__ == "__main__":
    main()
