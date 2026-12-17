"""HTTP registration, login, session cookie, and API gate contracts."""
import pytest
from fastapi.testclient import TestClient

from app import app


EMAIL = "student@example.com"
PASSWORD = "a-long-test-password"


@pytest.fixture
def client():
    # Legacy tests receive an isolated identity in conftest. These tests
    # deliberately exercise the real authentication dependency instead.
    app.dependency_overrides.clear()
    with TestClient(app) as test_client:
        yield test_client
    app.dependency_overrides.clear()


def _register(client, email=EMAIL, password=PASSWORD):
    return client.post(
        "/api/auth/register",
        json={"email": email, "password": password},
    )


def test_register_returns_public_user_and_session_cookie(client):
    response = _register(client, "  Student@Example.com  ")

    assert response.status_code == 201
    assert response.json() == {
        "id": response.json()["id"],
        "email": "student@example.com",
    }
    assert "password" not in response.text
    assert client.cookies.get("notelyzer_session")
    cookie = response.headers["set-cookie"]
    assert "HttpOnly" in cookie
    assert "SameSite=lax" in cookie
    assert "Path=/" in cookie
    assert "Max-Age=604800" in cookie
    assert "Secure" not in cookie
    assert response.headers["cache-control"] == "no-store"

    current = client.get("/api/auth/me")
    assert current.status_code == 200
    assert current.json() == response.json()


def test_secure_cookie_is_used_on_https():
    app.dependency_overrides.clear()
    with TestClient(app, base_url="https://testserver") as client:
        response = _register(client)

    assert response.status_code == 201
    assert "Secure" in response.headers["set-cookie"]


def test_duplicate_normalized_email_returns_409(client):
    assert _register(client).status_code == 201

    duplicate = _register(client, " STUDENT@example.com ")

    assert duplicate.status_code == 409
    assert duplicate.json() == {"detail": "Email already registered"}


def test_login_rejects_bad_credentials_and_rotates_valid_sessions(client):
    registration = _register(client)
    registration_token = client.cookies.get("notelyzer_session")

    wrong_password = client.post(
        "/api/auth/login",
        json={"email": EMAIL, "password": "wrong-password"},
    )
    unknown_user = client.post(
        "/api/auth/login",
        json={"email": "unknown@example.com", "password": PASSWORD},
    )
    assert wrong_password.status_code == 401
    assert unknown_user.status_code == 401
    assert wrong_password.json() == unknown_user.json() == {
        "detail": "Invalid email or password"
    }

    login = client.post(
        "/api/auth/login",
        json={"email": " STUDENT@example.com ", "password": PASSWORD},
    )
    assert login.status_code == 200
    assert login.json() == registration.json()
    assert client.cookies.get("notelyzer_session") != registration_token


def test_logout_clears_cookie_and_revokes_server_session(client):
    _register(client)
    token = client.cookies.get("notelyzer_session")

    response = client.post("/api/auth/logout")

    assert response.status_code == 204
    assert client.get("/api/auth/me").status_code == 401
    client.cookies.set("notelyzer_session", token)
    assert client.get("/api/auth/me").status_code == 401


def test_missing_or_invalid_session_returns_401(client):
    assert client.get("/api/auth/me").status_code == 401
    client.cookies.set("notelyzer_session", "not-a-real-session")
    assert client.get("/api/auth/me").status_code == 401


def test_business_routes_require_authentication(client):
    assert client.get("/api/usage").status_code == 401
    assert client.post("/api/documents/upload").status_code == 401
    assert client.get("/api/documents/0123456789ab/file").status_code == 401


def test_authenticated_user_can_use_existing_routes(client):
    _register(client)

    assert client.get("/api/usage").status_code == 200


def test_health_remains_public(client):
    response = client.get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}
