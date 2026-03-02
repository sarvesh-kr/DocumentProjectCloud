from time import perf_counter

from fastapi import APIRouter, Header, HTTPException, Request, Response, status
from prometheus_client import CONTENT_TYPE_LATEST, Counter, Gauge, Histogram, generate_latest
from starlette.middleware.base import BaseHTTPMiddleware

from app.core.config import get_settings

REQUEST_COUNT = Counter(
    "http_requests_total",
    "Total HTTP requests",
    ["method", "route", "status_code"],
)
REQUEST_LATENCY = Histogram(
    "http_request_duration_seconds",
    "HTTP request latency in seconds",
    ["method", "route"],
    buckets=(0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10),
)
IN_PROGRESS = Gauge("http_requests_in_progress", "HTTP requests currently in progress")


class PrometheusMetricsMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request: Request, call_next):
        IN_PROGRESS.inc()
        start = perf_counter()
        route_path = request.url.path

        try:
            response = await call_next(request)
            route = request.scope.get("route")
            if route and getattr(route, "path", None):
                route_path = route.path

            elapsed = perf_counter() - start
            REQUEST_LATENCY.labels(method=request.method, route=route_path).observe(elapsed)
            REQUEST_COUNT.labels(
                method=request.method,
                route=route_path,
                status_code=str(response.status_code),
            ).inc()
            return response
        finally:
            IN_PROGRESS.dec()


metrics_router = APIRouter()


@metrics_router.get("/metrics", include_in_schema=False)
async def metrics(x_metrics_token: str | None = Header(None)) -> Response:
    settings = get_settings()
    if not settings.metrics_enabled:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Not found")
    if not settings.metrics_token_matches(x_metrics_token):
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Unauthorized")
    return Response(generate_latest(), media_type=CONTENT_TYPE_LATEST)
