"""Registration, login, current-user, and logout routes."""
from fastapi import APIRouter, Depends, HTTPException, Request, Response

from models.auth import LoginRequest, RegisterRequest, UserResponse
from service import auth_service

router = APIRouter()

COOKIE_NAME = "notelyzer_session"


def require_user(request: Request):
    """Authenticate one request without changing existing route signatures."""
    user = auth_service.get_user_by_session(request.cookies.get(COOKIE_NAME))
    if user is None:
        raise HTTPException(status_code=401, detail="Not authenticated")
    request.state.user = user
    return user


def _set_session_cookie(request: Request, response: Response, token: str) -> None:
    response.set_cookie(
        COOKIE_NAME,
        token,
        max_age=auth_service.SESSION_TTL_SECONDS,
        path="/",
        secure=request.url.scheme == "https",
        httponly=True,
        samesite="lax",
    )
    response.headers["Cache-Control"] = "no-store"


@router.post("/api/auth/register", response_model=UserResponse, status_code=201)
def register(req: RegisterRequest, request: Request, response: Response):
    try:
        user, token = auth_service.register(req.email, req.password)
    except auth_service.AccountExists as exc:
        raise HTTPException(status_code=409, detail="Email already registered") from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid email") from exc
    _set_session_cookie(request, response, token)
    return user


@router.post("/api/auth/login", response_model=UserResponse)
def login(req: LoginRequest, request: Request, response: Response):
    result = auth_service.login(req.email, req.password)
    if result is None:
        raise HTTPException(status_code=401, detail="Invalid email or password")
    user, token = result
    _set_session_cookie(request, response, token)
    return user


@router.get("/api/auth/me", response_model=UserResponse)
def me(response: Response, user: dict = Depends(require_user)):
    response.headers["Cache-Control"] = "no-store"
    return user


@router.post("/api/auth/logout", status_code=204)
def logout(request: Request, response: Response):
    auth_service.logout(request.cookies.get(COOKIE_NAME))
    response.delete_cookie(
        COOKIE_NAME,
        path="/",
        secure=request.url.scheme == "https",
        httponly=True,
        samesite="lax",
    )
    response.headers["Cache-Control"] = "no-store"
