from pydantic import AnyHttpUrl, BaseModel, Field


class WebpageMediaExtractRequest(BaseModel):
    url: AnyHttpUrl
    timeout_ms: int = Field(default=90000, ge=5000, le=300000)
    additional_wait_ms: int = Field(default=1500, ge=0, le=15000)
    wait_for_network_idle: bool = True


class WebpageMediaItem(BaseModel):
    media_type: str
    delivery_type: str
    source: str
    original_reference: str
    resolved_url: str | None = None
    content_type: str | None = None
    status_code: int | None = None
    size_bytes: int | None = None
    sha256: str | None = None
    reference_truncated: bool = False


class WebpageMediaExtractResponse(BaseModel):
    page_url: str
    total_items: int
    items: list[WebpageMediaItem]
    warnings: list[str] = Field(default_factory=list)
