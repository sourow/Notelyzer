"""Pydantic schemas for AI-generated handwritten whiteboard explanation pages."""
from __future__ import annotations

from pydantic import BaseModel, ConfigDict, Field, model_validator


class WhiteboardExplainRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    source_page: int = Field(default=1, ge=1, le=5000)
    mark_text: str = Field(default="", max_length=4000)
    selection: str = Field(default="", max_length=4000)
    question: str = Field(default="", max_length=2000)
    crop_base64: str | None = Field(default=None, max_length=4_500_000)
    crop_mime: str = Field(default="image/jpeg", max_length=64)
    continue_from_page_id: str | None = Field(default=None, max_length=64)


class WhiteboardEditRequest(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)

    instruction: str = Field(default="", max_length=2000)
    annotated_image_base64: str | None = Field(default=None, max_length=4_500_000)
    annotated_image_mime: str = Field(default="image/png", max_length=64)
    target_section: int | None = Field(default=None, ge=1, le=30)
    restore_title: str | None = Field(default=None, max_length=240)
    restore_notes_md: str | None = Field(default=None, max_length=12000)
    restore_diagram_svg: str | None = Field(default=None, max_length=60000)
    restore_sections_json: str | None = Field(default=None, max_length=120000)

    @model_validator(mode="after")
    def _require_instruction_or_restore(self) -> "WhiteboardEditRequest":
        is_restore = (
            self.restore_title is not None
            or self.restore_notes_md is not None
            or self.restore_diagram_svg is not None
            or self.restore_sections_json is not None
        )
        if not is_restore and not self.instruction:
            raise ValueError("Edit instruction must not be empty.")
        return self


class WhiteboardSection(BaseModel):
    number: int = 1
    heading: str = ""
    layout: str = "diagram_left_note_right"
    diagram_svg: str = ""
    bullets: list[str] = Field(default_factory=list)
    right_heading: str = ""
    right_bullets: list[str] = Field(default_factory=list)
    right_note: str = ""
    summary: str = ""


class WhiteboardBox(BaseModel):
    heading: str = ""
    body: str = ""
    bullets: list[str] = Field(default_factory=list)


class WhiteboardPageResponse(BaseModel):
    id: str
    document_id: str
    page_index: int
    source_page: int
    title: str
    prompt: str
    notes_md: str
    diagram_svg: str
    sections: list[WhiteboardSection] = Field(default_factory=list)
    boxes: list[WhiteboardBox] = Field(default_factory=list)
    has_image: bool
    image_url: str | None = None
    created_at: float


class WhiteboardListResponse(BaseModel):
    pages: list[WhiteboardPageResponse]
