from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.openapi.docs import get_swagger_ui_html
from fastapi.openapi.utils import get_openapi
from fastapi.responses import RedirectResponse, Response
from slowapi import _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.middleware import SlowAPIMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.middleware.httpsredirect import HTTPSRedirectMiddleware
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.router import api_router
from app.core.config import get_settings
from app.core.database import init_db
from app.core.metrics import PrometheusMetricsMiddleware, metrics_router
from app.core.rate_limit import limiter

settings = get_settings()


class SecurityHeadersMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
        response.headers.setdefault("Cross-Origin-Opener-Policy", "same-origin")
        response.headers.setdefault("Cross-Origin-Resource-Policy", "same-site")
        response.headers.setdefault("X-Permitted-Cross-Domain-Policies", "none")
        if settings.environment.strip().lower() in {"prod", "production"}:
            response.headers.setdefault("Strict-Transport-Security", "max-age=31536000; includeSubDomains")
        return response


@asynccontextmanager
async def lifespan(_: FastAPI):
    if settings.auto_create_tables:
        await init_db()
    yield


app = FastAPI(
    title=settings.app_name,
    version="0.1.0",
    lifespan=lifespan,
    docs_url=None,
    redoc_url="/redoc",
)

app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)
app.add_middleware(SlowAPIMiddleware)
app.add_middleware(PrometheusMetricsMiddleware)
if settings.force_https_redirect:
    app.add_middleware(HTTPSRedirectMiddleware)

trusted_hosts = settings.parsed_trusted_hosts
if trusted_hosts != ["*"]:
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=trusted_hosts)

if settings.security_headers_enabled:
    app.add_middleware(SecurityHeadersMiddleware)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.parsed_cors_origins,
    allow_credentials=settings.cors_allow_credentials,
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(api_router)
app.include_router(metrics_router)


def custom_openapi():
    if app.openapi_schema:
        return app.openapi_schema

    schema = get_openapi(
        title=app.title,
        version=app.version,
        routes=app.routes,
        description=app.description,
    )

    components = schema.setdefault("components", {})
    security_schemes = components.setdefault("securitySchemes", {})
    security_schemes.setdefault("HTTPBearer", {"type": "http", "scheme": "bearer"})
    security_schemes.setdefault("APIKeyHeader", {"type": "apiKey", "in": "header", "name": "X-API-Key"})

    unprotected = {
        "/api/v1/health",
        "/api/v1/auth/register",
        "/api/v1/auth/login",
    }

    for path, path_item in schema.get("paths", {}).items():
        if path in unprotected:
            continue
        for method in ("get", "post", "put", "patch", "delete", "options", "head"):
            operation = path_item.get(method)
            if not operation:
                continue
            operation["security"] = [{"HTTPBearer": []}, {"APIKeyHeader": []}]

    def _rewrite_async_key(node):
        if isinstance(node, dict):
            properties = node.get("properties")
            if isinstance(properties, dict):
                if "async_mode" in properties and "async" not in properties:
                    properties["async"] = properties.pop("async_mode")
                if "async_flag" in properties and "async" not in properties:
                    properties["async"] = properties.pop("async_flag")

                ocr_languages = properties.get("ocr_languages")
                if isinstance(ocr_languages, dict) and "example" not in ocr_languages:
                    ocr_languages["example"] = "eng"

                ocr_dpi = properties.get("ocr_dpi")
                if isinstance(ocr_dpi, dict):
                    ocr_dpi.setdefault("minimum", 120)
                    ocr_dpi.setdefault("maximum", 600)
                    ocr_dpi.setdefault("example", 300)

                page_range = properties.get("page_range")
                if isinstance(page_range, dict) and "example" not in page_range:
                    page_range["example"] = "1-3"

                password = properties.get("password")
                if isinstance(password, dict) and "example" not in password:
                    password["example"] = "secret123"

            required = node.get("required")
            if isinstance(required, list):
                node["required"] = [
                    "async" if item in {"async_mode", "async_flag"} else item
                    for item in required
                ]

            for value in node.values():
                _rewrite_async_key(value)
            return

        if isinstance(node, list):
            for item in node:
                _rewrite_async_key(item)

    _rewrite_async_key(schema)

    app.openapi_schema = schema
    return app.openapi_schema


app.openapi = custom_openapi


@app.get("/docs", include_in_schema=False)
async def custom_swagger_ui():
    return get_swagger_ui_html(
        openapi_url=app.openapi_url,
        title=f"{app.title} - Swagger UI",
        swagger_favicon_url="/logo.svg",
    )


@app.get("/logo.svg", include_in_schema=False)
async def docs_logo():
    return RedirectResponse(url="http://localhost:3000/logo.svg", status_code=307)
