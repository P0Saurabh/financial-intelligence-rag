"""Security validation for PDF uploads and allowlisted HTTPS ingestion."""

from __future__ import annotations

import hashlib
import ipaddress
import socket
from urllib.parse import urlparse

PDF_MAGIC_BYTES = b"%PDF-"


class ValidationError(ValueError):
    """Raised when an uploaded PDF or ingestion URL fails safety checks."""


def compute_sha256(content: bytes) -> str:
    """Return hex SHA-256 checksum for raw file bytes."""
    return hashlib.sha256(content).hexdigest()


def validate_pdf_bytes(content: bytes, filename: str, max_bytes: int) -> str:
    """Validate PDF signature, extension, and size cap; return SHA-256 hex digest."""
    if not filename.lower().endswith(".pdf"):
        raise ValidationError("Only .pdf files are accepted.")
    if not content:
        raise ValidationError("Uploaded file is empty.")
    if len(content) > max_bytes:
        raise ValidationError(
            f"File size ({len(content)} bytes) exceeds limit ({max_bytes} bytes)."
        )
    if not content.startswith(PDF_MAGIC_BYTES):
        raise ValidationError("Invalid PDF signature (missing %PDF- header).")
    return compute_sha256(content)


def _is_blocked_ip(ip_str: str) -> bool:
    ip = ipaddress.ip_address(ip_str)
    return (
        ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    )


def validate_ingest_url(
    url: str,
    allowed_domains: set[str],
    resolve_dns: bool = False,
) -> str:
    """Validate HTTPS URL against domain allowlist and SSRF IP blocks."""
    parsed = urlparse(url.strip())
    if parsed.scheme.lower() != "https":
        raise ValidationError("Only HTTPS URLs are permitted for remote ingestion.")
    if not parsed.hostname:
        raise ValidationError("URL is missing a valid hostname.")

    try:
        port = parsed.port
    except ValueError as exc:
        raise ValidationError("Invalid URL port.") from exc
    if parsed.username or parsed.password or port not in (None, 443):
        raise ValidationError("Credentials and nonstandard ports are not allowed in ingestion URLs.")
    hostname = parsed.hostname.lower()
    if hostname not in allowed_domains:
        raise ValidationError(
            f"Domain '{hostname}' is not in the allowlisted official domains."
        )

    # Reject literal IPs outright
    try:
        ipaddress.ip_address(hostname)
    except ValueError:
        pass
    else:
        raise ValidationError("Direct IP URLs are not permitted for ingestion.")

    if resolve_dns:
        try:
            infos = socket.getaddrinfo(hostname, parsed.port or 443, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise ValidationError(f"DNS resolution failed for '{hostname}'.") from exc
        for info in infos:
            ip_str = info[4][0]
            if _is_blocked_ip(ip_str):
                raise ValidationError(
                    f"Resolved IP for '{hostname}' is blocked by SSRF policy."
                )

    return url.strip()
