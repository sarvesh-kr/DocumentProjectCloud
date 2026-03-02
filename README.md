# Document Forge Cloud Platform

Modern developer-first document infrastructure with rendering, extraction, form intelligence, and signing.

## Stack

- Backend: FastAPI, PostgreSQL, Redis, Celery, Playwright Chromium, PyMuPDF, Tesseract, pyHanko
- Frontend: Next.js (App Router), TypeScript, TailwindCSS, React PDF, signature and form builder tooling
- Infra: Docker multi-service stack for API, worker, frontend, Postgres, Redis

## Core capabilities

- User registration and login
- Encrypted API key generation and storage
- Usage tracking and endpoint-level rate limiting
- HTML to PDF rendering with modern CSS and print controls
- Webpage to PDF rendering with SPA/lazy-load handling, auth cookies, mobile viewport options
- PDF to text extraction with structured layout output and OCR fallback
- PDF form field detection with coordinates and types
- Fill PDF forms with AcroForm support and dynamic text overlays
- Digital signing with drawn/typed signatures and optional certificate signing via pyHanko
- Region-based extraction templates and template-driven extraction API
- Frontend extraction studio, form builder, and signing interface

## Quickstart (local)

### 1) Backend

```powershell
cd backend
python -m venv .venv
.\.venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
python -m pip install -r requirements.lock
python -m playwright install chromium
copy .env.example .env
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

### 2) Worker

```powershell
cd backend
.\.venv\Scripts\Activate.ps1
celery -A app.workers.celery_app.celery_app worker --loglevel=INFO
```

### 3) Frontend

```powershell
cd frontend
npm ci
copy .env.example .env.local
npm run dev
```

### 4) Dockerized stack

```powershell
docker compose up --build
```

Use this base compose file for local development and testing.

Services:

- Frontend: http://localhost:3000
- Backend docs: http://localhost:8000/docs

## Project layout

```text
backend/
  app/
    api/
    core/
    models/
    schemas/
    services/
    workers/
frontend/
  app/
  components/
  lib/
docs/
docker-compose.yml
```

## Security and performance notes

- API keys are never stored in plain text (SHA-256 hash + Fernet encryption at rest)
- File upload limits and secure file permissions are enforced
- API endpoints include rate limiting and usage logging
- Heavy workloads can run through Celery workers
- Rendering uses headless Chromium (Playwright), not legacy PDF engines

## Documentation

- Architecture: `docs/architecture.md`
- API overview: `docs/api.md`
- Production accountability checklist: `docs/production-accountability.md`

## API testing quick reference

Test environment:

- API base URL: `http://127.0.0.1:8000`
- OpenAPI docs: `http://127.0.0.1:8000/docs`
- OpenAPI JSON: `http://127.0.0.1:8000/openapi.json`

Auth for protected endpoints:

- `Authorization: Bearer <token>` or
- `X-API-Key: <key>`

Async-capable endpoints and correct `async` placement:

- Query parameter: `POST /api/v1/pdf/html-to-pdf?async=true`
- Query parameter: `POST /api/v1/pdf/webpage-to-pdf?async=true`
- Query parameter: `POST /api/v1/webpage-media/extract?async=true`
- Multipart form field: `POST /api/v1/pdf/extract-text` with `-F "async=true"`
- Multipart form field: `POST /api/v1/pdf/form-fields` with `-F "async=true"`
- Multipart form field: `POST /api/v1/pdf/fill-form` with `-F "async=true"`
- Multipart form field: `POST /api/v1/pdf/protect` with `-F "async=true"`
- Multipart form field: `POST /api/v1/pdf/sign` with `-F "async=true"`
- Multipart form field: `POST /api/v1/templates/{template_id}/extract` with `-F "async=true"`
- Multipart form field: `POST /api/v1/images/metadata` with `-F "async=true"`

Copy/paste examples:

```bash
BASE_URL=http://127.0.0.1:8000
TOKEN=<bearer-token>

# Query async example
curl -X POST "$BASE_URL/api/v1/pdf/html-to-pdf?async=true" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-raw '{"html":"<html><body><h1>Hello</h1></body></html>","options":{}}'

# Multipart async example
curl -X POST "$BASE_URL/api/v1/pdf/extract-text" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F "async=true"
```

For full endpoint-by-endpoint request samples, see `docs/api.md`.

## Production deployment (compose overlay)

Why two compose files?

- `docker-compose.yml` = local development baseline (fast local iteration).
- `docker-compose.prod.yml` = production overrides (security/reliability settings, stricter env requirements).
- Docker merges them in order, so production behavior is layered without duplicating the whole stack definition.

1) Prepare production env files:

```powershell
copy backend/.env.production.example backend/.env.production
copy frontend/.env.production.example frontend/.env.production
```

2) Replace placeholder secrets and URLs in those files.

  - Must rotate `SECRET_KEY` and `ENCRYPTION_KEY` before any real deployment.

3) Deploy with production overlay:

```powershell
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Run local and production-like stacks in parallel on one machine:

```powershell
# local stack
docker compose -p doc-local up -d --build

# production-like stack (different project name and ports)
docker compose -p doc-prod -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```

Use `docker-compose.yml` + `docker-compose.prod.yml` together for production-style deployments.

4) Run release-candidate fail-fast checks (must pass before deploy):

```powershell
powershell -ExecutionPolicy Bypass -File infra/scripts/release-candidate-check.ps1
```

## Observability and baseline load test

- Backend exposes Prometheus metrics at `GET /metrics`
- Docker includes Prometheus at `http://localhost:9090` (scrapes backend every 15s)
- Baseline k6 profile is available at `infra/loadtest/baseline.js`
- Keep `TRUSTED_HOSTS` including `backend` when Prometheus runs in Docker Compose
- Metrics endpoint supports optional `X-Metrics-Token`; set `METRICS_TOKEN` to require auth
- Local compose binds ports to `127.0.0.1` by default to reduce accidental network exposure

Run Prometheus with the stack:

```powershell
docker compose up -d backend worker frontend prometheus
```

Run baseline k6 test (requires k6 installed):

```powershell
k6 run --env BASE_URL=http://localhost:8000 infra/loadtest/baseline.js
```

Run baseline k6 test via Docker (no local k6 install needed):

```powershell
docker compose run --rm k6 run -e BASE_URL=http://backend:8000 /work/baseline.js
```
