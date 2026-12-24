"""API schemas for per-document local-LLM conversation memory."""
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class MemoryTurn(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    role: Literal["user", "assistant"]
    page: int = Field(strict=True, ge=1)
    text: str = Field(min_length=1, max_length=4000)


class MemoryUpdateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    turns: list[MemoryTurn] = Field(min_length=1, max_length=10)


class MemoryResponse(BaseModel):
    summary: str | None = None
    turn_count: int = 0
    updated_at: float | None = None
