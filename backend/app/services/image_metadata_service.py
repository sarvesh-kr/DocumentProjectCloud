import hashlib
import io
import json
import math
import struct
import tempfile
import xml.etree.ElementTree as ET
import zlib
from collections import Counter
from pathlib import Path

import exifread
from hachoir.metadata import extractMetadata
from hachoir.parser import createParser
from PIL import ExifTags, Image

from app.schemas.image import ImageMetadataEntry, ImageMetadataResponse


def _looks_like_svg(data: bytes) -> bool:
    try:
        head = data[:4096].decode("utf-8", errors="ignore").lower().lstrip()
    except Exception:
        return False
    if not head:
        return False
    return head.startswith("<svg") or head.startswith("<?xml") and "<svg" in head


def _guess_format_from_magic(data: bytes) -> tuple[str | None, str | None]:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "PNG", "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "JPEG", "image/jpeg"
    if data.startswith((b"GIF87a", b"GIF89a")):
        return "GIF", "image/gif"
    if data.startswith(b"BM"):
        return "BMP", "image/bmp"
    if data.startswith((b"II*\x00", b"MM\x00*")):
        return "TIFF", "image/tiff"
    if len(data) > 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "WEBP", "image/webp"
    if data.startswith(b"\x00\x00\x01\x00"):
        return "ICO", "image/x-icon"
    if _looks_like_svg(data):
        return "SVG", "image/svg+xml"
    return None, None


def _as_text(value: object) -> str:
    if value is None:
        return ""
    if isinstance(value, (str, int, float, bool)):
        return str(value)
    try:
        return json.dumps(value, ensure_ascii=False, default=str)
    except Exception:
        return str(value)


def _add_entry(entries: list[ImageMetadataEntry], section: str, key: str, value: object) -> None:
    rendered = _as_text(value)
    if rendered == "":
        return
    entries.append(ImageMetadataEntry(section=section, key=key, value=rendered))


def _entropy(payload: bytes) -> float:
    if not payload:
        return 0.0
    counts = Counter(payload)
    total = len(payload)
    return -sum((count / total) * math.log2(count / total) for count in counts.values())


def _flatten_dict_entries(
    entries: list[ImageMetadataEntry],
    section: str,
    prefix: str,
    value: object,
) -> None:
    if isinstance(value, dict):
        for child_key, child_value in value.items():
            next_prefix = f"{prefix}.{child_key}" if prefix else str(child_key)
            _flatten_dict_entries(entries, section, next_prefix, child_value)
        return

    if isinstance(value, list):
        for index, child_value in enumerate(value):
            next_prefix = f"{prefix}[{index}]"
            _flatten_dict_entries(entries, section, next_prefix, child_value)
        return

    _add_entry(entries, section, prefix, value)


def _extract_svg_metadata(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> bool:
    if not _looks_like_svg(data):
        return False

    try:
        text = data.decode("utf-8", errors="replace")
        root = ET.fromstring(text)
        is_svg = root.tag.lower().endswith("svg")
        if not is_svg:
            return False

        _add_entry(entries, "SVG", "root_tag", root.tag)
        _add_entry(entries, "SVG", "width", root.attrib.get("width"))
        _add_entry(entries, "SVG", "height", root.attrib.get("height"))
        _add_entry(entries, "SVG", "viewBox", root.attrib.get("viewBox"))

        metadata_nodes = root.findall(".//{*}metadata")
        _add_entry(entries, "SVG", "metadata_nodes", len(metadata_nodes))

        desc_nodes = root.findall(".//{*}desc")
        _add_entry(entries, "SVG", "description_nodes", len(desc_nodes))

        title_nodes = root.findall(".//{*}title")
        _add_entry(entries, "SVG", "title_nodes", len(title_nodes))

        script_nodes = root.findall(".//{*}script")
        _add_entry(entries, "SVG", "script_nodes", len(script_nodes))
        return True
    except Exception as exc:
        warnings.append(f"SVG parse warning: {exc}")
        return False


def _extract_png_chunks(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    png_sig = b"\x89PNG\r\n\x1a\n"
    if not data.startswith(png_sig):
        return

    try:
        offset = len(png_sig)
        chunk_index = 0
        while offset + 8 <= len(data):
            chunk_len = struct.unpack(">I", data[offset : offset + 4])[0]
            chunk_type = data[offset + 4 : offset + 8].decode("ascii", errors="replace")
            chunk_data_start = offset + 8
            chunk_data_end = chunk_data_start + chunk_len
            chunk_data = data[chunk_data_start:chunk_data_end]
            _add_entry(entries, "PNG", f"chunk_{chunk_index}_type", chunk_type)
            _add_entry(entries, "PNG", f"chunk_{chunk_index}_length", chunk_len)

            if chunk_type == "tEXt":
                _extract_png_text_chunk(entries, chunk_index, chunk_data)
            elif chunk_type == "zTXt":
                _extract_png_ztxt_chunk(entries, chunk_index, chunk_data, warnings)
            elif chunk_type == "iTXt":
                _extract_png_itxt_chunk(entries, chunk_index, chunk_data, warnings)

            offset += 12 + chunk_len
            chunk_index += 1
            if chunk_type == "IEND":
                break
    except Exception as exc:
        warnings.append(f"PNG chunk parse warning: {exc}")


def _extract_png_text_chunk(entries: list[ImageMetadataEntry], chunk_index: int, chunk_data: bytes) -> None:
    try:
        key, text = chunk_data.split(b"\x00", 1)
        _add_entry(
            entries,
            "PNGText",
            f"chunk_{chunk_index}_{key.decode('latin-1', errors='replace')}",
            text.decode("utf-8", errors="replace"),
        )
    except Exception:
        return


def _extract_png_ztxt_chunk(
    entries: list[ImageMetadataEntry],
    chunk_index: int,
    chunk_data: bytes,
    warnings: list[str],
) -> None:
    try:
        key, rest = chunk_data.split(b"\x00", 1)
        if len(rest) < 2:
            return
        compression_method = rest[0]
        compressed_payload = rest[1:]
        text = zlib.decompress(compressed_payload).decode("utf-8", errors="replace")
        _add_entry(entries, "PNGText", f"chunk_{chunk_index}_{key.decode('latin-1', errors='replace')}", text)
        _add_entry(entries, "PNGText", f"chunk_{chunk_index}_compression_method", compression_method)
    except Exception as exc:
        warnings.append(f"PNG zTXt parse warning: {exc}")


def _extract_png_itxt_chunk(
    entries: list[ImageMetadataEntry],
    chunk_index: int,
    chunk_data: bytes,
    warnings: list[str],
) -> None:
    try:
        parts = chunk_data.split(b"\x00", 5)
        if len(parts) < 6:
            return
        key = parts[0].decode("latin-1", errors="replace")
        compression_flag = parts[1][:1]
        text_payload = parts[5]
        if compression_flag == b"\x01":
            text_payload = zlib.decompress(text_payload)
        text = text_payload.decode("utf-8", errors="replace")
        _add_entry(entries, "PNGText", f"chunk_{chunk_index}_{key}", text)
    except Exception as exc:
        warnings.append(f"PNG iTXt parse warning: {exc}")


def _extract_jpeg_markers(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    if not data.startswith(b"\xff\xd8"):
        return

    marker_names = {
        0xE0: "APP0",
        0xE1: "APP1",
        0xE2: "APP2",
        0xE3: "APP3",
        0xE4: "APP4",
        0xE5: "APP5",
        0xE6: "APP6",
        0xE7: "APP7",
        0xE8: "APP8",
        0xE9: "APP9",
        0xEA: "APP10",
        0xEB: "APP11",
        0xEC: "APP12",
        0xED: "APP13",
        0xEE: "APP14",
        0xEF: "APP15",
        0xDB: "DQT",
        0xC0: "SOF0",
        0xC2: "SOF2",
        0xC4: "DHT",
        0xDA: "SOS",
        0xD9: "EOI",
    }

    try:
        index = 2
        marker_index = 0
        while index + 4 < len(data):
            if data[index] != 0xFF:
                index += 1
                continue

            marker = data[index + 1]
            marker_label = marker_names.get(marker, f"MARKER_0x{marker:02X}")
            _add_entry(entries, "JPEG", f"marker_{marker_index}", marker_label)
            marker_index += 1

            if marker in (0xD8, 0xD9):
                index += 2
                continue

            seg_len = struct.unpack(">H", data[index + 2 : index + 4])[0]
            if seg_len < 2:
                break
            index += 2 + seg_len
            if marker == 0xDA:
                break
    except Exception as exc:
        warnings.append(f"JPEG marker parse warning: {exc}")


def _extract_riff_chunks(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    if not (len(data) > 12 and data[:4] == b"RIFF"):
        return

    try:
        form_type = data[8:12].decode("ascii", errors="replace")
        _add_entry(entries, "RIFF", "form_type", form_type)
        offset = 12
        chunk_index = 0
        while offset + 8 <= len(data):
            chunk_id = data[offset : offset + 4].decode("ascii", errors="replace")
            chunk_size = struct.unpack("<I", data[offset + 4 : offset + 8])[0]
            _add_entry(entries, "RIFF", f"chunk_{chunk_index}_id", chunk_id)
            _add_entry(entries, "RIFF", f"chunk_{chunk_index}_size", chunk_size)
            offset += 8 + chunk_size + (chunk_size % 2)
            chunk_index += 1
    except Exception as exc:
        warnings.append(f"RIFF parse warning: {exc}")


def _extract_gif_header(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    if not data.startswith((b"GIF87a", b"GIF89a")):
        return

    try:
        _add_entry(entries, "GIF", "signature", data[:6].decode("ascii", errors="replace"))
        width, height = struct.unpack("<HH", data[6:10])
        packed = data[10]
        _add_entry(entries, "GIF", "width", width)
        _add_entry(entries, "GIF", "height", height)
        _add_entry(entries, "GIF", "global_color_table", bool(packed & 0b10000000))
        _add_entry(entries, "GIF", "color_resolution_bits", ((packed & 0b01110000) >> 4) + 1)
    except Exception as exc:
        warnings.append(f"GIF parse warning: {exc}")


def _extract_bmp_header(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    if not data.startswith(b"BM"):
        return

    try:
        file_size = struct.unpack("<I", data[2:6])[0]
        pixel_offset = struct.unpack("<I", data[10:14])[0]
        dib_size = struct.unpack("<I", data[14:18])[0]
        width = struct.unpack("<i", data[18:22])[0]
        height = struct.unpack("<i", data[22:26])[0]
        bits_per_pixel = struct.unpack("<H", data[28:30])[0]
        _add_entry(entries, "BMP", "file_size", file_size)
        _add_entry(entries, "BMP", "pixel_data_offset", pixel_offset)
        _add_entry(entries, "BMP", "dib_header_size", dib_size)
        _add_entry(entries, "BMP", "width", width)
        _add_entry(entries, "BMP", "height", height)
        _add_entry(entries, "BMP", "bits_per_pixel", bits_per_pixel)
    except Exception as exc:
        warnings.append(f"BMP parse warning: {exc}")


def _extract_ico_header(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    if not data.startswith(b"\x00\x00\x01\x00"):
        return

    try:
        image_count = struct.unpack("<H", data[4:6])[0]
        _add_entry(entries, "ICO", "image_count", image_count)
        for index in range(min(image_count, 10)):
            start = 6 + index * 16
            end = start + 16
            if end > len(data):
                break
            entry = data[start:end]
            width = entry[0] or 256
            height = entry[1] or 256
            bits_per_pixel = struct.unpack("<H", entry[6:8])[0]
            size_bytes = struct.unpack("<I", entry[8:12])[0]
            _add_entry(entries, "ICO", f"image_{index}_width", width)
            _add_entry(entries, "ICO", f"image_{index}_height", height)
            _add_entry(entries, "ICO", f"image_{index}_bits_per_pixel", bits_per_pixel)
            _add_entry(entries, "ICO", f"image_{index}_size_bytes", size_bytes)
    except Exception as exc:
        warnings.append(f"ICO parse warning: {exc}")


def _extract_with_pillow(
    data: bytes,
    entries: list[ImageMetadataEntry],
    warnings: list[str],
    *,
    suppress_parse_warning: bool = False,
) -> tuple[str | None, str | None]:
    try:
        with Image.open(io.BytesIO(data)) as image:
            detected_format = image.format
            detected_mime = Image.MIME.get(detected_format or "", None)

            _add_entry(entries, "Image", "width", image.width)
            _add_entry(entries, "Image", "height", image.height)
            _add_entry(entries, "Image", "mode", image.mode)
            _add_entry(entries, "Image", "frames", getattr(image, "n_frames", 1))
            _add_entry(entries, "Image", "is_animated", getattr(image, "is_animated", False))
            _add_entry(entries, "Image", "has_transparency", "transparency" in image.info or "A" in image.mode)
            _add_entry(entries, "Image", "format", detected_format)
            _add_entry(entries, "Image", "mime", detected_mime)

            for info_key, info_value in sorted(image.info.items(), key=lambda item: item[0]):
                if info_key in {"exif", "icc_profile", "xmp"}:
                    continue
                _add_entry(entries, "PillowInfo", info_key, info_value)

            icc_profile = image.info.get("icc_profile")
            if isinstance(icc_profile, (bytes, bytearray)):
                _add_entry(entries, "ColorProfile", "icc_profile_bytes", len(icc_profile))

            try:
                exif_data = image.getexif()
                for tag_id, tag_value in sorted(exif_data.items(), key=lambda item: item[0]):
                    tag_name = ExifTags.TAGS.get(tag_id, f"Tag_{tag_id}")
                    _add_entry(entries, "EXIF", f"{tag_name} ({tag_id})", tag_value)
            except Exception as exc:
                warnings.append(f"Pillow EXIF warning: {exc}")

            try:
                xmp_data = image.getxmp()
                if isinstance(xmp_data, dict):
                    _flatten_dict_entries(entries, "XMP", "", xmp_data)
            except Exception:
                pass

            return detected_format, detected_mime
    except Exception as exc:
        if not suppress_parse_warning:
            warnings.append(f"Pillow parse warning: {exc}")
        return None, None


def _extract_with_exifread(data: bytes, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    tags_rendered: dict[str, object] = {}
    try:
        tags = exifread.process_file(io.BytesIO(data), details=True)
        for tag_name, value in sorted(tags.items(), key=lambda item: item[0]):
            if tag_name.startswith("JPEGThumbnail"):
                continue
            _add_entry(entries, "EXIFRead", tag_name, value)
            tags_rendered[tag_name] = value
    except Exception as exc:
        warnings.append(f"ExifRead warning: {exc}")

    _extract_forensic_signals_from_exif(tags_rendered, entries)


def _ratio_to_float(value: object) -> float | None:
    try:
        if hasattr(value, "num") and hasattr(value, "den"):
            denominator = float(value.den)
            if denominator == 0:
                return None
            return float(value.num) / denominator
        return float(value)
    except Exception:
        return None


def _to_dms_list(value: object) -> list[float] | None:
    if hasattr(value, "values"):
        source = value.values
    elif isinstance(value, (list, tuple)):
        source = value
    else:
        return None

    result: list[float] = []
    for item in source[:3]:
        parsed = _ratio_to_float(item)
        if parsed is None:
            return None
        result.append(parsed)
    return result if len(result) == 3 else None


def _dms_to_decimal(dms: list[float], ref: str | None) -> float:
    sign = -1.0 if (ref or "").upper() in {"S", "W"} else 1.0
    degrees, minutes, seconds = dms
    return sign * (degrees + (minutes / 60.0) + (seconds / 3600.0))


def _extract_forensic_signals_from_exif(tags: dict[str, object], entries: list[ImageMetadataEntry]) -> None:
    if not tags:
        return

    forensic_keys = {
        "EXIF DateTimeOriginal": "datetime_original",
        "EXIF DateTimeDigitized": "datetime_digitized",
        "Image DateTime": "datetime_modified",
        "GPS GPSDate": "gps_date",
        "GPS GPSTimeStamp": "gps_time",
        "Image Make": "camera_make",
        "Image Model": "camera_model",
        "Image Software": "software",
        "EXIF LensModel": "lens_model",
        "EXIF BodySerialNumber": "body_serial_number",
    }

    for raw_key, output_key in forensic_keys.items():
        value = tags.get(raw_key)
        if value is not None:
            _add_entry(entries, "ForensicSignals", output_key, value)

    lat_raw = tags.get("GPS GPSLatitude")
    lat_ref = _as_text(tags.get("GPS GPSLatitudeRef"))
    lon_raw = tags.get("GPS GPSLongitude")
    lon_ref = _as_text(tags.get("GPS GPSLongitudeRef"))

    lat_dms = _to_dms_list(lat_raw)
    lon_dms = _to_dms_list(lon_raw)
    if lat_dms and lon_dms:
        lat_decimal = _dms_to_decimal(lat_dms, lat_ref)
        lon_decimal = _dms_to_decimal(lon_dms, lon_ref)
        _add_entry(entries, "ForensicSignals", "gps_latitude_decimal", round(lat_decimal, 8))
        _add_entry(entries, "ForensicSignals", "gps_longitude_decimal", round(lon_decimal, 8))


def _extract_with_hachoir(data: bytes, filename: str | None, entries: list[ImageMetadataEntry], warnings: list[str]) -> None:
    suffix = Path(filename or "").suffix or ".bin"
    parser = None
    tmp_path: Path | None = None

    try:
        with tempfile.NamedTemporaryFile(suffix=suffix, delete=False) as tmp:
            tmp.write(data)
            tmp.flush()
            tmp_path = Path(tmp.name)

        parser = createParser(str(tmp_path))
        if not parser:
            return

        metadata = extractMetadata(parser)
        if not metadata:
            return

        exported = metadata.exportDictionary(human=False)
        _flatten_dict_entries(entries, "Hachoir", "", exported)
    except Exception as exc:
        warnings.append(f"Hachoir warning: {exc}")
    finally:
        try:
            if parser:
                parser.close()
        except Exception:
            pass

        if tmp_path and tmp_path.exists():
            tmp_path.unlink(missing_ok=True)


def extract_image_metadata(data: bytes, filename: str | None = None) -> ImageMetadataResponse:
    entries: list[ImageMetadataEntry] = []
    warnings: list[str] = []

    _add_entry(entries, "File", "filename", filename or "")
    _add_entry(entries, "File", "size_bytes", len(data))
    _add_entry(entries, "File", "magic_hex", data[:32].hex())
    _add_entry(entries, "File", "entropy", round(_entropy(data), 6))

    hashes = {
        "md5": hashlib.md5(data).hexdigest(),
        "sha1": hashlib.sha1(data).hexdigest(),
        "sha256": hashlib.sha256(data).hexdigest(),
    }
    for hash_name, hash_value in hashes.items():
        _add_entry(entries, "Hashes", hash_name, hash_value)

    guessed_format, guessed_mime = _guess_format_from_magic(data)
    _add_entry(entries, "File", "guessed_format", guessed_format)
    _add_entry(entries, "File", "guessed_mime", guessed_mime)

    is_svg = _extract_svg_metadata(data, entries, warnings)
    detected_format, detected_mime = _extract_with_pillow(
        data,
        entries,
        warnings,
        suppress_parse_warning=is_svg,
    )

    if is_svg and not detected_format:
        detected_format = "SVG"
        detected_mime = "image/svg+xml"

    if not detected_format and guessed_format:
        detected_format = guessed_format
    if not detected_mime and guessed_mime:
        detected_mime = guessed_mime

    _extract_with_exifread(data, entries, warnings)
    _extract_png_chunks(data, entries, warnings)
    _extract_jpeg_markers(data, entries, warnings)
    _extract_riff_chunks(data, entries, warnings)
    _extract_gif_header(data, entries, warnings)
    _extract_bmp_header(data, entries, warnings)
    _extract_ico_header(data, entries, warnings)
    _extract_with_hachoir(data, filename, entries, warnings)

    return ImageMetadataResponse(
        filename=filename,
        size_bytes=len(data),
        detected_format=detected_format,
        detected_mime=detected_mime,
        hashes=hashes,
        entries=entries,
        warnings=warnings,
    )
