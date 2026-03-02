import io

from pypdf import PdfReader, PdfWriter


def resolve_creator_name(email: str | None = None, explicit_name: str | None = None) -> str:
    direct = (explicit_name or "").strip()
    if direct:
        return direct

    return "Document Forge Cloud"


def apply_standard_pdf_metadata(pdf_bytes: bytes, creator: str | None = None) -> bytes:
    try:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        writer = PdfWriter()
        writer.clone_document_from_reader(reader)

        metadata: dict[str, str] = {}
        if reader.metadata:
            for key, value in reader.metadata.items():
                if not key or not str(key).startswith("/"):
                    continue
                if value is None:
                    continue
                metadata[str(key)] = str(value)

        metadata["/Producer"] = "Document Forge Cloud"
        metadata["/Creator"] = (creator or "Document Forge Cloud").strip() or "Document Forge Cloud"

        writer.add_metadata(metadata)
        output = io.BytesIO()
        writer.write(output)
        return output.getvalue()
    except Exception:
        return pdf_bytes
