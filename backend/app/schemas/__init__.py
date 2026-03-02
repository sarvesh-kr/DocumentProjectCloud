from app.schemas.api_key import APIKeyCreate, APIKeyCreateResponse, APIKeyOut
from app.schemas.auth import TokenResponse, UserCreate, UserLogin, UserOut
from app.schemas.common import MessageResponse
from app.schemas.image import ImageMetadataEntry, ImageMetadataResponse
from app.schemas.media import (
    WebpageMediaExtractRequest,
    WebpageMediaExtractResponse,
    WebpageMediaItem,
)
from app.schemas.pdf import (
    ExtractResponse,
    FillFormRequest,
    HtmlToPdfRequest,
    SignRequest,
    WebpageToPdfRequest,
)
from app.schemas.template import ExtractionRegion, TemplateCreate, TemplateOut

__all__ = [
    "APIKeyCreate",
    "APIKeyCreateResponse",
    "APIKeyOut",
    "ExtractResponse",
    "ExtractionRegion",
    "FillFormRequest",
    "HtmlToPdfRequest",
    "ImageMetadataEntry",
    "ImageMetadataResponse",
    "WebpageMediaExtractRequest",
    "WebpageMediaExtractResponse",
    "WebpageMediaItem",
    "MessageResponse",
    "SignRequest",
    "TemplateCreate",
    "TemplateOut",
    "TokenResponse",
    "UserCreate",
    "UserLogin",
    "UserOut",
    "WebpageToPdfRequest",
]

