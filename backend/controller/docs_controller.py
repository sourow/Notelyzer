"""Routes for the Live /docs hub, visibility gating, and admin CRUD."""
from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile
from fastapi.responses import HTMLResponse

from controller.auth_controller import COOKIE_NAME, require_user
from models.docs import DocsSectionUpdate, DocsVisibilityUpdate
from service import auth_service, docs_service
from service.local_evidence import require_same_origin

router = APIRouter()

_FRONTEND_DIR = Path(__file__).resolve().parent.parent.parent / "frontend"

_UNAVAILABLE_HTML = """<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Documentation unavailable — Notelyzer</title>
  <link rel="stylesheet" href="/assets/css/style.css?v=20261225-editorial" />
</head>
<body class="auth-page">
  <header class="site-header">
    <div class="site-header-inner">
      <a class="brand" href="/">
        <span class="brand-mark" aria-hidden="true">N</span>
        <span>Notelyzer</span>
      </a>
    </div>
  </header>
  <main style="max-width:520px;margin:4rem auto;padding:0 1.25rem;">
    <section class="auth-card" style="text-align:center;">
      <span class="badge">Notelyzer Docs</span>
      <h2 style="margin-top:0.8rem;">Documentation is currently unavailable</h2>
      <p class="auth-intro">
        This hub is switched off or outside its scheduled viewing window.
        If you manage this workspace, sign in with your admin account to preview or publish it.
      </p>
      <div style="display:flex;justify-content:center;gap:0.6rem;margin-top:1.1rem;flex-wrap:wrap;">
        <button id="admin-signin-btn" class="btn primary" type="button">Admin sign in</button>
        <a class="btn" href="/">Workspace</a>
      </div>
    </section>
  </main>
  <script>
    (function () {
      var btn = document.getElementById("admin-signin-btn");
      if (!btn) return;
      btn.addEventListener("click", async function () {
        btn.disabled = true;
        try {
          await fetch("/api/auth/logout", {
            method: "POST",
            credentials: "same-origin",
          });
        } catch (_err) {
          // Proceed to sign-in page even if no active session existed.
        }
        window.location.assign("/login.html?next=%2Fdocs");
      });
    })();
  </script>
</body>
</html>
"""


def _optional_session_user(request: Request) -> dict | None:
    """Read session cookie directly so test overrides on require_user never grant access."""
    return auth_service.get_user_by_session(request.cookies.get(COOKIE_NAME))


def require_admin(user: dict = Depends(require_user)) -> dict:
    """Require an authenticated admin session for /docs mutations."""
    if not docs_service.is_admin_user(user):
        raise HTTPException(status_code=403, detail="Admin access required")
    return user


def _check_public_or_admin(request: Request) -> tuple[dict, bool, bool]:
    user = _optional_session_user(request)
    is_authenticated = user is not None
    is_admin = docs_service.is_admin_user(user)
    visibility = docs_service.get_visibility_payload()
    return visibility, is_admin, is_authenticated


def _serve_docs_page(request: Request) -> Response:
    visibility, is_admin, _is_authenticated = _check_public_or_admin(request)
    headers = {"Cache-Control": "no-store"}
    if not visibility["is_public"] and not is_admin:
        return HTMLResponse(_UNAVAILABLE_HTML, status_code=404, headers=headers)
    html = (_FRONTEND_DIR / "docs.html").read_text(encoding="utf-8")
    return HTMLResponse(html, status_code=200, headers=headers)


@router.get("/docs", include_in_schema=False)
def docs_page(request: Request):
    """Serve the visibility-gated Live /docs hub."""
    return _serve_docs_page(request)


@router.get("/docs.html", include_in_schema=False)
def docs_html_alias(request: Request):
    """Prevent bypassing /docs visibility gating through StaticFiles."""
    return _serve_docs_page(request)


@router.get("/api/docs-hub/public")
def docs_public(request: Request, response: Response):
    """Return pitch deck sections, team showcase, visibility status, and live metrics."""
    visibility, is_admin, is_authenticated = _check_public_or_admin(request)
    if not visibility["is_public"] and not is_admin:
        raise HTTPException(status_code=404, detail="Documentation is currently unavailable")
    response.headers["Cache-Control"] = "no-store"
    return {
        "visibility": visibility,
        "is_admin": is_admin,
        "is_authenticated": is_authenticated,
        "sections": docs_service.list_sections(),
        "team": docs_service.list_team(),
        "live": docs_service.collect_live_snapshot(
            request.app, getattr(request.app.state, "started_at", None)
        ),
    }


@router.get("/api/docs-hub/team/{member_id}/avatar")
def team_avatar(member_id: str, request: Request):
    """Stream a resized 256x256 JPEG avatar while respecting /docs visibility."""
    visibility, is_admin, _is_authenticated = _check_public_or_admin(request)
    if not visibility["is_public"] and not is_admin:
        raise HTTPException(status_code=404, detail="Documentation is currently unavailable")
    result = docs_service.get_team_avatar(member_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Avatar not found")
    data, media_type = result
    return Response(content=data, media_type=media_type, headers={"Cache-Control": "no-store"})


@router.put("/api/docs-hub/settings")
def update_docs_settings(
    req: DocsVisibilityUpdate,
    request: Request,
    response: Response,
    _admin: dict = Depends(require_admin),
):
    """Toggle /docs ON/OFF, schedule visibility windows, or edit the tagline."""
    require_same_origin(request)
    response.headers["Cache-Control"] = "no-store"
    return docs_service.update_settings(
        is_enabled=req.is_enabled,
        visible_from=req.visible_from,
        visible_until=req.visible_until,
        product_tagline=req.product_tagline,
    )


@router.put("/api/docs-hub/sections/{slug}")
def update_docs_section(
    slug: str,
    req: DocsSectionUpdate,
    request: Request,
    response: Response,
    _admin: dict = Depends(require_admin),
):
    """Create or update a YC-style pitch deck section."""
    require_same_origin(request)
    try:
        section = docs_service.upsert_section(
            slug,
            title=req.title,
            subtitle=req.subtitle,
            body=req.body,
            sort_order=req.sort_order,
        )
    except docs_service.InvalidSlugError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return section


@router.post("/api/docs-hub/sections/reset")
def reset_docs_sections(
    request: Request,
    response: Response,
    _admin: dict = Depends(require_admin),
):
    """Reset pitch deck sections back to Notelyzer defaults."""
    require_same_origin(request)
    response.headers["Cache-Control"] = "no-store"
    return {"sections": docs_service.reset_sections()}


async def _read_avatar_bytes(avatar: UploadFile | None) -> bytes | None:
    if avatar is None or not avatar.filename:
        return None
    raw = await avatar.read(docs_service.MAX_AVATAR_BYTES + 1)
    if len(raw) > docs_service.MAX_AVATAR_BYTES:
        raise HTTPException(status_code=413, detail="Avatar image must be 5 MB or smaller.")
    return raw


@router.post("/api/docs-hub/team", status_code=201)
async def add_team_member(
    request: Request,
    response: Response,
    name: str = Form(...),
    role: str = Form(...),
    email: str = Form(""),
    bio: str = Form(""),
    sort_order: int | None = Form(None),
    avatar: UploadFile | None = File(None),
    _admin: dict = Depends(require_admin),
):
    """Add a team member profile with optional auto-resized 256x256 JPEG avatar."""
    require_same_origin(request)
    avatar_bytes = await _read_avatar_bytes(avatar)
    try:
        member = docs_service.create_team_member(
            name=name,
            role=role,
            email=email,
            bio=bio,
            sort_order=sort_order,
            avatar_bytes=avatar_bytes,
        )
    except (docs_service.AvatarError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return member


@router.put("/api/docs-hub/team/{member_id}")
async def edit_team_member(
    member_id: str,
    request: Request,
    response: Response,
    name: str = Form(...),
    role: str = Form(...),
    email: str = Form(""),
    bio: str = Form(""),
    sort_order: int | None = Form(None),
    remove_avatar: bool = Form(False),
    avatar: UploadFile | None = File(None),
    _admin: dict = Depends(require_admin),
):
    """Update a team member profile and optionally replace or clear the avatar."""
    require_same_origin(request)
    avatar_bytes = await _read_avatar_bytes(avatar)
    try:
        member = docs_service.update_team_member(
            member_id,
            name=name,
            role=role,
            email=email,
            bio=bio,
            sort_order=sort_order,
            avatar_bytes=avatar_bytes,
            remove_avatar=remove_avatar,
        )
    except FileNotFoundError:
        raise HTTPException(status_code=404, detail="Team member not found") from None
    except (docs_service.AvatarError, ValueError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    response.headers["Cache-Control"] = "no-store"
    return member


@router.delete("/api/docs-hub/team/{member_id}", status_code=204)
def remove_team_member(
    member_id: str,
    request: Request,
    _admin: dict = Depends(require_admin),
):
    """Delete a team member profile."""
    require_same_origin(request)
    if not docs_service.delete_team_member(member_id):
        raise HTTPException(status_code=404, detail="Team member not found")
    return Response(status_code=204, headers={"Cache-Control": "no-store"})
