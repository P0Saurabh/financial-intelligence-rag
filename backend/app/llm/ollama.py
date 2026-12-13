"""Lightweight Ollama REST client with bounded timeout and offline-safe errors."""

from __future__ import annotations

import httpx


class OllamaClient:
    """Calls local Ollama `/api/generate` without any paid API dependencies."""

    def __init__(
        self,
        base_url: str = "http://localhost:11434",
        model: str = "qwen2.5:3b",
        timeout_seconds: float = 60.0,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.model = model
        self.timeout_seconds = timeout_seconds

    def is_available(self) -> bool:
        try:
            with httpx.Client(timeout=2.0) as client:
                resp = client.get(f"{self.base_url}/api/tags")
            return resp.status_code == 200
        except httpx.HTTPError:
            return False

    def generate(self, prompt: str, system: str = "", temperature: float = 0.0) -> str:
        payload = {
            "model": self.model,
            "prompt": prompt,
            "system": system,
            "stream": False,
            "options": {"temperature": temperature},
        }
        try:
            with httpx.Client(timeout=self.timeout_seconds) as client:
                resp = client.post(f"{self.base_url}/api/generate", json=payload)
                resp.raise_for_status()
                return str(resp.json().get("response", "")).strip()
        except httpx.HTTPError as exc:
            raise RuntimeError(
                f"Ollama generation failed at {self.base_url} for model '{self.model}': {exc}"
            ) from exc
