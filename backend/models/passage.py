"""API contract for source lookup in one open upload."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator


class PassageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    query: str = Field(min_length=1, max_length=240)
    scope: Literal["earlier_pages", "open_document"]
    anchor_page: int = Field(strict=True, ge=1)
    term_hint: str | None = Field(default=None, min_length=1, max_length=320)

    @field_validator("term_hint")
    @classmethod
    def check_term_length(cls, value: str | None) -> str | None:
        if value is not None and len(value.split()) > 5:
            raise ValueError("term_hint must contain at most five words")
        return value


class Passage(BaseModel):
    page: int
    start: int
    end: int
    quote: str


class PassageResult(BaseModel):
    status: Literal["found", "no_match", "no_text", "unavailable"]
    passages: list[Passage] = Field(default_factory=list)
