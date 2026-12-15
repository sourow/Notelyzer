"""Browser access checks for the opt-in laptop APIs."""

from fastapi import HTTPException, Request


def require_same_origin(request: Request) -> None:
    site = request.headers.get("sec-fetch-site")
    origin = request.headers.get("origin")
    if site not in (None, "same-origin") or (
        origin is not None and origin != f"{request.url.scheme}://{request.url.netloc}"
    ):
        raise HTTPException(403, "Open the tutor on the same origin")
