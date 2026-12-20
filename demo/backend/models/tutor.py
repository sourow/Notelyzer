"""Pydantic request/response schemas for the tutor ask route."""

from pydantic import BaseModel, Field


class AskRequest(BaseModel):
    document_id: str
    page: int
    question: str
    selection: str = ""
