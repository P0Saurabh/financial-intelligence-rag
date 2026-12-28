"""Operator-provisioned customer accounts and isolated workspaces."""
from __future__ import annotations

import hashlib
import secrets
import sqlite3
import time
import uuid
from contextlib import contextmanager
from pathlib import Path

from app.ingestion.store import MetadataStore


def password_hash(password: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), 600_000).hex()


class AccountStore:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        self.path = self.root / "accounts.sqlite3"
        self._stores: dict[str, MetadataStore] = {}
        with self.connect() as conn:
            conn.executescript("""
                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL,
                    workspace TEXT NOT NULL, salt TEXT NOT NULL, password_hash TEXT NOT NULL,
                    active INTEGER NOT NULL DEFAULT 1, queries INTEGER NOT NULL DEFAULT 0,
                    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
                );
                CREATE TABLE IF NOT EXISTS sessions (
                    token_hash TEXT PRIMARY KEY, account_id TEXT NOT NULL
                    REFERENCES accounts(id), expires INTEGER NOT NULL
                );
            """)

    @contextmanager
    def connect(self):
        conn = sqlite3.connect(self.path, timeout=10)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            with conn:
                yield conn
        finally:
            conn.close()

    def create(self, email: str, workspace: str, password: str, seed: MetadataStore | None = None):
        account_id = uuid.uuid4().hex
        salt = secrets.token_hex(16)
        with self.connect() as conn:
            if conn.execute("SELECT 1 FROM accounts WHERE email=?", (email.strip().lower(),)).fetchone():
                raise sqlite3.IntegrityError("Account already exists")
            if seed is not None:
                target = self.store(account_id)
                facts = seed.query_facts()
                for doc in seed.list_documents():
                    target.ingest_atomic(doc, seed.list_chunks(doc.document_id),
                                         [fact for fact in facts if fact.document_id == doc.document_id])
            conn.execute(
                "INSERT INTO accounts (id,email,workspace,salt,password_hash) VALUES (?,?,?,?,?)",
                (account_id, email.strip().lower(), workspace.strip(), salt, password_hash(password, salt)),
            )
        return self.get(account_id)

    def get(self, account_id: str):
        with self.connect() as conn:
            row = conn.execute(
                "SELECT id,email,workspace,active,queries,created_at FROM accounts WHERE id=?",
                (account_id,),
            ).fetchone()
            return dict(row) if row else None

    def list(self):
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(
                "SELECT id,email,workspace,active,queries,created_at FROM accounts ORDER BY created_at DESC"
            )]

    def login(self, email: str, password: str):
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE email=?", (email.strip().lower(),)).fetchone()
            candidate = password_hash(password, row["salt"] if row else "00" * 16)
            if not row or not secrets.compare_digest(candidate, row["password_hash"]) or not row["active"]:
                return None
            token = secrets.token_urlsafe(32)
            conn.execute("DELETE FROM sessions WHERE expires<=?", (int(time.time()),))
            conn.execute("INSERT INTO sessions VALUES (?,?,?)",
                         (self.digest(token), row["id"], int(time.time()) + 12 * 3600))
            return token

    @staticmethod
    def digest(token: str):
        return hashlib.sha256(token.encode()).hexdigest()

    def authenticate(self, token: str):
        if not token or len(token) > 256:
            return None
        with self.connect() as conn:
            row = conn.execute(
                """SELECT a.id,a.email,a.workspace,a.active,a.queries,a.created_at
                FROM sessions s JOIN accounts a ON a.id=s.account_id
                WHERE s.token_hash=? AND s.expires>? AND a.active=1""",
                (self.digest(token), int(time.time())),
            ).fetchone()
            return dict(row) if row else None

    def revoke(self, token: str):
        with self.connect() as conn:
            conn.execute("DELETE FROM sessions WHERE token_hash=?", (self.digest(token),))

    def set_active(self, account_id: str, active: bool):
        with self.connect() as conn:
            conn.execute("UPDATE accounts SET active=? WHERE id=?", (int(active), account_id))
            if not active:
                conn.execute("DELETE FROM sessions WHERE account_id=?", (account_id,))
        return self.get(account_id)

    def change_password(self, account_id: str, old_password: str, new_password: str) -> bool:
        with self.connect() as conn:
            row = conn.execute("SELECT salt,password_hash FROM accounts WHERE id=? AND active=1", (account_id,)).fetchone()
            if not row or not secrets.compare_digest(password_hash(old_password, row["salt"]), row["password_hash"]):
                return False
            salt = secrets.token_hex(16)
            conn.execute("UPDATE accounts SET salt=?,password_hash=? WHERE id=?",
                         (salt, password_hash(new_password, salt), account_id))
            conn.execute("DELETE FROM sessions WHERE account_id=?", (account_id,))
        return True

    def increment(self, account_id: str):
        with self.connect() as conn:
            conn.execute("UPDATE accounts SET queries=queries+1 WHERE id=?", (account_id,))

    def directory(self, account_id: str) -> Path:
        # Only server-generated UUIDs may become filesystem paths.
        if uuid.UUID(hex=account_id).hex != account_id:
            raise ValueError("Invalid workspace identifier")
        return self.root / "workspaces" / account_id

    def store(self, account_id: str) -> MetadataStore:
        # Opening a store prepares its tables, which needs a write lock, so do that only once.
        if account_id not in self._stores:
            self._stores[account_id] = MetadataStore(self.directory(account_id) / "metadata.db")
        return self._stores[account_id]
