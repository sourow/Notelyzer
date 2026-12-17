"""Small email/password and opaque-session authentication module."""
import base64
import hashlib
import hmac
import re
import secrets
import sqlite3
import time
import uuid

from service import db

SESSION_TTL_SECONDS = 7 * 24 * 60 * 60
_PBKDF2_ITERATIONS = 260_000


class AccountExists(ValueError):
    """Raised when a normalized email already belongs to an account."""


def _normalize_email(email):
    normalized = email.strip().casefold()
    if not re.fullmatch(r"[^@\s]+@[^@\s]+", normalized):
        raise ValueError("Invalid email")
    return normalized


def _hash_password(password):
    salt = secrets.token_bytes(16)
    digest = hashlib.pbkdf2_hmac(
        "sha256", password.encode("utf-8"), salt, _PBKDF2_ITERATIONS
    )
    return "$".join(
        (
            "pbkdf2_sha256",
            str(_PBKDF2_ITERATIONS),
            base64.urlsafe_b64encode(salt).decode("ascii"),
            base64.urlsafe_b64encode(digest).decode("ascii"),
        )
    )


def _password_matches(password, encoded):
    try:
        algorithm, iterations, salt, expected = encoded.split("$", 3)
        if algorithm != "pbkdf2_sha256":
            return False
        actual = hashlib.pbkdf2_hmac(
            "sha256",
            password.encode("utf-8"),
            base64.urlsafe_b64decode(salt.encode("ascii")),
            int(iterations),
        )
        return hmac.compare_digest(
            actual, base64.urlsafe_b64decode(expected.encode("ascii"))
        )
    except (TypeError, ValueError):
        return False


def _public_user(row):
    return {"id": row["id"], "email": row["email"]}


def _create_session(connection, user_id, now):
    token = secrets.token_urlsafe(32)
    connection.execute(
        "INSERT INTO sessions(id, user_id, created_at, last_seen_at, expires_at) "
        "VALUES (?, ?, ?, ?, ?)",
        (token, user_id, now, now, now + SESSION_TTL_SECONDS),
    )
    return token


def register(email, password):
    """Create an account and its first authenticated session."""
    normalized = _normalize_email(email)
    now = time.time()
    user = {"id": uuid.uuid4().hex, "email": normalized}
    with db.transaction() as connection:
        try:
            connection.execute(
                "INSERT INTO users(id, email, password_hash, created_at) VALUES (?, ?, ?, ?)",
                (user["id"], normalized, _hash_password(password), now),
            )
        except sqlite3.IntegrityError as exc:
            raise AccountExists("Email already registered") from exc
        token = _create_session(connection, user["id"], now)
    return user, token


def login(email, password):
    """Return a user and fresh session only when the credentials match."""
    try:
        normalized = _normalize_email(email)
    except ValueError:
        return None
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT id, email, password_hash FROM users WHERE email=?",
            (normalized,),
        ).fetchone()
        if row is None or not _password_matches(password, row["password_hash"]):
            return None
        user = _public_user(row)
        token = _create_session(connection, user["id"], time.time())
    return user, token


def get_user_by_session(token):
    """Resolve a valid session, returning only public account fields."""
    if not token:
        return None
    now = time.time()
    with db.transaction() as connection:
        row = connection.execute(
            "SELECT users.id, users.email FROM sessions "
            "JOIN users ON users.id=sessions.user_id "
            "WHERE sessions.id=? AND sessions.expires_at>?",
            (token, now),
        ).fetchone()
        if row is None:
            return None
        connection.execute(
            "UPDATE sessions SET last_seen_at=? WHERE id=?",
            (now, token),
        )
    return _public_user(row)


def logout(token):
    """Revoke one browser session; unknown sessions are already logged out."""
    if not token:
        return
    with db.transaction() as connection:
        connection.execute("DELETE FROM sessions WHERE id=?", (token,))
