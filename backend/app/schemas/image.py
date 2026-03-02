from pydantic import BaseModel, Field


class ImageMetadataEntry(BaseModel):
    section: str
    key: str
    value: str


class ImageMetadataResponse(BaseModel):
    filename: str | None = None
    size_bytes: int
    detected_format: str | None = None
    detected_mime: str | None = None
    hashes: dict[str, str] = Field(default_factory=dict)
    entries: list[ImageMetadataEntry] = Field(default_factory=list)
    warnings: list[str] = Field(default_factory=list)
