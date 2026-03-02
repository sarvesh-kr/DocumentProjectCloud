import io
import re
from collections import defaultdict

import fitz
import pytesseract
from PIL import Image
from pytesseract import Output, TesseractError

from app.core.config import get_settings
from app.services.page_range_service import parse_page_range

_LANG_TOKEN = re.compile(r"^[A-Za-z0-9_]+$")
_LEGACY_RENDER_WIDTH_HINT = 760.0


def _configure_tesseract() -> None:
    settings = get_settings()
    if settings.tesseract_cmd:
        pytesseract.pytesseract.tesseract_cmd = settings.tesseract_cmd


def _normalize_ocr_languages(ocr_languages: str | None) -> str:
    settings = get_settings()
    source = ocr_languages or settings.ocr_languages or "eng+osd"
    tokens: list[str] = []
    for raw in source.replace(",", "+").split("+"):
        token = raw.strip()
        if token and _LANG_TOKEN.match(token):
            tokens.append(token)
    if not tokens:
        tokens = ["eng", "osd"]
    if "osd" not in tokens:
        tokens.append("osd")

    deduped: list[str] = []
    for token in tokens:
        if token not in deduped:
            deduped.append(token)
    return "+".join(deduped)


def _resolve_ocr_dpi(ocr_dpi: int | None) -> int:
    settings = get_settings()
    value = ocr_dpi or settings.ocr_dpi or 300
    return max(120, min(int(value), 600))


def _render_page_image(page: fitz.Page, dpi: int, clip: fitz.Rect | None = None) -> tuple[Image.Image, float]:
    zoom = max(dpi / 72.0, 1.0)
    pix = page.get_pixmap(matrix=fitz.Matrix(zoom, zoom), clip=clip, alpha=False)
    image = Image.open(io.BytesIO(pix.tobytes("png"))).convert("RGB")
    return image, zoom


def _sanitize_text(text: str) -> str:
    if not text:
        return ""
    cleaned_chars: list[str] = []
    for ch in text:
        code = ord(ch)
        if ch in ("\n", "\t") or (code >= 32 and code != 127):
            cleaned_chars.append(ch)
        else:
            cleaned_chars.append(" ")
    cleaned = "".join(cleaned_chars)
    cleaned = re.sub(r"[ \t]+", " ", cleaned)
    cleaned = re.sub(r"\n[ \t]+", "\n", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned)
    return cleaned.strip()


def _looks_garbled_text(text: str) -> bool:
    if not text:
        return False
    total = len(text)
    control_count = sum(1 for ch in text if (ord(ch) < 32 and ch not in ("\n", "\t")) or ord(ch) == 127)
    replacement_count = text.count("\ufffd")
    printable_ratio = sum(1 for ch in text if ch.isprintable() or ch in ("\n", "\t")) / max(total, 1)
    return (
        (control_count / total) > 0.01
        or (replacement_count / total) > 0.01
        or printable_ratio < 0.9
    )


def _is_usable_text(text: str) -> bool:
    normalized = _sanitize_text(text)
    if not normalized:
        return False
    if _looks_garbled_text(normalized):
        return False

    # At least one alphanumeric char across any Unicode script.
    has_alnum = any(ch.isalnum() for ch in normalized)
    if has_alnum:
        return True

    # For rare punctuation-only snippets, require a minimum length.
    return len(normalized) >= 4


def _extract_clip_words(page: fitz.Page, clip: fitz.Rect) -> str:
    words = page.get_text("words")
    selected: list[tuple] = []
    for word in words:
        if len(word) < 8:
            continue
        rect = fitz.Rect(float(word[0]), float(word[1]), float(word[2]), float(word[3]))
        if not rect.intersects(clip):
            continue
        overlap = rect & clip
        if overlap.is_empty:
            continue
        area = rect.get_area()
        if area > 0 and (overlap.get_area() / area) < 0.1:
            continue
        selected.append(word)

    if not selected:
        return ""

    selected.sort(key=lambda item: (int(item[5]), int(item[6]), int(item[7]), float(item[1]), float(item[0])))
    lines: list[str] = []
    current_key: tuple[int, int] | None = None
    current_words: list[str] = []

    for word in selected:
        line_key = (int(word[5]), int(word[6]))
        if current_key is None:
            current_key = line_key
        if line_key != current_key:
            line = " ".join(current_words).strip()
            if line:
                lines.append(line)
            current_words = []
            current_key = line_key
        current_words.append(str(word[4]))

    if current_words:
        line = " ".join(current_words).strip()
        if line:
            lines.append(line)

    return _sanitize_text("\n".join(lines).strip())


def _clamp_rect(page: fitz.Page, rect: fitz.Rect) -> fitz.Rect | None:
    page_rect = page.rect
    x0 = max(page_rect.x0, min(float(rect.x0), page_rect.x1))
    y0 = max(page_rect.y0, min(float(rect.y0), page_rect.y1))
    x1 = max(page_rect.x0, min(float(rect.x1), page_rect.x1))
    y1 = max(page_rect.y0, min(float(rect.y1), page_rect.y1))
    if x1 <= x0 or y1 <= y0:
        return None
    return fitz.Rect(x0, y0, x1, y1)


def _rect_signature(rect: fitz.Rect) -> tuple[float, float, float, float]:
    return (round(float(rect.x0), 2), round(float(rect.y0), 2), round(float(rect.x1), 2), round(float(rect.y1), 2))


def _build_region_candidates(page: fitz.Page, region: dict) -> list[fitz.Rect]:
    x = float(region["x"])
    y = float(region["y"])
    width = float(region["width"])
    height = float(region["height"])

    candidates: list[fitz.Rect] = []
    signatures: set[tuple[float, float, float, float]] = set()

    def add_candidate(rect: fitz.Rect) -> None:
        clamped = _clamp_rect(page, rect)
        if not clamped:
            return
        signature = _rect_signature(clamped)
        if signature in signatures:
            return
        signatures.add(signature)
        candidates.append(clamped)

    native = fitz.Rect(x, y, x + width, y + height)
    add_candidate(native)

    render_width = float(region.get("render_width") or 0.0)
    render_height = float(region.get("render_height") or 0.0)
    if render_width > 0 and render_height > 0:
        scale_x = page.rect.width / render_width
        scale_y = page.rect.height / render_height
        add_candidate(fitz.Rect(x * scale_x, y * scale_y, (x + width) * scale_x, (y + height) * scale_y))
    else:
        # Backward compatibility for templates created before PDF-space scaling was fixed in the UI.
        legacy_scale = page.rect.width / _LEGACY_RENDER_WIDTH_HINT
        add_candidate(
            fitz.Rect(x * legacy_scale, y * legacy_scale, (x + width) * legacy_scale, (y + height) * legacy_scale)
        )

    return candidates


def _run_ocr_data(image: Image.Image, languages: str, psm: int) -> dict:
    tried: list[str] = []
    for lang in [languages, "eng+osd"]:
        if lang in tried:
            continue
        tried.append(lang)
        try:
            return pytesseract.image_to_data(
                image,
                lang=lang,
                config=f"--oem 1 --psm {psm}",
                output_type=Output.DICT,
            )
        except TesseractError:
            continue
    return {}


def _parse_ocr_data(
    data: dict,
    *,
    scale_x: float,
    scale_y: float,
    offset_x: float = 0.0,
    offset_y: float = 0.0,
) -> tuple[str, list[dict]]:
    count = len(data.get("text", []))
    by_line: dict[tuple[int, int, int], list[tuple[int, str]]] = defaultdict(list)
    blocks: list[dict] = []

    def at(key: str, index: int, default: str = "0") -> str:
        values = data.get(key, [])
        if index < len(values):
            return str(values[index])
        return default

    def to_int(value: str, default: int = 0) -> int:
        try:
            return int(float(value))
        except ValueError:
            return default

    for i in range(count):
        text = at("text", i, "").strip()
        if not text:
            continue

        conf_raw = at("conf", i, "-1").strip()
        try:
            confidence = float(conf_raw)
        except ValueError:
            confidence = -1.0
        if confidence < 0:
            continue

        left = float(at("left", i, "0"))
        top = float(at("top", i, "0"))
        width = float(at("width", i, "0"))
        height = float(at("height", i, "0"))

        x0 = offset_x + (left / scale_x)
        y0 = offset_y + (top / scale_y)
        x1 = offset_x + ((left + width) / scale_x)
        y1 = offset_y + ((top + height) / scale_y)

        blocks.append({"bbox": [x0, y0, x1, y1], "text": text, "block_type": "ocr_word"})

        block_num = to_int(at("block_num", i, "0"))
        par_num = to_int(at("par_num", i, "0"))
        line_num = to_int(at("line_num", i, "0"))
        word_num = to_int(at("word_num", i, str(i)), default=i)
        by_line[(block_num, par_num, line_num)].append((word_num, text))

    lines: list[str] = []
    for key in sorted(by_line.keys()):
        words = " ".join(text for _, text in sorted(by_line[key], key=lambda item: item[0])).strip()
        if words:
            lines.append(words)

    return _sanitize_text("\n".join(lines).strip()), blocks


def _ocr_page(page: fitz.Page, *, ocr_languages: str, ocr_dpi: int) -> tuple[str, list[dict]]:
    _configure_tesseract()
    image, zoom = _render_page_image(page, ocr_dpi)
    for psm in (6, 11):
        data = _run_ocr_data(image, ocr_languages, psm)
        text, blocks = _parse_ocr_data(data, scale_x=zoom, scale_y=zoom)
        if text:
            return text, blocks
    return "", []


def _ocr_clip(page: fitz.Page, clip: fitz.Rect, *, ocr_languages: str, ocr_dpi: int) -> str:
    _configure_tesseract()
    image, zoom = _render_page_image(page, ocr_dpi, clip=clip)
    for psm in (6, 11):
        data = _run_ocr_data(image, ocr_languages, psm)
        text, _ = _parse_ocr_data(data, scale_x=zoom, scale_y=zoom, offset_x=clip.x0, offset_y=clip.y0)
        if text:
            return text
    return ""


def _extract_blocks(page: fitz.Page) -> tuple[str, list[dict]]:
    parsed = page.get_text("dict")
    blocks: list[dict] = []
    lines: list[str] = []
    for block in parsed.get("blocks", []):
        if block.get("type") == 0:
            block_lines: list[str] = []
            for line in block.get("lines", []):
                text = "".join(span.get("text", "") for span in line.get("spans", []))
                if text.strip():
                    block_lines.append(text)
            block_text = _sanitize_text(" ".join(block_lines).strip())
            if block_text:
                if _looks_garbled_text(block_text):
                    continue
                blocks.append(
                    {
                        "bbox": [float(v) for v in block.get("bbox", [])],
                        "text": block_text,
                        "block_type": "text",
                    }
                )
                lines.append(block_text)
    merged = _sanitize_text("\n".join(lines).strip())
    if _looks_garbled_text(merged):
        return "", []
    return merged, blocks


def _open_pdf_document(pdf_bytes: bytes, password: str | None = None) -> fitz.Document:
    doc = fitz.open(stream=pdf_bytes, filetype="pdf")
    if doc.needs_pass:
        if not password:
            doc.close()
            raise ValueError("PDF is encrypted; provide the correct password")
        authenticated = doc.authenticate(password)
        if not authenticated:
            doc.close()
            raise ValueError("PDF is encrypted; provide the correct password")
    return doc


def _merge_text_sources(primary: str, secondary: str) -> str:
    first = _sanitize_text(primary)
    second = _sanitize_text(secondary)
    if not first:
        return second
    if not second:
        return first

    merged_lines: list[str] = []
    seen: set[str] = set()
    for line in [*first.splitlines(), *second.splitlines()]:
        cleaned = line.strip()
        if not cleaned:
            continue
        marker = cleaned.casefold()
        if marker in seen:
            continue
        seen.add(marker)
        merged_lines.append(cleaned)
    return _sanitize_text("\n".join(merged_lines))


def extract_pdf_text(
    pdf_bytes: bytes,
    *,
    ocr_fallback: bool = True,
    ocr_languages: str | None = None,
    ocr_dpi: int | None = None,
    password: str | None = None,
    page_range: str | None = None,
) -> dict:
    resolved_languages = _normalize_ocr_languages(ocr_languages)
    resolved_dpi = _resolve_ocr_dpi(ocr_dpi)
    doc = _open_pdf_document(pdf_bytes, password=password)
    pages: list[dict] = []

    selected_pages = parse_page_range(page_range, doc.page_count)

    for page_number in selected_pages:
        page = doc.load_page(page_number - 1)
        text_text, text_blocks = _extract_blocks(page)
        if text_text and _looks_garbled_text(text_text):
            text_text = ""
            text_blocks = []

        ocr_text = ""
        ocr_blocks: list[dict] = []
        ocr_used = False
        if ocr_fallback:
            ocr_text, ocr_blocks = _ocr_page(page, ocr_languages=resolved_languages, ocr_dpi=resolved_dpi)
            ocr_used = bool(ocr_text)

        merged_text = _merge_text_sources(text_text, ocr_text)
        merged_blocks = [*text_blocks, *ocr_blocks]

        pages.append(
            {
                "page_number": page_number,
                "dimensions": {"width": float(page.rect.width), "height": float(page.rect.height)},
                "text": merged_text,
                "blocks": merged_blocks,
                "ocr_used": ocr_used,
            }
        )

    metadata = {
        "page_count": doc.page_count,
        "selected_pages": selected_pages,
        "page_range": page_range,
        "is_encrypted": doc.needs_pass,
        "title": doc.metadata.get("title"),
        "author": doc.metadata.get("author"),
        "extraction_mode": "text+ocr" if ocr_fallback else "text-only",
    }
    doc.close()
    return {"pages": pages, "metadata": metadata}


def extract_regions_from_template(
    pdf_bytes: bytes,
    template_regions: list[dict],
    *,
    ocr_fallback: bool = True,
    ocr_languages: str | None = None,
    ocr_dpi: int | None = None,
    password: str | None = None,
    page_range: str | None = None,
) -> dict:
    resolved_languages = _normalize_ocr_languages(ocr_languages)
    resolved_dpi = _resolve_ocr_dpi(ocr_dpi)
    doc = _open_pdf_document(pdf_bytes, password=password)
    output: dict[str, dict] = {}

    selected_pages = set(parse_page_range(page_range, doc.page_count))

    for region in template_regions:
        page_number = int(region["page_number"])
        if page_number not in selected_pages:
            continue
        page = doc.load_page(page_number - 1)

        candidates = _build_region_candidates(page, region)
        text = ""
        source = "text"
        text_candidate = ""
        for clip in candidates:
            text = _sanitize_text(_extract_clip_words(page, clip))
            if _is_usable_text(text):
                break
            text = _sanitize_text(page.get_text("text", clip=clip).strip())
            if _is_usable_text(text):
                break
            if len(text) > len(text_candidate):
                text_candidate = text
            text = ""

        best_ocr = ""
        if ocr_fallback:
            for clip in candidates:
                text = _sanitize_text(_ocr_clip(page, clip, ocr_languages=resolved_languages, ocr_dpi=resolved_dpi))
                if _is_usable_text(text):
                    best_ocr = text
                    break
                if len(text) > len(best_ocr):
                    best_ocr = text

        if _is_usable_text(text) and _is_usable_text(best_ocr):
            text = _merge_text_sources(text, best_ocr)
            source = "text+ocr"
        elif _is_usable_text(best_ocr) and not _is_usable_text(text):
            text = best_ocr
            source = "ocr"

        if not _is_usable_text(text):
            text = _sanitize_text(text_candidate)
        if not _is_usable_text(text):
            text = ""

        output[region["label"]] = {
            "value": text,
            "page_number": page_number,
            "source": source,
            "kind": region.get("kind", "text"),
        }

    doc.close()
    return output
