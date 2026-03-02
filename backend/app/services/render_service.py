from collections.abc import Iterable
import re
from urllib.parse import urlparse

from playwright.async_api import async_playwright

from app.schemas.pdf import HtmlToPdfRequest, WebpageToPdfRequest


_NUMERIC_ONLY = re.compile(r"^\d+(\.\d+)?$")
_ALLOWED_FORMATS = {"LETTER", "LEGAL", "TABLOID", "LEDGER", "A0", "A1", "A2", "A3", "A4", "A5", "A6"}
_DESKTOP_UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)
_MOBILE_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1"
)


def _normalize_length(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    if _NUMERIC_ONLY.match(cleaned):
        return f"{cleaned}px"
    return cleaned


def _normalize_page_format(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = str(value).strip()
    if not cleaned:
        return None
    upper = cleaned.upper()
    return upper if upper in _ALLOWED_FORMATS else cleaned


def _pdf_options_from_request(payload: HtmlToPdfRequest | WebpageToPdfRequest) -> dict:
    options = {
        "landscape": payload.landscape if hasattr(payload, "landscape") else False,
        "print_background": getattr(payload, "print_background", True),
        "prefer_css_page_size": getattr(payload, "prefer_css_page_size", True),
    }

    header_template = getattr(payload, "header_template", None)
    footer_template = getattr(payload, "footer_template", None)
    if header_template or footer_template:
        options["display_header_footer"] = True
        if header_template:
            options["header_template"] = header_template
        if footer_template:
            options["footer_template"] = footer_template

    margin = {
        "top": _normalize_length(payload.margin.top),
        "right": _normalize_length(payload.margin.right),
        "bottom": _normalize_length(payload.margin.bottom),
        "left": _normalize_length(payload.margin.left),
    }
    if all(margin.values()):
        options["margin"] = margin

    width = _normalize_length(payload.width)
    height = _normalize_length(payload.height)
    page_format = _normalize_page_format(payload.page_format)
    if width and height:
        options["width"] = width
        options["height"] = height
    elif page_format:
        options["format"] = page_format

    return options


async def _set_context_cookies(context, cookies: Iterable[dict]) -> None:
    cookies = list(cookies)
    if cookies:
        await context.add_cookies(cookies)


def _is_youtube_url(url: str) -> bool:
    netloc = (urlparse(url).netloc or "").lower()
    return "youtube.com" in netloc or "youtu.be" in netloc


async def _set_domain_defaults(context, url: str) -> None:
    if _is_youtube_url(url):
        # Helps avoid a persistent consent interstitial on first navigation.
        await context.add_cookies(
            [
                {
                    "name": "CONSENT",
                    "value": "YES+cb",
                    "domain": ".youtube.com",
                    "path": "/",
                    "secure": True,
                    "httpOnly": False,
                }
            ]
        )


async def _dismiss_common_overlays(page) -> None:
    button_name_patterns = [
        r"accept all",
        r"accept",
        r"i agree",
        r"agree",
        r"got it",
        r"continue",
        r"yes,? i agree",
        r"allow all",
    ]

    for pattern in button_name_patterns:
        try:
            locator = page.get_by_role("button", name=re.compile(pattern, re.IGNORECASE))
            if await locator.count() > 0:
                await locator.first.click(timeout=1200)
        except Exception:
            continue

    try:
        await page.evaluate(
            """() => {
                const selectors = [
                    '[aria-modal="true"]',
                    '[role="dialog"]',
                    'ytd-consent-bump-v2-lightbox',
                    '#consent-bump',
                    '.consent-banner',
                    '.cookie-banner'
                ];
                for (const selector of selectors) {
                    const nodes = document.querySelectorAll(selector);
                    nodes.forEach((node) => {
                        if (node instanceof HTMLElement) {
                            node.style.display = 'none';
                            node.style.visibility = 'hidden';
                        }
                    });
                }
                if (document.body) {
                    document.body.style.overflow = 'auto';
                }
            }"""
        )
    except Exception:
        pass


async def _wait_for_meaningful_content(page, timeout_ms: int) -> None:
    try:
        await page.wait_for_function(
            """() => {
                const body = document.body;
                if (!body) return false;
                const textLength = (body.innerText || '').replace(/\\s+/g, ' ').trim().length;
                const mediaCount = document.querySelectorAll('img,video,canvas,svg,iframe').length;
                return textLength > 200 || mediaCount > 3;
            }""",
            timeout=timeout_ms,
        )
    except Exception:
        pass

    try:
        await page.wait_for_function(
            """() => {
                const loadingNodes = document.querySelectorAll(
                    '[aria-busy="true"], .loading, [class*="skeleton"], [class*="placeholder"]'
                );
                return loadingNodes.length === 0;
            }""",
            timeout=min(timeout_ms, 12000),
        )
    except Exception:
        pass

    try:
        await page.evaluate(
            """() => document.fonts && document.fonts.ready
                ? document.fonts.ready.then(() => true)
                : true"""
        )
    except Exception:
        pass


async def _auto_scroll_page(page, step_px: int, delay_ms: int, max_passes: int) -> None:
    try:
        await page.evaluate(
            """async ({ step, delay, passes }) => {
                const root = document.scrollingElement || document.documentElement;
                if (!root) return;
                let previousTop = -1;
                for (let i = 0; i < passes; i++) {
                    const maxTop = Math.max(root.scrollHeight - window.innerHeight, 0);
                    if (maxTop === 0) break;
                    const nextTop = Math.min(root.scrollTop + step, maxTop);
                    root.scrollTo(0, nextTop);
                    await new Promise((resolve) => setTimeout(resolve, delay));
                    if (nextTop === previousTop || nextTop >= maxTop) break;
                    previousTop = nextTop;
                }
                root.scrollTo(0, 0);
            }""",
            {"step": step_px, "delay": delay_ms, "passes": max_passes},
        )
    except Exception:
        pass


async def html_to_pdf(payload: HtmlToPdfRequest) -> bytes:
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True, args=["--disable-dev-shm-usage", "--no-sandbox"])
        context = await browser.new_context()
        page = await context.new_page()
        await page.set_content(payload.html, wait_until="networkidle")
        pdf_bytes = await page.pdf(**_pdf_options_from_request(payload))
        await context.close()
        await browser.close()
        return pdf_bytes


async def webpage_to_pdf(payload: WebpageToPdfRequest) -> bytes:
    async with async_playwright() as p:
        browser = await p.chromium.launch(
            headless=True,
            args=[
                "--disable-dev-shm-usage",
                "--no-sandbox",
                "--disable-blink-features=AutomationControlled",
            ],
        )
        viewport = {"width": payload.viewport_width, "height": payload.viewport_height}
        user_agent = payload.user_agent
        if not user_agent:
            user_agent = _MOBILE_UA if payload.mobile_viewport else _DESKTOP_UA

        context = await browser.new_context(
            viewport=viewport,
            user_agent=user_agent,
            locale="en-US",
            java_script_enabled=True,
            is_mobile=payload.mobile_viewport,
            has_touch=payload.mobile_viewport,
            device_scale_factor=2 if payload.mobile_viewport else 1,
        )
        await _set_domain_defaults(context, str(payload.url))
        await _set_context_cookies(context, [cookie.model_dump() for cookie in payload.cookies])
        page = await context.new_page()
        await page.set_extra_http_headers({"Accept-Language": "en-US,en;q=0.9"})
        await page.emulate_media(media=payload.media_type)

        wait_until = "networkidle" if payload.wait_for_network_idle else payload.wait_until
        await page.goto(
            str(payload.url),
            wait_until=wait_until,
            timeout=payload.readiness_timeout_ms,
        )

        await _wait_for_meaningful_content(page, timeout_ms=payload.readiness_timeout_ms)

        if payload.dismiss_overlays:
            await _dismiss_common_overlays(page)

        if payload.wait_for_selector:
            try:
                await page.wait_for_selector(
                    payload.wait_for_selector,
                    timeout=payload.readiness_timeout_ms,
                )
            except Exception:
                pass

        if payload.auto_scroll:
            await _auto_scroll_page(
                page,
                step_px=payload.scroll_step_px,
                delay_ms=payload.scroll_delay_ms,
                max_passes=payload.max_scroll_passes,
            )

        await _wait_for_meaningful_content(page, timeout_ms=min(payload.readiness_timeout_ms, 20000))
        if payload.additional_wait_ms > 0:
            await page.wait_for_timeout(payload.additional_wait_ms)

        pdf_bytes = await page.pdf(**_pdf_options_from_request(payload))
        await context.close()
        await browser.close()
        return pdf_bytes
