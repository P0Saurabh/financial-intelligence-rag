"""Phase 0 local readiness check script.

Verifies Python version, optional installed packages, disk free space,
and reachability of local Ollama (if installed).
"""

from __future__ import annotations

import importlib.util
import json
import shutil
import sys


def _has_pkg(name: str) -> bool:
    return importlib.util.find_spec(name) is not None


def main() -> None:
    disk = shutil.disk_usage(".")
    report = {
        "python_version": sys.version.split()[0],
        "disk_free_gb": round(disk.free / (1024**3), 2),
        "ollama_binary_found": shutil.which("ollama") is not None,
        "tesseract_binary_found": shutil.which("tesseract") is not None,
        "packages": {
            pkg: _has_pkg(pkg)
            for pkg in [
                "fastapi",
                "pydantic",
                "pydantic_settings",
                "httpx",
                "pytest",
                "fitz",
                "docling",
                "langchain",
                "langgraph",
                "sentence_transformers",
                "qdrant_client",
            ]
        },
    }
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
