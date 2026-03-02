from __future__ import annotations


def parse_page_range(page_range: str | None, page_count: int) -> list[int]:
    if page_count <= 0:
        return []

    if not page_range or not page_range.strip():
        return list(range(1, page_count + 1))

    selected: list[int] = []
    seen: set[int] = set()

    tokens = [token.strip() for token in page_range.split(",") if token.strip()]
    if not tokens:
        raise ValueError("Page range is empty")

    for token in tokens:
        if "-" in token:
            start_raw, end_raw = token.split("-", 1)
            start_raw = start_raw.strip()
            end_raw = end_raw.strip()

            start = 1 if start_raw == "" else _parse_positive_int(start_raw, token)
            end = page_count if end_raw == "" else _parse_positive_int(end_raw, token)

            if start > end:
                raise ValueError(f"Invalid page range segment '{token}': start is greater than end")

            for page_number in range(start, end + 1):
                _append_if_valid(page_number, page_count, selected, seen)
            continue

        page_number = _parse_positive_int(token, token)
        _append_if_valid(page_number, page_count, selected, seen)

    if not selected:
        raise ValueError("Page range resolved to no pages")

    return selected


def _parse_positive_int(value: str, token: str) -> int:
    try:
        parsed = int(value)
    except ValueError as exc:
        raise ValueError(f"Invalid page range segment '{token}'") from exc

    if parsed < 1:
        raise ValueError(f"Invalid page range segment '{token}': page numbers must be >= 1")
    return parsed


def _append_if_valid(page_number: int, page_count: int, selected: list[int], seen: set[int]) -> None:
    if page_number > page_count:
        raise ValueError(
            f"Page number {page_number} is out of bounds for document with {page_count} pages"
        )
    if page_number in seen:
        return
    seen.add(page_number)
    selected.append(page_number)
