"""Pydantic schemas for the Live /docs hub and admin controls."""
from __future__ import annotations

from datetime import datetime, timezone

from pydantic import BaseModel, Field, field_validator, model_validator


def parse_iso_utc(value: str | None) -> datetime | None:
    """Parse an ISO-8601 timestamp string into a timezone-aware UTC datetime."""
    if value is None:
        return None
    cleaned = value.strip()
    if not cleaned:
        return None
    normalized = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
    try:
        parsed = datetime.fromisoformat(normalized)
    except ValueError as exc:
        raise ValueError("Invalid ISO-8601 timestamp") from exc
    if parsed.tzinfo is None:
        return parsed.replace(tzinfo=timezone.utc)
    return parsed.astimezone(timezone.utc)


def format_iso_utc(value: datetime | None) -> str | None:
    """Serialize a UTC datetime as a canonical ISO-8601 Z string."""
    if value is None:
        return None
    return value.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


class DocsVisibilityUpdate(BaseModel):
    is_enabled: bool
    visible_from: str | None = None
    visible_until: str | None = None
    product_tagline: str | None = Field(default=None, max_length=200)

    @field_validator("visible_from", "visible_until")
    @classmethod
    def _validate_iso(cls, value: str | None) -> str | None:
        if value is None or not value.strip():
            return None
        return format_iso_utc(parse_iso_utc(value))

    @model_validator(mode="after")
    def _validate_window(self) -> DocsVisibilityUpdate:
        start = parse_iso_utc(self.visible_from)
        end = parse_iso_utc(self.visible_until)
        if start is not None and end is not None and start >= end:
            raise ValueError("visible_from must be earlier than visible_until")
        return self


class DocsSectionUpdate(BaseModel):
    title: str = Field(min_length=1, max_length=120)
    subtitle: str = Field(default="", max_length=240)
    body: str = Field(min_length=1, max_length=8000)
    sort_order: int | None = Field(default=None, ge=0, le=1000)

    @field_validator("title", "body")
    @classmethod
    def _strip_required(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Value must not be blank")
        return cleaned

    @field_validator("subtitle")
    @classmethod
    def _strip_optional(cls, value: str) -> str:
        return value.strip()


class TeamMemberOut(BaseModel):
    id: str
    name: str
    role: str
    email: str = ""
    bio: str = ""
    has_avatar: bool
    avatar_url: str | None = None
    sort_order: int = 0
