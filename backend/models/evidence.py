"""Request and result for the optional post-answer term helper."""
from pydantic import BaseModel


class TermHintRequest(BaseModel):
    transcript: str


class TermHintResponse(BaseModel):
    term: str | None
