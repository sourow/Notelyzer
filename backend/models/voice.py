"""Pydantic request schemas for the voice routes (Spec §6)."""

from pydantic import BaseModel, Field


class SpeakRequest(BaseModel):
    text: str = Field(min_length=1, max_length=4000)
