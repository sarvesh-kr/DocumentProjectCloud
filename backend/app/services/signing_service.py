import base64
import contextlib
import importlib
import inspect
import io
import tempfile
import threading
from pathlib import Path
from uuid import uuid4

from pypdf import PdfReader, PdfWriter
from pyhanko.pdf_utils.incremental_writer import IncrementalPdfFileWriter
from pyhanko.pdf_utils import generic
from pyhanko.sign import fields, signers
from reportlab.lib.utils import ImageReader
from reportlab.pdfgen import canvas

from app.schemas.pdf import SignRequest


_PYHANKO_VENDOR_LOCK = threading.Lock()


def _has_visual_signature(payload: SignRequest) -> bool:
    return bool((payload.typed_signature or "").strip() or (payload.signature_image_base64 or "").strip())


def _signature_overlay(
    page_width: float,
    page_height: float,
    x: float,
    y: float,
    width: float,
    height: float,
    signer_name: str,
    typed_signature: str | None,
    signature_image_base64: str | None,
) -> bytes:
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=(page_width, page_height))
    pdf.setStrokeColorRGB(0.2, 0.2, 0.2)
    pdf.rect(x, y, width, height, stroke=1, fill=0)
    pdf.setFont("Helvetica", 9)
    pdf.drawString(x + 8, y + height - 14, f"Signed by: {signer_name}")

    typed = (typed_signature or "").strip()
    if typed:
        pdf.setFont("Helvetica-Oblique", 16)
        pdf.drawString(x + 8, y + max(10, height / 2), typed)

    image_b64 = (signature_image_base64 or "").strip()
    if image_b64:
        raw = base64.b64decode(image_b64.split(",")[-1])
        image = ImageReader(io.BytesIO(raw))
        pdf.drawImage(
            image,
            x + 8,
            y + 8,
            width=max(width - 16, 10),
            height=max(height - 28, 10),
            preserveAspectRatio=True,
            mask="auto",
            anchor="c",
        )

    pdf.save()
    buffer.seek(0)
    return buffer.read()


def _add_visual_signature(pdf_bytes: bytes, payload: SignRequest) -> bytes:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    writer = PdfWriter()
    writer.clone_document_from_reader(reader)

    page_index = payload.position.page_number - 1
    page = writer.pages[page_index]
    page_width = float(page.mediabox.width)
    page_height = float(page.mediabox.height)

    overlay_bytes = _signature_overlay(
        page_width=page_width,
        page_height=page_height,
        x=payload.position.x,
        y=payload.position.y,
        width=payload.position.width,
        height=payload.position.height,
        signer_name=payload.signer_name,
        typed_signature=payload.typed_signature,
        signature_image_base64=payload.signature_image_base64,
    )

    overlay = PdfReader(io.BytesIO(overlay_bytes))
    page.merge_page(overlay.pages[0])

    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def _resolve_signature_box(payload: SignRequest) -> tuple[float, float, float, float]:
    if payload.show_signature_message:
        return (
            payload.position.x,
            payload.position.y,
            payload.position.x + payload.position.width,
            payload.position.y + payload.position.height,
        )

    hidden_x = -500.0
    hidden_y = -500.0
    hidden_width = 120.0
    hidden_height = 24.0
    return (hidden_x, hidden_y, hidden_x + hidden_width, hidden_y + hidden_height)


def _hidden_signature_box() -> tuple[float, float, float, float]:
    hidden_x = -500.0
    hidden_y = -500.0
    hidden_width = 120.0
    hidden_height = 24.0
    return (hidden_x, hidden_y, hidden_x + hidden_width, hidden_y + hidden_height)


def _create_incremental_writer(stream: io.BytesIO) -> IncrementalPdfFileWriter:
    try:
        return IncrementalPdfFileWriter(stream, strict=False)
    except TypeError:
        return IncrementalPdfFileWriter(stream)


def _set_pdf_producer_metadata(writer: IncrementalPdfFileWriter) -> None:
    try:
        info_obj = writer.trailer_view.raw_get("/Info")
        if isinstance(info_obj, generic.IndirectObject):
            info_dict = info_obj.get_object()
        elif isinstance(info_obj, generic.DictionaryObject):
            info_dict = info_obj
        else:
            info_dict = generic.DictionaryObject()

        info_dict[generic.NameObject("/Producer")] = generic.TextStringObject("Document Forge Cloud")
        writer.set_info(info_dict)
    except Exception:
        pass


@contextlib.contextmanager
def _override_pyhanko_vendor(vendor: str):
    from pyhanko.pdf_utils.metadata import model

    with _PYHANKO_VENDOR_LOCK:
        original_vendor = model.VENDOR
        model.VENDOR = vendor
        try:
            yield
        finally:
            model.VENDOR = original_vendor


def _build_thin_border_stamp_style():
    try:
        stamp_module = importlib.import_module("pyhanko.stamp")
        text_stamp_style_cls = getattr(stamp_module, "TextStampStyle", None)
        if text_stamp_style_cls is None:
            return None

        stamp_signature = inspect.signature(text_stamp_style_cls)
        stamp_kwargs = {
            "border_width": 1,
            "background": None,
            "stamp_text": "Digitally signed by %(signer)s.\nTimestamp: %(ts)s.",
        }
        if "background_opacity" in stamp_signature.parameters:
            stamp_kwargs["background_opacity"] = 0

        return text_stamp_style_cls(**stamp_kwargs)
    except Exception:
        return None


def _is_stream_decompression_error(exc: Exception) -> bool:
    message = str(exc).lower()
    return (
        "decompress" in message
        and ("truncated stream" in message or "incomplete" in message or "error -5" in message)
    )


def _decrypt_pdf_if_needed(pdf_bytes: bytes, pdf_password: str | None = None) -> bytes:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    if not reader.is_encrypted:
        return pdf_bytes

    try:
        decrypt_result = reader.decrypt(pdf_password or "")
    except Exception as exc:
        raise ValueError("PDF is encrypted and could not be decrypted") from exc

    if decrypt_result == 0:
        raise ValueError("PDF is encrypted; provide the correct password")

    writer = PdfWriter()
    writer.clone_document_from_reader(reader)
    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def sign_pdf(
    pdf_bytes: bytes,
    payload: SignRequest,
    cert_pfx_bytes: bytes | None = None,
    cert_password: str | None = None,
    pdf_password: str | None = None,
) -> bytes:
    base_pdf_bytes = _decrypt_pdf_if_needed(pdf_bytes, pdf_password=pdf_password)
    output_pdf = _add_visual_signature(base_pdf_bytes, payload) if _has_visual_signature(payload) else base_pdf_bytes

    if not payload.cert_pfx_path and not cert_pfx_bytes:
        return output_pdf

    cert_path: Path | None = None
    temp_cert_file = None
    if cert_pfx_bytes:
        temp_cert_file = tempfile.NamedTemporaryFile(suffix=".pfx", delete=False)
        temp_cert_file.write(cert_pfx_bytes)
        temp_cert_file.flush()
        temp_cert_file.close()
        cert_path = Path(temp_cert_file.name)
    else:
        cert_path = Path(payload.cert_pfx_path or "")
        if not cert_path.is_file():
            raise ValueError("Certificate file not found on backend host path")

    try:
        def _sign_with_writer(
            source_pdf_bytes: bytes,
            apply_stamp_style: bool,
            force_hidden_signature: bool,
        ) -> bytes:
            in_buf = io.BytesIO(source_pdf_bytes)
            writer = _create_incremental_writer(in_buf)
            _set_pdf_producer_metadata(writer)
            field_name = (
                payload.signature_field_name
                if payload.signature_field_name and payload.signature_field_name != "Signature1"
                else f"Signature_{uuid4().hex[:10]}"
            )
            signature_box = _hidden_signature_box() if force_hidden_signature else _resolve_signature_box(payload)
            sig_field_spec = fields.SigFieldSpec(
                sig_field_name=field_name,
                on_page=payload.position.page_number - 1,
                box=signature_box,
            )
            try:
                fields.append_signature_field(writer, sig_field_spec)
            except Exception:
                field_name = f"Signature_{uuid4().hex[:10]}"
                fields.append_signature_field(
                    writer,
                    fields.SigFieldSpec(
                        sig_field_name=field_name,
                        on_page=payload.position.page_number - 1,
                        box=signature_box,
                    ),
                )

            try:
                passphrase = cert_password if cert_password is not None else payload.cert_pfx_password
                signer = signers.SimpleSigner.load_pkcs12(
                    pfx_file=str(cert_path),
                    passphrase=passphrase.encode("utf-8") if passphrase else None,
                )
            except Exception as exc:
                raise ValueError("Invalid PKCS#12 file or password") from exc

            if signer is None:
                raise ValueError("Could not load signer from PKCS#12 file")
            if getattr(signer, "signing_cert", None) is None:
                raise ValueError("PKCS#12 file has no signing certificate")
            if getattr(signer, "signing_key", None) is None:
                raise ValueError("PKCS#12 file has no private key")

            metadata = signers.PdfSignatureMetadata(
                field_name=field_name,
                reason=payload.reason,
                location=payload.location,
                name=payload.signer_name,
            )
            pdf_signer_kwargs = {"signature_meta": metadata, "signer": signer}
            stamp_style = _build_thin_border_stamp_style() if apply_stamp_style else None
            if stamp_style is not None:
                pdf_signer_kwargs["stamp_style"] = stamp_style
            pdf_signer = signers.PdfSigner(**pdf_signer_kwargs)
            output = io.BytesIO()
            with _override_pyhanko_vendor("Document Forge Cloud"):
                pdf_signer.sign_pdf(writer, output=output)
            return output.getvalue()

        try:
            return _sign_with_writer(
                output_pdf,
                apply_stamp_style=True,
                force_hidden_signature=False,
            )
        except Exception as exc:
            if not _is_stream_decompression_error(exc):
                raise

            try:
                return _sign_with_writer(
                    output_pdf,
                    apply_stamp_style=False,
                    force_hidden_signature=False,
                )
            except Exception as second_exc:
                if not _is_stream_decompression_error(second_exc):
                    raise

                return _sign_with_writer(
                    output_pdf,
                    apply_stamp_style=False,
                    force_hidden_signature=True,
                )
    finally:
        if temp_cert_file and cert_path and cert_path.exists():
            cert_path.unlink(missing_ok=True)
