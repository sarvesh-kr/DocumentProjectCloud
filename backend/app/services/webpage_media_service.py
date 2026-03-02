import base64
import hashlib
import re
from urllib.parse import urljoin

from playwright.async_api import async_playwright

from app.schemas.media import (
    WebpageMediaExtractRequest,
    WebpageMediaExtractResponse,
    WebpageMediaItem,
)


_MEDIA_EXT_PATTERN = re.compile(
    r"\.(?:jpg|jpeg|png|gif|webp|bmp|tif|tiff|svg|ico|avif|heic|heif|mp4|mov|webm|mkv|avi|m4v|m3u8|mpd|mp3|wav|ogg|m4a|flac|aac|opus)(?:$|\?)",
    re.IGNORECASE,
)


def _split_srcset(raw: str) -> list[str]:
    parts: list[str] = []
    for token in raw.split(","):
        candidate = token.strip()
        if not candidate:
            continue
        url_part = candidate.split()[0].strip()
        if url_part:
            parts.append(url_part)
    return parts


def _is_probable_media_url(url: str) -> bool:
    lowered = (url or "").lower()
    if lowered.startswith("data:") or lowered.startswith("blob:"):
        return True
    if _MEDIA_EXT_PATTERN.search(lowered):
        return True
    return any(
        hint in lowered
        for hint in [
            "videoplayback",
            "image",
            "audio",
            "thumbnail",
            "sprite",
            "manifest.m3u8",
            "manifest.mpd",
        ]
    )


def _guess_media_type_from_content_type(content_type: str | None) -> str:
    if not content_type:
        return "unknown"
    lowered = content_type.lower()
    if lowered.startswith("image/"):
        return "image"
    if lowered.startswith("audio/"):
        return "audio"
    if lowered.startswith("video/"):
        return "video"
    return "unknown"


def _guess_media_type_from_url(url: str) -> str:
    lower_url = (url or "").lower()
    if any(token in lower_url for token in [".mp3", ".wav", ".ogg", ".m4a", ".flac", ".aac", ".opus"]):
        return "audio"
    if any(token in lower_url for token in [".mp4", ".mov", ".webm", ".mkv", ".avi", ".m4v", ".m3u8", ".mpd"]):
        return "video"
    if any(token in lower_url for token in [".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp", ".tif", ".tiff", ".svg", ".ico", ".avif", ".heic", ".heif"]):
        return "image"
    return "unknown"


def _normalize_reference(ref: str, max_len: int = 200000) -> tuple[str, bool]:
    if len(ref) <= max_len:
        return ref, False
    return ref[:max_len], True


def _delivery_type(reference: str) -> str:
    lowered = reference.lower()
    if lowered.startswith("data:"):
        return "embedded_data"
    if lowered.startswith("blob:"):
        return "blob_reference"
    return "url"


async def _enrich_url_item(item: WebpageMediaItem, context, warnings: list[str]) -> None:
    if item.delivery_type != "url" or not item.resolved_url:
        return

    try:
        response = await context.request.get(item.resolved_url, timeout=15000)
    except Exception as exc:
        warnings.append(f"URL enrich warning ({item.resolved_url}): {exc}")
        return

    try:
        item.status_code = item.status_code or response.status
        content_type = response.headers.get("content-type")
        if content_type and not item.content_type:
            item.content_type = content_type

        if item.media_type == "unknown":
            media_type_from_ct = _guess_media_type_from_content_type(content_type)
            item.media_type = media_type_from_ct if media_type_from_ct != "unknown" else _guess_media_type_from_url(item.resolved_url)

        content_length = response.headers.get("content-length")
        if content_length and not item.size_bytes:
            try:
                item.size_bytes = int(content_length)
            except Exception:
                pass

        should_hash = (item.size_bytes is None or item.size_bytes <= 15 * 1024 * 1024) and not item.sha256
        if should_hash:
            body = await response.body()
            item.size_bytes = len(body)
            item.sha256 = hashlib.sha256(body).hexdigest()
    except Exception as exc:
        warnings.append(f"URL enrich parse warning ({item.resolved_url}): {exc}")


async def extract_webpage_media(payload: WebpageMediaExtractRequest) -> WebpageMediaExtractResponse:
    warnings: list[str] = []
    results: list[WebpageMediaItem] = []
    dedupe_keys: set[tuple[str, str, str]] = set()

    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(
            headless=True,
            args=[
                "--disable-dev-shm-usage",
                "--no-sandbox",
                "--disable-blink-features=AutomationControlled",
            ],
        )

        context = await browser.new_context(
            locale="en-US",
            java_script_enabled=True,
        )
        page = await context.new_page()

        async def _capture_response(response):
            try:
                url = response.url
                content_type = response.headers.get("content-type")
                is_probable_media = (
                    _guess_media_type_from_content_type(content_type) != "unknown"
                    or _MEDIA_EXT_PATTERN.search(url or "") is not None
                )
                if not is_probable_media:
                    return

                media_type = _guess_media_type_from_content_type(content_type)
                if media_type == "unknown":
                    media_type = _guess_media_type_from_url(url)

                body = await response.body()
                sha256 = hashlib.sha256(body).hexdigest() if body is not None else None
                size_bytes = len(body) if body is not None else None

                original_reference, truncated = _normalize_reference(url)
                item = WebpageMediaItem(
                    media_type=media_type,
                    delivery_type="url",
                    source="network",
                    original_reference=original_reference,
                    resolved_url=url,
                    content_type=content_type,
                    status_code=response.status,
                    size_bytes=size_bytes,
                    sha256=sha256,
                    reference_truncated=truncated,
                )

                dedupe_key = (item.source, item.delivery_type, item.original_reference)
                if dedupe_key not in dedupe_keys:
                    dedupe_keys.add(dedupe_key)
                    results.append(item)
            except Exception as exc:
                warnings.append(f"Network capture warning: {exc}")

        page.on("response", _capture_response)

        try:
            wait_until = "networkidle" if payload.wait_for_network_idle else "domcontentloaded"
            await page.goto(str(payload.url), wait_until=wait_until, timeout=payload.timeout_ms)
            if payload.additional_wait_ms > 0:
                await page.wait_for_timeout(payload.additional_wait_ms)

            dom_items = await page.evaluate(
                """() => {
                    const references = [];

                    const pushRef = (mediaType, source, value) => {
                        if (!value || typeof value !== 'string') return;
                        const trimmed = value.trim();
                        if (!trimmed) return;
                        references.push({ mediaType, source, reference: trimmed });
                    };

                    document.querySelectorAll('img').forEach((node) => {
                        pushRef('image', 'dom:img.src', node.getAttribute('src') || node.src || '');
                                                const srcset = node.getAttribute('srcset') || '';
                                                if (srcset) {
                                                    srcset.split(',').forEach((part) => {
                                                        const first = (part || '').trim().split(/\s+/)[0] || '';
                                                        pushRef('image', 'dom:img.srcset', first);
                                                    });
                                                }
                    });

                                        document.querySelectorAll('picture source').forEach((node) => {
                                            const srcset = node.getAttribute('srcset') || '';
                                            if (srcset) {
                                                srcset.split(',').forEach((part) => {
                                                    const first = (part || '').trim().split(/\s+/)[0] || '';
                                                    pushRef('image', 'dom:picture.source.srcset', first);
                                                });
                                            }
                                        });

                    document.querySelectorAll('video').forEach((node) => {
                        pushRef('video', 'dom:video.src', node.getAttribute('src') || node.src || '');
                        pushRef('image', 'dom:video.poster', node.getAttribute('poster') || node.poster || '');
                    });

                    document.querySelectorAll('audio').forEach((node) => {
                        pushRef('audio', 'dom:audio.src', node.getAttribute('src') || node.src || '');
                    });

                    document.querySelectorAll('source').forEach((node) => {
                        const parentTag = node.parentElement ? node.parentElement.tagName.toLowerCase() : '';
                        const inferred = parentTag === 'audio' ? 'audio' : parentTag === 'video' ? 'video' : parentTag === 'picture' ? 'image' : 'unknown';
                        pushRef(inferred, 'dom:source.src', node.getAttribute('src') || '');
                                                const srcset = node.getAttribute('srcset') || '';
                                                if (srcset) {
                                                    srcset.split(',').forEach((part) => {
                                                        const first = (part || '').trim().split(/\s+/)[0] || '';
                                                        pushRef(inferred, 'dom:source.srcset', first);
                                                    });
                                                }
                    });

                                        document.querySelectorAll('track').forEach((node) => {
                                            pushRef('video', 'dom:track.src', node.getAttribute('src') || '');
                                        });

                                        document.querySelectorAll('object,embed').forEach((node) => {
                                            pushRef('unknown', 'dom:embed-or-object', node.getAttribute('data') || node.getAttribute('src') || '');
                                        });

                                        document.querySelectorAll('iframe').forEach((node) => {
                                            pushRef('unknown', 'dom:iframe.src', node.getAttribute('src') || node.src || '');
                                        });

                    document.querySelectorAll('link[rel="preload"], link[rel="prefetch"], link[rel="preconnect"]').forEach((node) => {
                        const asAttr = (node.getAttribute('as') || '').toLowerCase();
                        const mediaType = asAttr === 'image' ? 'image' : asAttr === 'audio' ? 'audio' : asAttr === 'video' ? 'video' : 'unknown';
                        pushRef(mediaType, 'dom:link.href', node.getAttribute('href') || '');
                    });

                                        document.querySelectorAll('meta[property="og:image"], meta[property="og:image:url"], meta[property="og:video"], meta[property="og:video:url"], meta[property="og:audio"], meta[property="og:audio:url"], meta[name="twitter:image"], meta[name="twitter:player"]').forEach((node) => {
                        const prop = (node.getAttribute('property') || node.getAttribute('name') || '').toLowerCase();
                        const mediaType = prop.includes('video') ? 'video' : prop.includes('audio') ? 'audio' : 'image';
                        pushRef(mediaType, 'dom:meta.content', node.getAttribute('content') || '');
                    });

                                        document.querySelectorAll('script[type="application/ld+json"]').forEach((node) => {
                                            pushRef('unknown', 'dom:jsonld', node.textContent || '');
                                        });

                                        document.querySelectorAll('script:not([src])').forEach((node) => {
                                            const text = node.textContent || '';
                                            if (text && text.length <= 250000) {
                                                pushRef('unknown', 'dom:inline-script', text);
                                            }
                                        });

                                        document.querySelectorAll('script[src]').forEach((node) => {
                                            pushRef('unknown', 'dom:script.src', node.getAttribute('src') || node.src || '');
                                        });

                                        document.querySelectorAll('link[rel="stylesheet"]').forEach((node) => {
                                            pushRef('unknown', 'dom:stylesheet.href', node.getAttribute('href') || '');
                                        });

                    const styleUrlRegex = /url\((['"]?)(.*?)\1\)/gi;
                    for (const node of Array.from(document.querySelectorAll('*'))) {
                        const style = getComputedStyle(node);
                        const bgImage = style.backgroundImage || '';
                        if (bgImage && bgImage.includes('url(')) {
                            let match;
                            while ((match = styleUrlRegex.exec(bgImage)) !== null) {
                                pushRef('image', 'css:background-image', match[2]);
                            }
                        }
                    }

                    return references;
                }"""
            )

            page_url = page.url
            for row in dom_items:
                original = str(row.get("reference") or "").strip()
                if not original:
                    continue

                if row.get("source") in {"dom:jsonld", "dom:inline-script"}:
                    script_urls = re.findall(r"https?://[^\s\"'<>]+", original)
                    for matched_url in script_urls:
                        if not _is_probable_media_url(matched_url):
                            continue
                        media_type = _guess_media_type_from_url(matched_url)
                        original_reference, truncated = _normalize_reference(matched_url)
                        script_item = WebpageMediaItem(
                            media_type=media_type,
                            delivery_type="url",
                            source=str(row.get("source") or "dom:script"),
                            original_reference=original_reference,
                            resolved_url=matched_url,
                            content_type=None,
                            status_code=None,
                            size_bytes=None,
                            sha256=None,
                            reference_truncated=truncated,
                        )
                        dedupe_key = (script_item.source, script_item.delivery_type, script_item.original_reference)
                        if dedupe_key in dedupe_keys:
                            continue
                        dedupe_keys.add(dedupe_key)
                        results.append(script_item)
                    continue

                delivery_type = _delivery_type(original)
                resolved = original
                if delivery_type == "url":
                    resolved = urljoin(page_url, original)

                media_type = str(row.get("mediaType") or "unknown")

                if delivery_type == "url" and media_type == "unknown" and not _is_probable_media_url(resolved):
                    continue

                if media_type == "unknown":
                    media_type = _guess_media_type_from_url(resolved)

                content_type = None
                size_bytes = None
                sha256 = None
                status_code = None

                if delivery_type == "embedded_data":
                    header, _, payload_data = original.partition(",")
                    content_type = header[5:].split(";")[0] if header.lower().startswith("data:") else None
                    media_type = _guess_media_type_from_content_type(content_type) if content_type else media_type
                    if ";base64" in header.lower():
                        try:
                            decoded = base64.b64decode(payload_data, validate=False)
                            size_bytes = len(decoded)
                            sha256 = hashlib.sha256(decoded).hexdigest()
                        except Exception:
                            pass

                original_reference, truncated = _normalize_reference(original)
                item = WebpageMediaItem(
                    media_type=media_type,
                    delivery_type=delivery_type,
                    source=str(row.get("source") or "dom"),
                    original_reference=original_reference,
                    resolved_url=resolved,
                    content_type=content_type,
                    status_code=status_code,
                    size_bytes=size_bytes,
                    sha256=sha256,
                    reference_truncated=truncated,
                )
                dedupe_key = (item.source, item.delivery_type, item.original_reference)
                if dedupe_key in dedupe_keys:
                    continue
                dedupe_keys.add(dedupe_key)
                results.append(item)

            for item in results:
                if item.source != "network" and item.delivery_type == "url":
                    await _enrich_url_item(item, context, warnings)

            # Keep stable ordering for analysts.
            results.sort(key=lambda item: (item.media_type, item.delivery_type, item.source, item.original_reference))

            return WebpageMediaExtractResponse(
                page_url=page_url,
                total_items=len(results),
                items=results,
                warnings=warnings,
            )
        except Exception as exc:
            raise RuntimeError(f"Webpage media extraction failed: {exc}") from exc
        finally:
            await context.close()
            await browser.close()
