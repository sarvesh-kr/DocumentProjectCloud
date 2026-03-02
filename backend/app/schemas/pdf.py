from typing import Literal
from datetime import datetime

from pydantic import AnyHttpUrl, BaseModel, Field, model_validator


class Margins(BaseModel):
    top: str = "0.5in"
    right: str = "0.5in"
    bottom: str = "0.5in"
    left: str = "0.5in"


class HtmlToPdfRequest(BaseModel):
    html: str = Field(min_length=1)
    page_format: str | None = "A4"
    width: str | None = None
    height: str | None = None
    landscape: bool = False
    print_background: bool = True
    prefer_css_page_size: bool = True
    display_header_footer: bool = False
    header_template: str | None = None
    footer_template: str | None = None
    margin: Margins = Field(default_factory=Margins)


class BrowserCookie(BaseModel):
    name: str
    value: str
    domain: str
    path: str = "/"
    secure: bool = True
    httpOnly: bool = True


class WebpageToPdfRequest(BaseModel):
    url: AnyHttpUrl
    page_format: str | None = "A4"
    width: str | None = None
    height: str | None = None
    landscape: bool = False
    mobile_viewport: bool = False
    viewport_width: int = 1440
    viewport_height: int = 900
    wait_for_network_idle: bool = False
    wait_until: Literal["domcontentloaded", "load", "networkidle", "commit"] = "domcontentloaded"
    media_type: Literal["screen", "print"] = "screen"
    wait_for_selector: str | None = None
    additional_wait_ms: int = 1200
    readiness_timeout_ms: int = Field(default=90000, ge=5000, le=300000)
    dismiss_overlays: bool = True
    auto_scroll: bool = True
    scroll_step_px: int = Field(default=1200, ge=100, le=5000)
    scroll_delay_ms: int = Field(default=250, ge=0, le=5000)
    max_scroll_passes: int = Field(default=30, ge=1, le=200)
    cookies: list[BrowserCookie] = Field(default_factory=list)
    user_agent: str | None = None
    header_template: str | None = None
    footer_template: str | None = None
    margin: Margins = Field(default_factory=Margins)


class ExtractionBlock(BaseModel):
    bbox: list[float]
    text: str
    block_type: str


class ExtractionPage(BaseModel):
    page_number: int
    dimensions: dict[str, float]
    text: str
    blocks: list[ExtractionBlock]
    ocr_used: bool = False


class ExtractResponse(BaseModel):
    pages: list[ExtractionPage]
    metadata: dict


class DynamicField(BaseModel):
    page_number: int = Field(ge=1)
    x: float
    y: float
    value: str
    font_size: int = 11


class FillFormRequest(BaseModel):
    fields: dict[str, str | int | bool]
    dynamic_fields: list[DynamicField] = Field(default_factory=list)


class SignaturePosition(BaseModel):
    page_number: int = Field(ge=1)
    x: float
    y: float
    width: float = 200
    height: float = 60


class SignRequest(BaseModel):
    signer_name: str = Field(min_length=1)
    use_digital_signature: bool = True
    reason: str | None = None
    location: str | None = None
    typed_signature: str | None = None
    signature_image_base64: str | None = None
    position: SignaturePosition
    cert_pfx_path: str | None = None
    cert_pfx_password: str | None = None
    certificate_id: str | None = None
    show_signature_message: bool = True
    signature_field_name: str = "Signature1"

    @model_validator(mode="after")
    def validate_visual_mode_input(self) -> "SignRequest":
        has_typed = bool((self.typed_signature or "").strip())
        has_drawn = bool((self.signature_image_base64 or "").strip())

        if has_typed and has_drawn:
            raise ValueError("Provide only one of typed_signature or signature_image_base64")

        if not self.use_digital_signature:
            if not has_typed and not has_drawn:
                raise ValueError(
                    "When use_digital_signature is false, provide typed_signature or signature_image_base64"
                )
        return self


class SigningCertificateSummary(BaseModel):
    id: str
    source: str
    original_filename: str | None = None
    subject: str | None = None
    not_valid_after: datetime | None = None
    is_active: bool
    created_at: datetime
    last_used_at: datetime | None = None
