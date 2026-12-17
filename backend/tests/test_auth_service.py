"""Authentication service and existing-database upgrade contracts."""
import sqlite3
import time

import pytest

from config import settings
from service import auth_service, db


PASSWORD = "a-long-test-password"


def _user_row(user_id):
    with db.transaction() as connection:
        return connection.execute(
            "SELECT id, email, password_hash, created_at FROM users WHERE id=?",
            (user_id,),
        ).fetchone()


def _session_row(token):
    with db.transaction() as connection:
        return connection.execute(
            "SELECT id, user_id, created_at, last_seen_at, expires_at FROM sessions WHERE id=?",
            (token,),
        ).fetchone()


def test_register_hashes_password_and_authenticates_session():
    user, token = auth_service.register("  Student@Example.com  ", PASSWORD)

    assert user == {"id": user["id"], "email": "student@example.com"}
    assert user["id"]
    assert token
    stored_user = _user_row(user["id"])
    assert stored_user["password_hash"] != PASSWORD
    assert PASSWORD.encode() not in stored_user["password_hash"].encode()
    assert stored_user["password_hash"].startswith("pbkdf2_sha256$")
    assert auth_service.get_user_by_session(token) == user

    session = _session_row(token)
    assert session["user_id"] == user["id"]
    assert session["expires_at"] - session["created_at"] == 7 * 24 * 60 * 60


def test_register_rejects_duplicate_normalized_email():
    auth_service.register("student@example.com", PASSWORD)

    with pytest.raises(auth_service.AccountExists):
        auth_service.register(" STUDENT@example.com ", PASSWORD)


def test_login_requires_the_correct_password_and_rotates_the_session():
    user, registration_token = auth_service.register("student@example.com", PASSWORD)

    assert auth_service.login("student@example.com", "wrong-password") is None
    assert auth_service.login("unknown@example.com", PASSWORD) is None

    logged_in_user, login_token = auth_service.login(" STUDENT@example.com ", PASSWORD)
    assert logged_in_user == user
    assert login_token != registration_token
    assert auth_service.get_user_by_session(login_token) == user


def test_logout_invalidates_the_session():
    _, token = auth_service.register("student@example.com", PASSWORD)

    auth_service.logout(token)

    assert auth_service.get_user_by_session(token) is None


def test_expired_session_is_not_accepted():
    _, token = auth_service.register("student@example.com", PASSWORD)
    with db.transaction() as connection:
        connection.execute(
            "UPDATE sessions SET expires_at=? WHERE id=?",
            (time.time() - 1, token),
        )

    assert auth_service.get_user_by_session(token) is None


def test_existing_sessions_table_gains_user_id_without_losing_rows():
    old_session = {
        "id": "existing-anonymous-session",
        "storage_consent": 1,
        "google_consent": 0,
        "created_at": 100.0,
        "last_seen_at": 120.0,
        "expires_at": 9999999999.0,
    }
    with sqlite3.connect(settings.DATABASE_PATH) as connection:
        connection.execute(
            """CREATE TABLE sessions (
                id TEXT PRIMARY KEY,
                storage_consent INTEGER NOT NULL DEFAULT 0,
                google_consent INTEGER NOT NULL DEFAULT 0,
                created_at REAL NOT NULL,
                last_seen_at REAL NOT NULL,
                expires_at REAL NOT NULL
            )"""
        )
        connection.execute(
            "INSERT INTO sessions VALUES (:id, :storage_consent, :google_consent, "
            ":created_at, :last_seen_at, :expires_at)",
            old_session,
        )

    auth_service.register("student@example.com", PASSWORD)

    with db.transaction() as connection:
        columns = {row["name"] for row in connection.execute("PRAGMA table_info(sessions)")}
        preserved = connection.execute(
            "SELECT storage_consent, google_consent, created_at, last_seen_at, expires_at "
            "FROM sessions WHERE id=?",
            (old_session["id"],),
        ).fetchone()
    assert "user_id" in columns
    assert dict(preserved) == {
        "storage_consent": 1,
        "google_consent": 0,
        "created_at": 100.0,
        "last_seen_at": 120.0,
        "expires_at": 9999999999.0,
    }
