from datetime import datetime

from pydantic import BaseModel, ConfigDict, Field


class ExtractionRegion(BaseModel):
    label: str = Field(min_length=1, max_length=120)
    page_number: int = Field(ge=1)
    x: float = Field(ge=0)
    y: float = Field(ge=0)
    width: float = Field(gt=0)
    height: float = Field(gt=0)
    kind: str = "text"
    render_width: float | None = Field(default=None, gt=0)
    render_height: float | None = Field(default=None, gt=0)
    pdf_width: float | None = Field(default=None, gt=0)
    pdf_height: float | None = Field(default=None, gt=0)


class TemplateCreate(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    description: str | None = None
    regions: list[ExtractionRegion]


class TemplateOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    name: str
    description: str | None
    regions: list[dict]
    created_at: datetime
    updated_at: datetime


class TemplateExtractionResult(BaseModel):
    template_id: str
    results: dict
