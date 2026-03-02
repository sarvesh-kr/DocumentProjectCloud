# Architecture

## Services

- `frontend` (Next.js): Developer dashboard, extraction studio, form builder, signing UI
- `backend` (FastAPI): API-first PDF processing and document intelligence engine
- `worker` (Celery): Async processing for heavy rendering/extraction jobs
- `postgres`: Identity, API key, template, and usage event storage
- `redis`: Task broker/result backend and shared in-memory infrastructure

## Backend domains

- `auth`: registration, JWT login, authenticated profile
- `api-keys`: create/list/revoke API keys with encrypted-at-rest storage
- `pdf`: render, extract, form detect/fill, sign, async jobs
- `templates`: create and apply region extraction templates

## Data model

- `users`: account identity and credentials
- `api_keys`: keyed access for API consumers (hash + encrypted token)
- `usage_events`: per-request telemetry for usage tracking
- `extraction_templates`: reusable coordinate templates for region extraction

## Rendering and extraction engine

- HTML/Web rendering: Playwright headless Chromium
- Text extraction: PyMuPDF layout parsing
- OCR fallback: Tesseract LSTM via `pytesseract`
- Region extraction: coordinate clipping with OCR fallback

## Signing pipeline

1. UI collects typed/drawn/uploaded signature.
2. Backend overlays visible signature appearance.
3. Optional certificate signing via pyHanko (`.pfx`) produces tamper-evident signature.

## Security controls

- JWT authentication for user sessions
- API key authentication for machine access
- Rate limiting with SlowAPI
- Upload size enforcement and restricted file permissions
- Encrypted API key storage using Fernet
- Trusted host filtering and strict security response headers
- Production guardrails for CORS and secret configuration
- Optional HTTPS redirect middleware for edge-terminated deployments

## Scalability approach

- Async FastAPI handlers
- Celery queue for offloading expensive jobs
- Stateless API containers
- Separate horizontally-scalable worker tier
- Postgres + Redis managed as independent services

## Production readiness checklist

- Set `ENVIRONMENT=production`, rotate `SECRET_KEY`, and use a unique `ENCRYPTION_KEY`
- Configure explicit `CORS_ORIGINS` and `TRUSTED_HOSTS` (never `*` in production)
- Enable HTTPS at ingress and set `FORCE_HTTPS_REDIRECT=true` when terminating TLS in-app
- Size Celery limits for workload (`CELERY_TASK_*`, `CELERY_VISIBILITY_TIMEOUT_SECONDS`, worker recycling)
- Run at least one load test profile (API + queue) before each major release
- Monitor queue depth, task latency, error rates, and DB saturation in dashboards/alerts
