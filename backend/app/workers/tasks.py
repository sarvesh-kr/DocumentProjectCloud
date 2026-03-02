import asyncio
import base64

from app.schemas.media import WebpageMediaExtractRequest
from app.schemas.pdf import HtmlToPdfRequest, SignRequest, WebpageToPdfRequest
from app.services.extract_service import extract_pdf_text, extract_regions_from_template
from app.services.form_service import detect_form_fields, fill_form, protect_pdf
from app.services.image_metadata_service import extract_image_metadata
from app.services.render_service import html_to_pdf, webpage_to_pdf
from app.services.signing_service import sign_pdf
from app.services.webpage_media_service import extract_webpage_media
from app.workers.celery_app import celery_app


def _to_pdf_result(pdf_bytes: bytes, filename: str) -> dict:
    return {
        "result_type": "pdf",
        "filename": filename,
        "content_base64": base64.b64encode(pdf_bytes).decode("utf-8"),
    }


def _to_json_result(data: dict) -> dict:
    return {
        "result_type": "json",
        "data": data,
    }


@celery_app.task(name="pdf.render_html_to_pdf")
def render_html_to_pdf_task(payload: dict) -> dict:
    req = HtmlToPdfRequest(**payload)
    pdf_bytes = asyncio.run(html_to_pdf(req))
    return _to_pdf_result(pdf_bytes, "rendered.pdf")


@celery_app.task(name="pdf.webpage_to_pdf")
def webpage_to_pdf_task(payload: dict) -> dict:
    req = WebpageToPdfRequest(**payload)
    pdf_bytes = asyncio.run(webpage_to_pdf(req))
    return _to_pdf_result(pdf_bytes, "webpage.pdf")


@celery_app.task(name="pdf.extract_pdf_text")
def extract_pdf_text_task(payload: dict) -> dict:
    raw_pdf = base64.b64decode(payload["pdf_base64"])
    parsed = extract_pdf_text(
        raw_pdf,
        ocr_fallback=bool(payload.get("ocr_fallback", True)),
        ocr_languages=payload.get("ocr_languages"),
        ocr_dpi=payload.get("ocr_dpi"),
        password=payload.get("password"),
        page_range=payload.get("page_range"),
    )
    return _to_json_result(parsed)


@celery_app.task(name="pdf.detect_form_fields")
def detect_form_fields_task(payload: dict) -> dict:
    raw_pdf = base64.b64decode(payload["pdf_base64"])
    fields = detect_form_fields(raw_pdf, password=payload.get("password"))
    return _to_json_result({"fields": fields, "count": len(fields)})


@celery_app.task(name="pdf.fill_form")
def fill_form_task(payload: dict) -> dict:
    raw_pdf = base64.b64decode(payload["pdf_base64"])
    output = fill_form(
        raw_pdf,
        payload.get("fields", {}),
        payload.get("dynamic_fields", []),
        password=payload.get("password"),
    )
    return _to_pdf_result(output, "filled.pdf")


@celery_app.task(name="pdf.protect_pdf")
def protect_pdf_task(payload: dict) -> dict:
    raw_pdf = base64.b64decode(payload["pdf_base64"])
    output = protect_pdf(raw_pdf, payload.get("password", ""))
    return _to_pdf_result(output, "protected.pdf")


@celery_app.task(name="pdf.sign_pdf")
def sign_pdf_task(payload: dict) -> dict:
    raw_pdf = base64.b64decode(payload["pdf_base64"])
    cert_bytes = payload.get("cert_base64")
    cert_raw = base64.b64decode(cert_bytes) if cert_bytes else None
    sign_payload = SignRequest.model_validate(payload["sign_payload"])
    output = sign_pdf(
        raw_pdf,
        sign_payload,
        cert_raw,
        payload.get("cert_password"),
        payload.get("pdf_password"),
    )
    return _to_pdf_result(output, "signed.pdf")


@celery_app.task(name="templates.extract")
def template_extract_task(payload: dict) -> dict:
    raw_pdf = base64.b64decode(payload["pdf_base64"])
    results = extract_regions_from_template(
        raw_pdf,
        payload["regions"],
        ocr_fallback=bool(payload.get("ocr_fallback", True)),
        ocr_languages=payload.get("ocr_languages"),
        ocr_dpi=payload.get("ocr_dpi"),
        password=payload.get("password"),
        page_range=payload.get("page_range"),
    )
    return _to_json_result({"template_id": payload["template_id"], "results": results})


@celery_app.task(name="images.metadata")
def image_metadata_task(payload: dict) -> dict:
    raw_image = base64.b64decode(payload["image_base64"])
    parsed = extract_image_metadata(raw_image, filename=payload.get("filename"))
    return _to_json_result(parsed.model_dump())


@celery_app.task(name="webpage_media.extract")
def webpage_media_extract_task(payload: dict) -> dict:
    req = WebpageMediaExtractRequest(**payload)
    parsed = asyncio.run(extract_webpage_media(req))
    return _to_json_result(parsed.model_dump())

