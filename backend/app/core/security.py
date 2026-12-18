"""Lightweight security controls: security headers, API key auth, and rate limiting.

Zero external dependencies. Local development works out of the box when
`OMNIFEX_API_KEY` is unset; setting it enforces constant-time `X-API-Key`
verification on every endpoint except `/api/health`.
"""

from __future__ import annotations

import secrets
import threading
import time
from collections import defaultdict, deque

from fastapi import Request
from fastapi.responses import JSONResponse

_PUBLIC_PATHS = frozenset({"/api/health", "/docs", "/redoc", "/openapi.json"})


class SlidingWindowRateLimiter:
    """Per-IP sliding-window rate limiter (default 60 req/min)."""

    def __init__(self, max_requests: int = 60, window_seconds: float = 60.0) -> None:
        self.max_requests = max_requests
        self.window_seconds = window_seconds
        self._hits: dict[str, deque[float]] = defaultdict(deque)
        self._lock = threading.Lock()
        self._last_cleanup = 0.0

    def allow(self, client_key: str) -> tuple[bool, int]:
        """Return (allowed, retry_after_seconds)."""
        if self.max_requests <= 0:
            return True, 0
        now = time.monotonic()
        cutoff = now - self.window_seconds
        with self._lock:
            if now - self._last_cleanup > self.window_seconds:
                self._hits = defaultdict(
                    deque, {k: v for k, v in self._hits.items() if v and v[-1] > cutoff}
                )
                self._last_cleanup = now
            if client_key not in self._hits and len(self._hits) >= 10000:
                return False, int(self.window_seconds)
            bucket = self._hits[client_key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= self.max_requests:
                retry_after = max(1, int(self.window_seconds - (now - bucket[0])) + 1)
                return False, retry_after
            bucket.append(now)
            return True, 0


def check_api_key(request: Request, expected_key: str) -> JSONResponse | None:
    """Verify `X-API-Key` header in constant time when configured."""
    if not expected_key or request.url.path in _PUBLIC_PATHS:
        return None
    if request.method == "OPTIONS":
        return None
    provided = request.headers.get("X-API-Key", "")
    if not secrets.compare_digest(provided.encode("utf-8"), expected_key.encode("utf-8")):
        return JSONResponse(
            status_code=401,
            content={"detail": "Invalid or missing X-API-Key header."},
        )
    return None


def apply_security_headers(response, path: str) -> None:
    """Attach baseline OWASP security headers to every HTTP response."""
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if path.startswith("/api/"):
        response.headers["Cache-Control"] = "no-store"
