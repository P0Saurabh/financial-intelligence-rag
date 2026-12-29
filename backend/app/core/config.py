"""Environment-driven application configuration.

Uses lightweight, CPU-first defaults suited for the current laptop
(Ryzen 5 5600H / 16 GB RAM). Upgrading to the planned RTX 5050 laptop
or Colab T4 only requires overriding values in `.env`.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Typed runtime settings loaded from environment / `.env`."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )

    # Runtime & app
    app_env: str = "development"
    log_level: str = "INFO"
    max_upload_mb: int = 50
    request_timeout_seconds: int = 60

    # Local LLM (Ollama)
    llm_provider: str = "ollama"
    ollama_base_url: str = "http://localhost:11434"
    ollama_model: str = "qwen2.5:3b"

    # Embeddings & Reranker (lightweight defaults)
    embedding_model: str = "BAAI/bge-small-en-v1.5"
    reranker_model: str = "cross-encoder/ms-marco-MiniLM-L-6-v2"
    device: str = "cpu"

    # Vector store (Qdrant local embedded or Docker)
    qdrant_mode: str = "local"
    qdrant_path: Path = Path("./data/indexes/qdrant")
    qdrant_url: str = "http://localhost:6333"
    qdrant_collection: str = "financial_filings"

    # Metadata & facts store (SQLite default)
    database_url: str = "sqlite:///./data/processed/metadata.db"

    # Data directories
    data_raw_dir: Path = Path("./data/raw")
    data_processed_dir: Path = Path("./data/processed")
    data_index_dir: Path = Path("./data/indexes")
    eval_results_dir: Path = Path("./evaluation/results")

    # Retrieval & agent bounds
    max_retrieval_retries: int = 2
    top_k_dense: int = 10
    top_k_sparse: int = 10
    top_k_rerank: int = 5
    max_subqueries: int = 4

    # Security
    allowed_ingest_domains: str = Field(
        default="www.sec.gov,www.tcs.com,www.infosys.com,www.wipro.com"
    )
    enable_admin_endpoints: bool = True
    cors_origins: str = "http://localhost:3000,http://127.0.0.1:3000,http://localhost:3001,http://127.0.0.1:3001"
    saas_mode: bool = False
    saas_data_dir: Path = Path("./data/tenants")
    saas_seed_db: Path | None = None
    public_readonly_demo: bool = False
    # Built web pages to serve beside the API, so a small deployment needs one service.
    static_dir: Path | None = None
    enable_dense: bool = False
    enable_langgraph: bool = False
    enable_cross_encoder: bool = False
    omnifex_admin_key: str = ""
    omnifex_api_key: str = ""  # Empty = open local dev; set in env for protected deploy
    rate_limit_per_minute: int = Field(default=60, ge=1, le=10000)

    @field_validator("saas_seed_db", "static_dir", mode="before")
    @classmethod
    def _empty_path_means_none(cls, value):
        return None if value == "" else value

    @property
    def allowed_domains_set(self) -> set[str]:
        return {
            domain.strip().lower()
            for domain in self.allowed_ingest_domains.split(",")
            if domain.strip()
        }

    @property
    def max_upload_bytes(self) -> int:
        return self.max_upload_mb * 1024 * 1024

    @property
    def sqlite_path(self) -> Path:
        prefix = "sqlite:///"
        if not self.database_url.startswith(prefix):
            raise ValueError("DATABASE_URL must start with sqlite:///. Other databases are not supported.")
        return Path(self.database_url[len(prefix) :])


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Return cached settings singleton."""
    return Settings()
