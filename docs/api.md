# Document Infrastructure API Overview

Base path: `/api/v1`

## Authentication

- `POST /auth/register` -> create user
- `POST /auth/login` -> get JWT access token
- `POST /auth/tokens` -> generate additional JWT access token with selected expiry (requires bearer auth)
- `GET /auth/me` -> current user

## API Keys

- `POST /keys` -> create API key (returned once)
- `GET /keys` -> list keys
- `DELETE /keys/{key_id}` -> revoke key

## PDF APIs

- `POST /pdf/html-to-pdf`
  - Input: `HtmlToPdfRequest`
  - Output: PDF binary
- `POST /pdf/webpage-to-pdf`
  - Input: URL + rendering options/cookies/viewport
  - Output: PDF binary
- `POST /pdf/extract-text`
  - Input: multipart `file`, `ocr_fallback`, optional `ocr_languages` (e.g. `eng+hin+ara+osd`), optional `ocr_dpi` (120-600)
  - Output: structured extraction JSON
- `POST /pdf/form-fields`
  - Input: multipart `file`
  - Output: field list with type + coordinates
- `POST /pdf/fill-form`
  - Input: multipart `file`, `payload_json`
  - Output: filled PDF
- `POST /pdf/sign`
  - Input: multipart `file`, `payload_json`, optional multipart `cert_file` (`.pfx/.p12`)
  - Output: signed PDF
- `GET /pdf/signing-certificates`
  - Output: certificate metadata list for current user (safe fields only, includes certificate `id`)
- `POST /pdf/jobs/html-to-pdf`
  - Input: render payload
  - Output: queued task id
- `GET /pdf/jobs/{task_id}`
  - Output: async task state/result
- `GET /pdf/jobs/{task_id}/result`
  - Output: final task result payload (JSON) or streamed PDF binary for PDF-producing tasks

## Sync or Async execution mode

For file generation/extraction/modification endpoints, you can choose execution mode per request:

- If `async` is explicitly provided (`true` or `false`), that explicit value always wins.
- If `async` is omitted, server applies workload-aware auto behavior:
  - small/simple requests usually run synchronously
  - larger/heavier requests are queued asynchronously

When asynchronous, API returns `202` with:
  - `task_id`
  - `status_endpoint` (`/api/v1/pdf/jobs/{task_id}`)
  - `result_endpoint` (`/api/v1/pdf/jobs/{task_id}/result`)

All async-capable endpoints also return header `x-execution-mode` with one of:

- `sync-forced` (client sent `async=false`)
- `async-forced` (client sent `async=true`)
- `sync-auto` (client omitted `async`; server decided sync)
- `async-auto` (client omitted `async`; server decided async)

Job polling endpoints return:

- `job-status` for `GET /pdf/jobs/{task_id}`
- `job-result` for `GET /pdf/jobs/{task_id}/result`

Supported endpoints:

- `POST /pdf/html-to-pdf` (`async` as query parameter)
- `POST /pdf/webpage-to-pdf` (`async` as query parameter)
- `POST /pdf/extract-text` (`async` as multipart form field)
- `POST /pdf/form-fields` (`async` as multipart form field)
- `POST /pdf/fill-form` (`async` as multipart form field)
- `POST /pdf/protect` (`async` as multipart form field)
- `POST /pdf/sign` (`async` as multipart form field)
- `POST /templates/{template_id}/extract` (`async` as multipart form field)
- `POST /images/metadata` (`async` as multipart form field)
- `POST /webpage-media/extract` (`async` as query parameter)

Important:

- Only `async` is supported as client input parameter name.
- Use `async` exactly as shown in endpoint samples (query or multipart form field, depending on endpoint).

### Async request samples (all async-capable endpoints)

Use these test variables in terminal:

```bash
BASE_URL=http://127.0.0.1:8000
TOKEN=<bearer-token>
```

#### Query parameter (`async`) endpoints

`POST /pdf/html-to-pdf`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/html-to-pdf?async=true" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-raw '{"html":"<html><body><h1>Hello</h1></body></html>","options":{}}'
```

`POST /pdf/webpage-to-pdf`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/webpage-to-pdf?async=true" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-raw '{"url":"https://example.com","wait_for":"networkidle","options":{}}'
```

`POST /webpage-media/extract`

```bash
curl -X POST "$BASE_URL/api/v1/webpage-media/extract?async=true" \
  -H "Authorization: Bearer $TOKEN" \
  -H "Content-Type: application/json" \
  --data-raw '{"url":"https://example.com","include_images":true,"include_videos":true}'
```

#### Multipart form field (`async`) endpoints

`POST /pdf/extract-text`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/extract-text" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F "async=true"
```

`POST /pdf/form-fields`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/form-fields" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F "async=true"
```

`POST /pdf/fill-form`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/fill-form" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F 'payload_json={"field_values":{"full_name":"Jane Doe"}}' \
  -F "async=true"
```

`POST /pdf/protect`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/protect" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F "password=StrongPass123!" \
  -F "async=true"
```

`POST /pdf/sign`

```bash
curl -X POST "$BASE_URL/api/v1/pdf/sign" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F 'payload_json={"signer_name":"Jane Doe","reason":"Approved","position":{"page_number":1,"x":70,"y":120,"width":240,"height":80}}' \
  -F "async=true"
```

`POST /templates/{template_id}/extract`

```bash
curl -X POST "$BASE_URL/api/v1/templates/<template_id>/extract" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.pdf" \
  -F "async=true"
```

`POST /images/metadata`

```bash
curl -X POST "$BASE_URL/api/v1/images/metadata" \
  -H "Authorization: Bearer $TOKEN" \
  -F "file=@sample.png" \
  -F "async=true"
```

## Template APIs

- `POST /templates`
  - Input: template metadata + regions
- `GET /templates`
  - Output: saved templates
- `POST /templates/{template_id}/extract`
  - Input: multipart PDF, optional query `ocr_fallback`, `ocr_languages`, `ocr_dpi`
  - Output: region extraction result payload

## Auth modes for protected endpoints

- `Authorization: Bearer <jwt>`
- `X-API-Key: <key>`

Swagger `/docs` exposes both authorize methods explicitly; use either Bearer token or API key for protected routes.

## Auth scopes

- Protected endpoints accept either Bearer token auth or `X-API-Key` auth.
- No additional per-scope input is required in API requests.

## Test environments

- Local Docker API: `http://127.0.0.1:8000`
- Local OpenAPI docs: `http://127.0.0.1:8000/docs`
- Local OpenAPI JSON: `http://127.0.0.1:8000/openapi.json`
- Dashboard API Console: use the same API base URL as your running environment.

### Access token expiry options (`POST /auth/tokens`)

Request payload:

```json
{
  "expires_in": "1h"
}
```

Supported values:

- `1h`
- `3h`
- `12h`
- `1d`
- `1mo`
- `6mo`
- `1y`

Response includes generated `access_token` and `expires_at` timestamp.

## Response semantics

- JSON for metadata/extraction endpoints
- `application/pdf` stream for PDF-producing endpoints

## Signing modes (`POST /pdf/sign`)

`payload_json` supports both visual signature mode (type/draw) and digital signature mode (certificate-backed) using `use_digital_signature`.

### 1) Visual signature (Type/Draw)

Use this when you want a visible typed/drawn signature overlay only (no certificate-based crypto signing).

Set `use_digital_signature` to `false`.

Validation rule: when `use_digital_signature=false`, at least one of `typed_signature` or `signature_image_base64` is required.
Validation rule: never send both `typed_signature` and `signature_image_base64` in the same request.

```json
{
  "signer_name": "Jane Doe",
  "use_digital_signature": false,
  "typed_signature": "Jane Doe",
  "signature_image_base64": "iVBORw0KGgoAAA...",
  "reason": "Approved",
  "location": "Remote",
  "show_signature_message": false,
  "position": {
    "page_number": 1,
    "x": 70,
    "y": 120,
    "width": 240,
    "height": 80
  }
}
```

### 2) Digital signature

Set `use_digital_signature` to `true` (default if omitted).

Use one of these certificate sources:

- **Platform cert (default):** send no certificate input; backend auto-uses/creates user cert.
- **Upload cert:** attach multipart `cert_file` (`.pfx/.p12`) + include `cert_pfx_password` in payload.
- **Stored cert by id:** set `certificate_id` from `GET /pdf/signing-certificates`.

```json
{
  "signer_name": "Jane Doe",
  "use_digital_signature": true,
  "reason": "Approved",
  "location": "Remote",
  "show_signature_message": true,
  "certificate_id": "9d4f0c9e-5c1b-4a5d-8d46-2f5e9d3c0a1b",
  "position": {
    "page_number": 1,
    "x": 70,
    "y": 120,
    "width": 240,
    "height": 80
  }
}
```

Notes:

- If `use_digital_signature=false`, certificate inputs are ignored and only visual signature data is used.
- `show_signature_message=false` keeps the PDF cryptographically signed but hides the visible signature widget.
- Position fields are shared by both modes.

### Validation errors (`422`) for `POST /pdf/sign`

Example: visual mode without typed/drawn signature data

```json
{
  "detail": "Invalid sign payload: 1 validation error for SignRequest\n  Value error, When use_digital_signature is false, provide typed_signature or signature_image_base64"
}
```

Example: missing required signer name

```json
{
  "detail": "Invalid sign payload: 1 validation error for SignRequest\nsigner_name\n  String should have at least 1 character"
}
```

Example: both typed and drawn signature provided (`422`)

```json
{
  "detail": "Invalid sign payload: 1 validation error for SignRequest\n  Value error, Provide only one of typed_signature or signature_image_base64"
}
```

Example: invalid `certificate_id` in digital mode (`404`)

```json
{
  "detail": "Signing certificate not found for user"
}
```
