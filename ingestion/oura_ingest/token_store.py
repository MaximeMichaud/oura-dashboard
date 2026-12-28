from __future__ import annotations

import json
from typing import Any

from sqlalchemy import text
from sqlalchemy.engine import Engine
from sqlalchemy.exc import DBAPIError

from .auth import OAuthStateChanged
from .db import oauth_reader


class PostgresOAuthTokenStore:
    """Store encrypted OAuth state, replacing only the version previously read."""

    def __init__(self, engine: Engine, encryption_key: str, provider: str = "oura"):
        if not encryption_key:
            raise ValueError("OAuth token encryption key is required")
        self.engine = engine
        self.encryption_key = encryption_key
        self.provider = provider
        self._previous: bytes | None = None

    def load(self) -> dict[str, Any] | None:
        with oauth_reader(self.engine) as conn:
            encrypted = conn.execute(
                text("SELECT encrypted_payload FROM oauth_token_state WHERE provider = :provider"),
                {"provider": self.provider},
            ).scalar_one_or_none()
            self._previous = bytes(encrypted) if encrypted is not None else None
            if encrypted is None:
                return None
            # Keep the version even when a newly configured key cannot read the old state.
            try:
                payload = conn.execute(
                    text("SELECT pgp_sym_decrypt(:encrypted, :key)::text"),
                    {"encrypted": self._previous, "key": self.encryption_key},
                ).scalar_one()
            except DBAPIError as exc:
                if (getattr(exc.orig, "sqlstate", None) or getattr(exc.orig, "pgcode", None)) == "39000":
                    raise ValueError("Persisted OAuth token state cannot be decrypted") from None
                raise
        data = json.loads(payload)
        if not isinstance(data, dict):
            raise ValueError("Persisted OAuth token state is invalid")
        return data

    def save(self, payload: dict[str, Any]) -> None:
        params = {
            "provider": self.provider,
            "payload": json.dumps(payload, separators=(",", ":")),
            "key": self.encryption_key,
        }
        # A database restart releases the ingestion lock. A delayed OAuth response
        # can still be saved safely if the original state has not changed.
        if self._previous is None:
            statement = text(
                "INSERT INTO oauth_token_state (provider, encrypted_payload, updated_at) "
                "VALUES (:provider, pgp_sym_encrypt(:payload, :key, 'cipher-algo=aes256'), now()) "
                "ON CONFLICT (provider) DO NOTHING RETURNING encrypted_payload"
            )
        else:
            statement = text(
                "UPDATE oauth_token_state SET "
                "encrypted_payload = pgp_sym_encrypt(:payload, :key, 'cipher-algo=aes256'), updated_at = now() "
                "WHERE provider = :provider AND encrypted_payload = :previous RETURNING encrypted_payload"
            )
            params["previous"] = self._previous
        with self.engine.begin() as conn:
            encrypted = conn.execute(statement, params).scalar_one_or_none()
        if encrypted is not None:
            self._previous = bytes(encrypted)
            return

        # If COMMIT succeeded but its reply was lost, this write already took effect.
        current = PostgresOAuthTokenStore(self.engine, self.encryption_key, self.provider)
        try:
            if current.load() == payload:
                self._previous = current._previous
                return
        except ValueError:
            pass
        raise OAuthStateChanged("OAuth state changed during refresh. Retry with the current authorization.")
