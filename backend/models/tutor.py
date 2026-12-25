"""Pydantic request/response schemas for tutor and session turn routes."""

from pydantic import BaseModel, Field, field_validator


class AskRequest(BaseModel):
    document_id: str
    page: int
    question: str
    selection: str = ""


class TurnExchangeRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=16000)
    answer: str = Field(..., min_length=1, max_length=16000)

    @field_validator("question", "answer")
    @classmethod
    def _non_blank(cls, value: str) -> str:
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("must not be empty")
        return cleaned
