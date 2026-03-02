import io
import json
import re
import xml.etree.ElementTree as ET
from dataclasses import dataclass
from typing import Any

import fitz
from pypdf import PdfReader, PdfWriter
from pypdf.generic import ArrayObject, BooleanObject, IndirectObject, NameObject
from reportlab.lib.pagesizes import letter
from reportlab.pdfgen import canvas


@dataclass
class DynamicField:
    page_number: int
    x: float
    y: float
    value: str
    font_size: int = 11


def _normalize_lookup_key(value: Any) -> str:
    text = str(value or "").strip().lower()
    if not text:
        return ""
    text = text.replace("\x00", "")
    text = text.replace(".", " ").replace("_", " ").replace("-", " ")
    text = re.sub(r"\s+", " ", text).strip()
    text = re.sub(r"[^a-z0-9 ]+", "", text)
    return text


def _coerce_fill_value(value: Any) -> Any:
    if value is None:
        return ""
    if isinstance(value, bool):
        return value
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, (list, tuple, set)):
        return ", ".join(str(item) for item in value)
    if isinstance(value, dict):
        return json.dumps(value, ensure_ascii=False)
    return str(value)


def _build_candidate_keys(raw_key: str) -> list[str]:
    normalized = _normalize_lookup_key(raw_key)
    if not normalized:
        return []
    candidates = [normalized]
    compact = normalized.replace(" ", "")
    if compact and compact != normalized:
        candidates.append(compact)
    return candidates


def _build_acro_lookup(
    acro_fields: dict[str, Any],
    detected_fields: list[dict[str, Any]],
) -> dict[str, str]:
    lookup: dict[str, str] = {}

    for field_name in acro_fields.keys():
        if not isinstance(field_name, str):
            continue
        for candidate in _build_candidate_keys(field_name):
            lookup.setdefault(candidate, field_name)

        hint = acro_fields.get(field_name)
        if isinstance(hint, dict):
            for hint_key in ["/TU", "/TM", "/T", "/MappingName", "/AltName"]:
                hint_value = hint.get(hint_key)
                if hint_value is None:
                    continue
                for candidate in _build_candidate_keys(_to_text(hint_value) or ""):
                    lookup.setdefault(candidate, field_name)

    for row in detected_fields:
        field_name = row.get("field_name")
        if not isinstance(field_name, str) or field_name not in acro_fields:
            continue

        label = row.get("field_label")
        source = row.get("source")
        for alias in [field_name, label, source]:
            if not isinstance(alias, str):
                continue
            for candidate in _build_candidate_keys(alias):
                lookup.setdefault(candidate, field_name)

    return lookup


def _map_payload_to_acro_fields(
    payload_fields: dict[str, Any],
    acro_lookup: dict[str, str],
) -> tuple[dict[str, Any], dict[str, Any]]:
    assignments: dict[str, Any] = {}
    remaining: dict[str, Any] = {}

    for raw_key, raw_value in payload_fields.items():
        if not isinstance(raw_key, str) or not raw_key.strip():
            continue

        mapped_key: str | None = None
        for candidate in _build_candidate_keys(raw_key):
            mapped_key = acro_lookup.get(candidate)
            if mapped_key:
                break

        coerced = _coerce_fill_value(raw_value)
        if mapped_key:
            assignments[mapped_key] = coerced
        else:
            remaining[raw_key] = coerced

    return assignments, remaining


def _fill_pdf_widgets_with_fitz(
    pdf_bytes: bytes,
    payload_fields: dict[str, Any],
    password: str | None = None,
) -> tuple[bytes, set[str]]:
    if not payload_fields:
        return pdf_bytes, set()

    document = fitz.open(stream=pdf_bytes, filetype="pdf")
    try:
        if document.needs_pass:
            if not document.authenticate(password or ""):
                raise ValueError("PDF is encrypted; provide the correct password")

        widget_lookup: dict[str, list[Any]] = {}
        for page in document:
            widgets = page.widgets() or []
            for widget in widgets:
                aliases = [
                    getattr(widget, "field_name", None),
                    getattr(widget, "field_label", None),
                    getattr(widget, "field_display", None),
                ]
                for alias in aliases:
                    if not alias:
                        continue
                    for candidate in _build_candidate_keys(str(alias)):
                        widget_lookup.setdefault(candidate, []).append(widget)

        filled_keys: set[str] = set()
        for payload_key, payload_value in payload_fields.items():
            matched_widgets: list[Any] = []
            for candidate in _build_candidate_keys(payload_key):
                if candidate in widget_lookup:
                    matched_widgets = widget_lookup[candidate]
                    break

            if not matched_widgets:
                continue

            for widget in matched_widgets:
                try:
                    widget.field_value = _coerce_fill_value(payload_value)
                    widget.update()
                    filled_keys.add(payload_key)
                except Exception:
                    continue

        if not filled_keys:
            return pdf_bytes, set()

        output = io.BytesIO()
        document.save(output, garbage=3, deflate=True)
        return output.getvalue(), filled_keys
    finally:
        document.close()


def _safe_xml_path_for_node(node: ET.Element, parent_path: str) -> str:
    tag = _clean_xml_tag(node.tag)
    if not tag:
        return parent_path
    return f"{parent_path}.{tag}" if parent_path else tag


def _patch_xfa_packet_data(packet_data: bytes, payload_fields: dict[str, Any]) -> tuple[bytes, set[str]]:
    try:
        root = ET.fromstring(packet_data)
    except Exception:
        return packet_data, set()

    by_normalized_full: dict[str, tuple[str, Any]] = {}
    by_normalized_leaf: dict[str, tuple[str, Any]] = {}
    for key, value in payload_fields.items():
        normalized = _normalize_lookup_key(key)
        if not normalized:
            continue
        by_normalized_full[normalized] = (key, value)
        leaf = normalized.split(" ")[-1]
        if leaf:
            by_normalized_leaf[leaf] = (key, value)

    updated: set[str] = set()

    def walk(node: ET.Element, path: str) -> None:
        current_path = _safe_xml_path_for_node(node, path)
        children = list(node)
        if children:
            for child in children:
                walk(child, current_path)
            return

        full_key = _normalize_lookup_key(current_path)
        leaf_key = _normalize_lookup_key(_clean_xml_tag(node.tag))
        match = by_normalized_full.get(full_key) or by_normalized_leaf.get(leaf_key)
        if not match:
            return

        original_key, value = match
        node.text = _coerce_fill_value(value)
        updated.add(original_key)

    walk(root, "")
    if not updated:
        return packet_data, set()

    return ET.tostring(root, encoding="utf-8"), updated


def _patch_xfa_in_writer(writer: PdfWriter, payload_fields: dict[str, Any]) -> set[str]:
    if not payload_fields or "/AcroForm" not in writer._root_object:
        return set()

    acro_form = writer._root_object.get("/AcroForm")
    acro_form = _resolve_obj(acro_form)
    if not isinstance(acro_form, dict) or "/XFA" not in acro_form:
        return set()

    xfa = _resolve_obj(acro_form.get("/XFA"))
    updated_keys: set[str] = set()

    if isinstance(xfa, (list, tuple, ArrayObject)):
        entries = list(xfa)
        for index in range(1, len(entries), 2):
            stream_obj = _resolve_obj(entries[index])
            if not hasattr(stream_obj, "get_data") or not hasattr(stream_obj, "set_data"):
                continue
            try:
                packet_data = stream_obj.get_data()
            except Exception:
                continue
            if not isinstance(packet_data, (bytes, bytearray)):
                continue
            patched, updated = _patch_xfa_packet_data(bytes(packet_data), payload_fields)
            if updated:
                stream_obj.set_data(patched)
                updated_keys.update(updated)
    else:
        stream_obj = _resolve_obj(xfa)
        if hasattr(stream_obj, "get_data") and hasattr(stream_obj, "set_data"):
            try:
                packet_data = stream_obj.get_data()
            except Exception:
                packet_data = None
            if isinstance(packet_data, (bytes, bytearray)):
                patched, updated = _patch_xfa_packet_data(bytes(packet_data), payload_fields)
                if updated:
                    stream_obj.set_data(patched)
                    updated_keys.update(updated)

    return updated_keys


def _open_reader(pdf_bytes: bytes, password: str | None = None) -> PdfReader:
    reader = PdfReader(io.BytesIO(pdf_bytes))
    if reader.is_encrypted:
        try:
            decrypt_result = reader.decrypt(password or "")
        except Exception as exc:
            raise ValueError("PDF is encrypted and could not be decrypted") from exc
        if decrypt_result == 0:
            raise ValueError("PDF is encrypted; provide the correct password")
    return reader


def detect_form_fields(pdf_bytes: bytes, password: str | None = None) -> list[dict]:
    reader = _open_reader(pdf_bytes, password=password)

    output: list[dict[str, Any]] = []
    dedupe_keys: set[tuple[str | None, int | None, str | None, str]] = set()
    captured_widget_ids: set[int] = set()

    root = _resolve_obj(reader.trailer.get("/Root"))
    acro_form = _resolve_obj(root.get("/AcroForm")) if isinstance(root, dict) else None

    global_field_hints = reader.get_fields() or {}
    xfa_rows = _extract_xfa_fields(acro_form)

    page_by_widget_id: dict[int, int] = {}
    for page_index, page in enumerate(reader.pages, start=1):
        annots = _ensure_array(page.get("/Annots"))
        for annot_ref in annots:
            if isinstance(annot_ref, IndirectObject):
                page_by_widget_id[annot_ref.idnum] = page_index

    fields_root = _ensure_array(acro_form.get("/Fields")) if isinstance(acro_form, dict) else []
    for field_ref in fields_root:
        try:
            _walk_acro_field_tree(
                node_ref=field_ref,
                output=output,
                dedupe_keys=dedupe_keys,
                captured_widget_ids=captured_widget_ids,
                page_by_widget_id=page_by_widget_id,
                name_chain=[],
                inherited={},
                global_field_hints=global_field_hints,
            )
        except Exception:
            continue

    # Some PDFs expose widgets only via page annotations; capture those as a fallback pass.
    for page_index, page in enumerate(reader.pages, start=1):
        annots = _ensure_array(page.get("/Annots"))
        for annot_ref in annots:
            if isinstance(annot_ref, IndirectObject) and annot_ref.idnum in captured_widget_ids:
                continue
            try:
                widget = _resolve_obj(annot_ref)
                if not isinstance(widget, dict) or _safe_subtype(widget) != "/Widget":
                    continue
                record = _build_widget_record(
                    widget=widget,
                    widget_ref=annot_ref,
                    page_number=page_index,
                    name_chain=[],
                    inherited={},
                    global_field_hints=global_field_hints,
                )
                _append_deduped(output, dedupe_keys, record)
            except Exception:
                continue

    for xfa_row in xfa_rows:
        _append_deduped(output, dedupe_keys, xfa_row)

    output.sort(
        key=lambda item: (
            item.get("source", ""),
            item.get("page_number") or 0,
            item.get("field_name") or "",
            item.get("field_type") or "",
        )
    )
    return output


def _resolve_obj(value: Any) -> Any:
    try:
        return value.get_object() if hasattr(value, "get_object") else value
    except Exception:
        return value


def _ensure_array(value: Any) -> list[Any]:
    resolved = _resolve_obj(value)
    if isinstance(resolved, (list, tuple, ArrayObject)):
        return list(resolved)
    return []


def _to_text(value: Any) -> str | None:
    resolved = _resolve_obj(value)
    if resolved is None:
        return None
    if isinstance(resolved, bytes):
        try:
            return resolved.decode("utf-8", errors="replace")
        except Exception:
            return str(resolved)
    return str(resolved)


def _to_field_name_component(value: Any) -> str | None:
    text = _to_text(value)
    if not text:
        return None
    return text.replace("\x00", "").strip()


def _normalize_field_type(value: Any) -> str:
    text = (_to_text(value) or "").strip()
    if not text:
        return "Unknown"
    if text.startswith("/"):
        return text
    return f"/{text}"


def _normalize_rect(value: Any) -> list[float]:
    rect = _ensure_array(value)
    coords: list[float] = []
    for component in rect:
        try:
            coords.append(float(component))
        except Exception:
            continue
    return coords


def _safe_subtype(node: Any) -> str:
    resolved = _resolve_obj(node)
    if not isinstance(resolved, dict):
        return ""
    return str(resolved.get("/Subtype", ""))


def _decode_field_value(field_type: str, value: Any, annotation_state: Any = None) -> Any:
    resolved = _resolve_obj(value)
    if resolved is None:
        return None

    if field_type == "/Btn":
        selected = _to_text(resolved) or _to_text(annotation_state)
        if not selected:
            return None
        selected = selected.lstrip("/")
        if selected.lower() in {"off", "false", "0", "no"}:
            return False
        return selected

    if isinstance(resolved, (list, tuple, ArrayObject)):
        return [(_to_text(item) or "").lstrip("/") for item in resolved]

    text = _to_text(resolved)
    if text is None:
        return None
    return text.lstrip("/") if text.startswith("/") else text


def _decode_known_values(field_node: dict, hint_node: Any) -> list[Any]:
    options = _ensure_array(field_node.get("/Opt"))
    values: list[Any] = []

    for option in options:
        resolved = _resolve_obj(option)
        if isinstance(resolved, (list, tuple, ArrayObject)):
            pair = [_to_text(item) for item in resolved]
            compact = [item for item in pair if item]
            if compact:
                values.append(compact[-1])
        else:
            option_text = _to_text(resolved)
            if option_text:
                values.append(option_text)

    if not values and isinstance(hint_node, dict):
        states = hint_node.get("/_States_")
        if isinstance(states, (list, tuple, ArrayObject)):
            values = [state for state in ((_to_text(item) or "").lstrip("/") for item in states) if state]
        else:
            hint_opt = hint_node.get("/Opt")
            hint_options = _ensure_array(hint_opt)
            if hint_options:
                for option in hint_options:
                    option_text = _to_text(option)
                    if option_text:
                        values.append(option_text)

    # de-duplicate while preserving order
    deduped: list[Any] = []
    seen: set[str] = set()
    for item in values:
        marker = str(item)
        if marker in seen:
            continue
        seen.add(marker)
        deduped.append(item)
    return deduped


def _compose_full_name(name_chain: list[str], local_name: str | None) -> str | None:
    parts = [part for part in name_chain if part]
    if local_name:
        parts.append(local_name)
    collapsed: list[str] = []
    for part in parts:
        if not collapsed or collapsed[-1] != part:
            collapsed.append(part)
    if not collapsed:
        return None
    return ".".join(collapsed)


def _append_deduped(
    output: list[dict[str, Any]],
    dedupe_keys: set[tuple[str | None, int | None, str | None, str]],
    row: dict[str, Any],
) -> None:
    key = (
        row.get("field_name"),
        row.get("page_number"),
        row.get("source"),
        row.get("coordinates_hash") or "",
    )
    if key in dedupe_keys:
        return
    dedupe_keys.add(key)
    row.pop("coordinates_hash", None)
    output.append(row)


def _build_widget_record(
    widget: dict,
    widget_ref: Any,
    page_number: int | None,
    name_chain: list[str],
    inherited: dict[str, Any],
    global_field_hints: dict[str, Any],
) -> dict[str, Any]:
    node = dict(inherited)
    node.update(widget)

    parent = _resolve_obj(widget.get("/Parent"))
    parent_chain: list[str] = []
    current = parent
    while isinstance(current, dict):
        parent_name = _to_field_name_component(current.get("/T"))
        if parent_name:
            parent_chain.insert(0, parent_name)
        for key in ["/FT", "/Ff", "/DA", "/DR", "/Q", "/V", "/DV", "/Opt", "/TU", "/TM"]:
            if key in current and key not in node:
                node[key] = current.get(key)
        current = _resolve_obj(current.get("/Parent"))

    local_name = _to_field_name_component(widget.get("/T"))
    full_name = _compose_full_name(name_chain + parent_chain, local_name)
    field_type = _normalize_field_type(node.get("/FT"))
    field_value = _decode_field_value(field_type, node.get("/V"), widget.get("/AS"))
    default_value = _decode_field_value(field_type, node.get("/DV"))

    hint_node = global_field_hints.get(full_name or "") if full_name else None
    field_label = _to_text(node.get("/TU")) or _to_text(node.get("/TM")) or full_name

    coordinates = _normalize_rect(widget.get("/Rect"))
    coord_hash = "|".join(str(v) for v in coordinates)
    return {
        "field_name": full_name,
        "field_label": field_label,
        "field_type": field_type,
        "field_value": field_value,
        "default_value": default_value,
        "coordinates": coordinates,
        "page_number": page_number,
        "known_values": _decode_known_values(node, hint_node),
        "flags": int(node.get("/Ff", 0)) if node.get("/Ff") is not None else 0,
        "source": "acroform_widget",
        "coordinates_hash": coord_hash,
    }


def _walk_acro_field_tree(
    node_ref: Any,
    output: list[dict[str, Any]],
    dedupe_keys: set[tuple[str | None, int | None, str | None, str]],
    captured_widget_ids: set[int],
    page_by_widget_id: dict[int, int],
    name_chain: list[str],
    inherited: dict[str, Any],
    global_field_hints: dict[str, Any],
) -> None:
    node = _resolve_obj(node_ref)
    if not isinstance(node, dict):
        return

    local_name = _to_field_name_component(node.get("/T"))
    next_chain = [*name_chain, local_name] if local_name else [*name_chain]

    local_inherited = dict(inherited)
    for key in ["/FT", "/Ff", "/DA", "/DR", "/Q", "/V", "/DV", "/Opt", "/TU", "/TM"]:
        if key in node:
            local_inherited[key] = node.get(key)

    kids = _ensure_array(node.get("/Kids"))
    widget_kids = [kid for kid in kids if _safe_subtype(kid) == "/Widget"]
    non_widget_kids = [kid for kid in kids if _safe_subtype(kid) != "/Widget"]

    # Terminal widget field or bare widget node.
    if str(node.get("/Subtype", "")) == "/Widget" or (not kids and ("/FT" in local_inherited or "/T" in node)):
        terminal_page = page_by_widget_id.get(node_ref.idnum) if isinstance(node_ref, IndirectObject) else None
        record = _build_widget_record(
            widget=node,
            widget_ref=node_ref,
            page_number=terminal_page,
            name_chain=name_chain,
            inherited=inherited,
            global_field_hints=global_field_hints,
        )
        _append_deduped(output, dedupe_keys, record)
        if isinstance(node_ref, IndirectObject):
            captured_widget_ids.add(node_ref.idnum)

    for widget_ref in widget_kids:
        widget = _resolve_obj(widget_ref)
        if not isinstance(widget, dict):
            continue
        page = page_by_widget_id.get(widget_ref.idnum) if isinstance(widget_ref, IndirectObject) else None
        record = _build_widget_record(
            widget=widget,
            widget_ref=widget_ref,
            page_number=page,
            name_chain=next_chain,
            inherited=local_inherited,
            global_field_hints=global_field_hints,
        )
        _append_deduped(output, dedupe_keys, record)
        if isinstance(widget_ref, IndirectObject):
            captured_widget_ids.add(widget_ref.idnum)

    for child_ref in non_widget_kids:
        _walk_acro_field_tree(
            node_ref=child_ref,
            output=output,
            dedupe_keys=dedupe_keys,
            captured_widget_ids=captured_widget_ids,
            page_by_widget_id=page_by_widget_id,
            name_chain=next_chain,
            inherited=local_inherited,
            global_field_hints=global_field_hints,
        )


def _extract_xfa_fields(acro_form: Any) -> list[dict[str, Any]]:
    if not isinstance(acro_form, dict) or "/XFA" not in acro_form:
        return []

    xfa = _resolve_obj(acro_form.get("/XFA"))
    packets: list[tuple[str, bytes]] = []

    if isinstance(xfa, (list, tuple, ArrayObject)):
        entries = list(xfa)
        for index in range(0, len(entries) - 1, 2):
            packet_name = _to_text(entries[index]) or f"packet_{index // 2}"
            packet_value = _resolve_obj(entries[index + 1])
            packet_data = _read_stream_or_text(packet_value)
            if packet_data is not None:
                packets.append((packet_name, packet_data))
    else:
        data = _read_stream_or_text(xfa)
        if data is not None:
            packets.append(("xfa", data))

    rows: list[dict[str, Any]] = []
    for packet_name, packet in packets:
        rows.extend(_parse_xfa_xml_packet(packet_name, packet))
    return rows


def _read_stream_or_text(value: Any) -> bytes | None:
    resolved = _resolve_obj(value)
    if resolved is None:
        return None
    try:
        if hasattr(resolved, "get_data"):
            data = resolved.get_data()
            return data if isinstance(data, (bytes, bytearray)) else str(data).encode("utf-8", errors="replace")
    except Exception:
        pass

    if isinstance(resolved, bytes):
        return resolved
    if isinstance(resolved, str):
        return resolved.encode("utf-8", errors="replace")
    return None


def _parse_xfa_xml_packet(packet_name: str, packet: bytes) -> list[dict[str, Any]]:
    try:
        root = ET.fromstring(packet)
    except Exception:
        return []

    rows: list[dict[str, Any]] = []
    prefix = _clean_xml_tag(root.tag)
    path_stack: list[str] = [prefix] if prefix else []

    def walk(node: ET.Element, stack: list[str]) -> None:
        children = list(node)
        current_tag = _clean_xml_tag(node.tag)
        next_stack = [*stack, current_tag] if current_tag and (not stack or stack[-1] != current_tag) else [*stack]

        text = (node.text or "").strip()
        if text and not children:
            field_name = ".".join(part for part in next_stack if part)
            rows.append(
                {
                    "field_name": field_name or f"xfa.{packet_name}",
                    "field_label": field_name or packet_name,
                    "field_type": "/XFA",
                    "field_value": text,
                    "default_value": None,
                    "coordinates": [],
                    "page_number": None,
                    "known_values": [],
                    "flags": 0,
                    "source": f"xfa:{packet_name}",
                    "coordinates_hash": "",
                }
            )

        for child in children:
            walk(child, next_stack)

    walk(root, path_stack)
    return rows


def _clean_xml_tag(tag: str) -> str:
    if not tag:
        return ""
    if "}" in tag:
        return tag.split("}", 1)[1]
    return tag


def _build_overlay_pdf(dynamic_fields: list[DynamicField], page_sizes: list[tuple[float, float]]) -> bytes:
    buffer = io.BytesIO()
    pdf = canvas.Canvas(buffer, pagesize=letter)

    fields_by_page: dict[int, list[DynamicField]] = {}
    for field in dynamic_fields:
        fields_by_page.setdefault(field.page_number, []).append(field)

    for page_number, size in enumerate(page_sizes, start=1):
        pdf.setPageSize(size)
        for field in fields_by_page.get(page_number, []):
            pdf.setFont("Helvetica", field.font_size)
            pdf.drawString(field.x, field.y, field.value)
        pdf.showPage()

    pdf.save()
    buffer.seek(0)
    return buffer.read()


def _normalize_dynamic_fields(raw_fields: list[dict]) -> list[DynamicField]:
    return [DynamicField(**item) for item in raw_fields]


def fill_form(
    pdf_bytes: bytes,
    fields: dict,
    dynamic_fields: list[dict] | None = None,
    password: str | None = None,
) -> bytes:
    if not isinstance(fields, dict):
        raise ValueError("'fields' must be a JSON object of field_name -> value")

    if not fields and not dynamic_fields:
        raise ValueError("No fields provided. Supply 'fields' and/or 'dynamic_fields' in payload")

    reader = _open_reader(pdf_bytes, password=password)
    acro_fields = reader.get_fields() or {}
    detected_fields = detect_form_fields(pdf_bytes, password=password)
    acro_lookup = _build_acro_lookup(acro_fields, detected_fields)

    payload_fields = {str(key): value for key, value in fields.items() if str(key).strip()}
    acro_assignments, unresolved_payload = _map_payload_to_acro_fields(payload_fields, acro_lookup)

    writer = PdfWriter()
    writer.clone_document_from_reader(reader)

    if acro_assignments:
        for page in writer.pages:
            writer.update_page_form_field_values(page, acro_assignments)

    xfa_updated_payload_keys = _patch_xfa_in_writer(writer, payload_fields)
    for key in xfa_updated_payload_keys:
        unresolved_payload.pop(key, None)

    if "/AcroForm" in writer._root_object:
        writer._root_object["/AcroForm"].update({NameObject("/NeedAppearances"): BooleanObject(True)})

    normalized_dynamic: list[DynamicField] = []
    if dynamic_fields:
        normalized_dynamic = _normalize_dynamic_fields(dynamic_fields)
        page_sizes = [(float(p.mediabox.width), float(p.mediabox.height)) for p in writer.pages]
        overlay_bytes = _build_overlay_pdf(normalized_dynamic, page_sizes)
        overlay_reader = PdfReader(io.BytesIO(overlay_bytes))
        for idx, page in enumerate(writer.pages):
            page.merge_page(overlay_reader.pages[idx])

    output_stream = io.BytesIO()
    writer.write(output_stream)
    output_bytes = output_stream.getvalue()

    widget_filled_keys: set[str] = set()
    if unresolved_payload:
        output_bytes, widget_filled_keys = _fill_pdf_widgets_with_fitz(
            output_bytes,
            unresolved_payload,
            password=password,
        )

    remaining_unmatched = {
        key for key in unresolved_payload.keys() if key not in widget_filled_keys
    }
    matched_count = len(payload_fields) - len(remaining_unmatched)
    if payload_fields and matched_count <= 0 and not normalized_dynamic:
        sample_available = sorted(list(acro_fields.keys()))[:10]
        raise ValueError(
            "No fillable fields matched the payload. "
            f"Detected AcroForm fields (sample): {sample_available or 'none'}"
        )

    return output_bytes


def protect_pdf(pdf_bytes: bytes, password: str) -> bytes:
    clean_password = (password or "").strip()
    if len(clean_password) < 4:
        raise ValueError("Password must be at least 4 characters")

    reader = PdfReader(io.BytesIO(pdf_bytes))
    if reader.is_encrypted:
        raise ValueError("Input PDF is already encrypted. Remove existing encryption before re-protecting.")

    writer = PdfWriter()
    writer.clone_document_from_reader(reader)

    if "/AcroForm" in writer._root_object:
        writer._root_object["/AcroForm"].update({NameObject("/NeedAppearances"): BooleanObject(True)})

    writer.encrypt(clean_password, clean_password, algorithm="AES-256")

    output = io.BytesIO()
    writer.write(output)
    return output.getvalue()


def parse_fill_payload(payload: str) -> tuple[dict, list[dict]]:
    parsed = json.loads(payload)
    if not isinstance(parsed, dict):
        raise ValueError("Payload must be a JSON object")

    fields = parsed.get("fields", {})
    dynamic_fields = parsed.get("dynamic_fields", [])

    if fields is None:
        fields = {}
    if dynamic_fields is None:
        dynamic_fields = []

    if not isinstance(fields, dict):
        raise ValueError("'fields' must be an object/dictionary")
    if not isinstance(dynamic_fields, list):
        raise ValueError("'dynamic_fields' must be an array")

    return fields, dynamic_fields
