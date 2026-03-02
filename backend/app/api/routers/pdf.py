import json
import time
import base64

from anyio import to_thread
from celery.result import AsyncResult
from fastapi import APIRouter, Depends, File, Form, HTTPException, Query, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AccessContext, get_access_context
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.schemas.pdf import (
    ExtractResponse,
    HtmlToPdfRequest,
    SignRequest,
    SigningCertificateSummary,
    WebpageToPdfRequest,
)
from app.services.certificate_service import (
    get_or_create_platform_certificate,
    get_user_certificate_by_id,
    list_user_certificates,
    load_certificate_bundle,
    store_uploaded_certificate,
)
from app.services.extract_service import extract_pdf_text
from app.services.file_service import read_upload
from app.services.form_service import detect_form_fields, fill_form, parse_fill_payload, protect_pdf
from app.services.pdf_metadata_service import apply_standard_pdf_metadata, resolve_creator_name
from app.services.render_service import html_to_pdf, webpage_to_pdf
from app.services.signing_service import sign_pdf
from app.services.usage_service import record_usage
from app.workers.celery_app import celery_app
from app.workers.tasks import (
    detect_form_fields_task,
    extract_pdf_text_task,
    fill_form_task,
    protect_pdf_task,
    render_html_to_pdf_task,
    sign_pdf_task,
    webpage_to_pdf_task,
)

router = APIRouter(prefix="/pdf", tags=["pdf"])


def _job_response(task_id: str) -> dict:
    return {
        "task_id": task_id,
        "status": "queued",
        "status_endpoint": f"/api/v1/pdf/jobs/{task_id}",
        "result_endpoint": f"/api/v1/pdf/jobs/{task_id}/result",
    }


def _resolve_async_flag(async_flag: bool | None, auto_async: bool) -> bool:
    return auto_async if async_flag is None else async_flag


def _execution_mode_label(async_flag: bool | None, auto_async: bool, should_async: bool) -> str:
    if async_flag is True:
        return "async-forced"
    if async_flag is False:
        return "sync-forced"
    if should_async:
        return "async-auto"
    return "sync-auto"


def _auto_async_for_pdf_bytes(raw_pdf: bytes, *, ocr_fallback: bool = False) -> bool:
    size_bytes = len(raw_pdf)
    if ocr_fallback:
        return size_bytes >= 4 * 1024 * 1024
    return size_bytes >= 10 * 1024 * 1024


async def _usage(
    db: AsyncSession,
    request: Request,
    context: AccessContext,
    status_code: int,
    started_at: float,
) -> None:
    await record_usage(
        db=db,
        endpoint=request.url.path,
        method=request.method,
        status_code=status_code,
        latency_ms=int((time.perf_counter() - started_at) * 1000),
        user_id=context.user.id,
        api_key_id=context.api_key.id if context.api_key else None,
    )


@router.post("/html-to-pdf")
@limiter.limit("120/minute")
async def html_to_pdf_endpoint(
    request: Request,
    payload: HtmlToPdfRequest,
    async_flag: bool | None = Query(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        auto_async = len(payload.html) >= 250_000
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = render_html_to_pdf_task.delay(payload.model_dump(mode="json"))
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        pdf_bytes = await html_to_pdf(payload)
        creator_name = resolve_creator_name(
            email=context.user.email,
            explicit_name=context.user.full_name,
        )
        pdf_bytes = apply_standard_pdf_metadata(pdf_bytes, creator=creator_name)
        return StreamingResponse(
            content=iter([pdf_bytes]),
            media_type="application/pdf",
            headers={
                "Content-Disposition": "attachment; filename=rendered.pdf",
                "x-execution-mode": execution_mode,
            },
        )
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"HTML rendering failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/webpage-to-pdf")
@limiter.limit("90/minute")
async def webpage_to_pdf_endpoint(
    request: Request,
    payload: WebpageToPdfRequest,
    async_flag: bool | None = Query(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        auto_async = (
            payload.readiness_timeout_ms >= 120000
            or payload.additional_wait_ms >= 3000
            or payload.wait_for_network_idle
            or payload.max_scroll_passes >= 60
        )
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = webpage_to_pdf_task.delay(payload.model_dump())
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        pdf_bytes = await webpage_to_pdf(payload)
        creator_name = resolve_creator_name(
            email=context.user.email,
            explicit_name=context.user.full_name,
        )
        pdf_bytes = apply_standard_pdf_metadata(pdf_bytes, creator=creator_name)
        return StreamingResponse(
            content=iter([pdf_bytes]),
            media_type="application/pdf",
            headers={
                "Content-Disposition": "attachment; filename=webpage.pdf",
                "x-execution-mode": execution_mode,
            },
        )
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Webpage rendering failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/extract-text", response_model=ExtractResponse)
@limiter.limit("120/minute")
async def extract_text_endpoint(
    request: Request,
    file: UploadFile = File(...),
    ocr_fallback: bool = Form(True),
    ocr_languages: str | None = Form(None, example="eng"),
    ocr_dpi: int | None = Form(None, ge=120, le=600, example=300),
    password: str | None = Form(None, example="secret123"),
    page_range: str | None = Form(None, example="1-3"),
    async_flag: bool | None = Form(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        raw_pdf = await read_upload(file)
        auto_async = _auto_async_for_pdf_bytes(raw_pdf, ocr_fallback=ocr_fallback)
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = extract_pdf_text_task.delay(
                {
                    "pdf_base64": base64.b64encode(raw_pdf).decode("utf-8"),
                    "ocr_fallback": ocr_fallback,
                    "ocr_languages": ocr_languages,
                    "ocr_dpi": ocr_dpi,
                    "password": password,
                    "page_range": page_range,
                }
            )
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        parsed = extract_pdf_text(
            raw_pdf,
            ocr_fallback=ocr_fallback,
            ocr_languages=ocr_languages,
            ocr_dpi=ocr_dpi,
            password=password,
            page_range=page_range,
        )
        return JSONResponse(content=ExtractResponse(**parsed).model_dump(), headers={"x-execution-mode": execution_mode})
    except ValueError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Extraction failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/form-fields")
@limiter.limit("120/minute")
async def detect_form_fields_endpoint(
    request: Request,
    file: UploadFile = File(...),
    password: str | None = Form(None, example="secret123"),
    async_flag: bool | None = Form(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        raw_pdf = await read_upload(file)
        auto_async = _auto_async_for_pdf_bytes(raw_pdf)
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = detect_form_fields_task.delay(
                {
                    "pdf_base64": base64.b64encode(raw_pdf).decode("utf-8"),
                    "password": password,
                }
            )
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        fields = detect_form_fields(raw_pdf, password=password)
        return JSONResponse(content={"fields": fields, "count": len(fields)}, headers={"x-execution-mode": execution_mode})
    except ValueError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Form field scan failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/fill-form")
@limiter.limit("120/minute")
async def fill_form_endpoint(
    request: Request,
    file: UploadFile = File(...),
    payload_json: str = Form(...),
    password: str | None = Form(None, example="secret123"),
    async_flag: bool | None = Form(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        raw_pdf = await read_upload(file)
        fields, dynamic_fields = parse_fill_payload(payload_json)

        auto_async = _auto_async_for_pdf_bytes(raw_pdf) or len(fields) >= 75 or len(dynamic_fields) >= 50
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = fill_form_task.delay(
                {
                    "pdf_base64": base64.b64encode(raw_pdf).decode("utf-8"),
                    "fields": fields,
                    "dynamic_fields": dynamic_fields,
                    "password": password,
                }
            )
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        output = fill_form(raw_pdf, fields, dynamic_fields, password=password)
        creator_name = resolve_creator_name(
            email=context.user.email,
            explicit_name=context.user.full_name,
        )
        output = apply_standard_pdf_metadata(output, creator=creator_name)
        return StreamingResponse(
            content=iter([output]),
            media_type="application/pdf",
            headers={
                "Content-Disposition": "attachment; filename=filled.pdf",
                "x-execution-mode": execution_mode,
            },
        )
    except json.JSONDecodeError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=f"Invalid payload JSON: {exc}") from exc
    except ValueError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Form filling failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/protect")
@limiter.limit("120/minute")
async def protect_pdf_endpoint(
    request: Request,
    file: UploadFile = File(...),
    password: str = Form(..., example="StrongPass123!"),
    async_flag: bool | None = Form(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        raw_pdf = await read_upload(file)

        auto_async = _auto_async_for_pdf_bytes(raw_pdf)
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = protect_pdf_task.delay(
                {
                    "pdf_base64": base64.b64encode(raw_pdf).decode("utf-8"),
                    "password": password,
                }
            )
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        protected = protect_pdf(raw_pdf, password)
        return StreamingResponse(
            content=iter([protected]),
            media_type="application/pdf",
            headers={
                "Content-Disposition": "attachment; filename=protected.pdf",
                "x-execution-mode": execution_mode,
            },
        )
    except ValueError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"PDF protection failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/sign")
@limiter.limit("90/minute")
async def sign_pdf_endpoint(
    request: Request,
    file: UploadFile = File(...),
    payload_json: str = Form(...),
    password: str | None = Form(None, example="secret123"),
    cert_file: UploadFile | None = File(None),
    async_flag: bool | None = Form(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        payload = SignRequest.model_validate_json(payload_json)
        raw_pdf = await read_upload(file)
        cert_bytes: bytes | None = None
        cert_password: str | None = None

        if payload.use_digital_signature:
            if cert_file:
                cert_bytes = await read_upload(cert_file)
                await store_uploaded_certificate(
                    db=db,
                    user=context.user,
                    cert_bytes=cert_bytes,
                    filename=cert_file.filename,
                    password=payload.cert_pfx_password,
                )
                cert_password = payload.cert_pfx_password
            elif payload.certificate_id:
                cert_record = await get_user_certificate_by_id(db, context.user, payload.certificate_id)
                if not cert_record:
                    raise HTTPException(
                        status_code=status.HTTP_404_NOT_FOUND,
                        detail="Signing certificate not found for user",
                    )
                cert_bytes, cert_password = load_certificate_bundle(cert_record)
            elif not payload.cert_pfx_path:
                cert_record = await get_or_create_platform_certificate(db, context.user)
                cert_bytes, cert_password = load_certificate_bundle(cert_record)

        auto_async = _auto_async_for_pdf_bytes(raw_pdf) or payload.use_digital_signature
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = sign_pdf_task.delay(
                {
                    "pdf_base64": base64.b64encode(raw_pdf).decode("utf-8"),
                    "sign_payload": payload.model_dump(mode="json"),
                    "cert_base64": base64.b64encode(cert_bytes).decode("utf-8") if cert_bytes else None,
                    "cert_password": cert_password,
                    "pdf_password": password,
                }
            )
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        signed = await to_thread.run_sync(
            sign_pdf,
            raw_pdf,
            payload,
            cert_bytes,
            cert_password,
            password,
        )
        return StreamingResponse(
            content=iter([signed]),
            media_type="application/pdf",
            headers={
                "Content-Disposition": "attachment; filename=signed.pdf",
                "x-execution-mode": execution_mode,
            },
        )
    except ValidationError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=f"Invalid sign payload: {exc}") from exc
    except ValueError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=f"Invalid signing input: {exc}") from exc
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Signing failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.get("/signing-certificates", response_model=list[SigningCertificateSummary])
@limiter.limit("120/minute")
async def list_signing_certificates_endpoint(
    request: Request,
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> list[SigningCertificateSummary]:
    started_at = time.perf_counter()
    status_code = 200
    try:
        certificates = await list_user_certificates(db, context.user)
        return [
            SigningCertificateSummary(
                id=item.id,
                source=item.source,
                original_filename=item.original_filename,
                subject=item.subject,
                not_valid_after=item.not_valid_after,
                is_active=item.is_active,
                created_at=item.created_at,
                last_used_at=item.last_used_at,
            )
            for item in certificates
        ]
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Certificate listing failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/jobs/html-to-pdf")
@limiter.limit("120/minute")
async def create_html_render_job(
    request: Request,
    payload: HtmlToPdfRequest,
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> dict:
    started_at = time.perf_counter()
    status_code = 200
    try:
        task = render_html_to_pdf_task.delay(payload.model_dump())
        return {"task_id": task.id, "status": "queued"}
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Failed to enqueue job: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.get("/jobs/{task_id}")
@limiter.limit("240/minute")
async def get_job_status(
    request: Request,
    task_id: str,
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> JSONResponse:
    started_at = time.perf_counter()
    status_code = 200
    try:
        result = AsyncResult(task_id, app=celery_app)
        body = {"task_id": task_id, "state": result.state}
        if result.successful():
            task_result = result.result
            if isinstance(task_result, dict) and task_result.get("result_type") == "pdf":
                body["result"] = {
                    "result_type": "pdf",
                    "filename": task_result.get("filename", "output.pdf"),
                    "size_bytes": len(task_result.get("content_base64", "")),
                }
            else:
                body["result"] = task_result
        elif result.failed():
            body["error"] = str(result.result)
        return JSONResponse(content=body, headers={"x-execution-mode": "job-status"})
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Could not load task status: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.get("/jobs/{task_id}/result")
@limiter.limit("240/minute")
async def get_job_result(
    request: Request,
    task_id: str,
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200
    try:
        result = AsyncResult(task_id, app=celery_app)
        if not result.ready():
            status_code = status.HTTP_409_CONFLICT
            raise HTTPException(
                status_code=status_code,
                detail="Task is not finished yet",
                headers={"x-execution-mode": "job-result"},
            )

        if result.failed():
            status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
            raise HTTPException(
                status_code=status_code,
                detail=str(result.result),
                headers={"x-execution-mode": "job-result"},
            )

        payload = result.result if isinstance(result.result, dict) else {"result_type": "json", "data": result.result}
        if payload.get("result_type") == "pdf":
            content_b64 = payload.get("content_base64")
            if not isinstance(content_b64, str) or not content_b64:
                status_code = 500
                raise HTTPException(status_code=status_code, detail="Task completed without PDF payload")
            pdf_bytes = base64.b64decode(content_b64)
            filename = str(payload.get("filename") or "output.pdf")
            return StreamingResponse(
                content=iter([pdf_bytes]),
                media_type="application/pdf",
                headers={
                    "Content-Disposition": f"attachment; filename={filename}",
                    "x-execution-mode": "job-result",
                },
            )

        return JSONResponse(
            content=payload.get("data", payload),
            headers={"x-execution-mode": "job-result"},
        )
    except HTTPException:
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=status_code, detail=f"Could not load task result: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)
