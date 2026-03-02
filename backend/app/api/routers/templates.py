import time
import base64

from fastapi import APIRouter, Depends, File, Form, HTTPException, Request, Response, UploadFile, status
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AccessContext, get_access_context
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.schemas.template import TemplateCreate, TemplateExtractionResult, TemplateOut
from app.services.extract_service import extract_regions_from_template
from app.services.file_service import read_upload
from app.services.template_service import create_template, get_template, list_templates
from app.services.usage_service import record_usage
from app.workers.tasks import template_extract_task

router = APIRouter(prefix="/templates", tags=["templates"])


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


@router.post("", response_model=TemplateOut)
@limiter.limit("120/minute")
async def create_template_endpoint(
    request: Request,
    payload: TemplateCreate,
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> TemplateOut:
    started_at = time.perf_counter()
    status_code = 200
    try:
        row = await create_template(db, context.user.id, payload)
        return TemplateOut.model_validate(row)
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Template creation failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.get("", response_model=list[TemplateOut])
@limiter.limit("240/minute")
async def list_template_endpoint(
    request: Request,
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> list[TemplateOut]:
    started_at = time.perf_counter()
    status_code = 200
    try:
        rows = await list_templates(db, context.user.id)
        return [TemplateOut.model_validate(row) for row in rows]
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Template list failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)


@router.post("/{template_id}/extract", response_model=TemplateExtractionResult)
@limiter.limit("120/minute")
async def apply_template_endpoint(
    request: Request,
    template_id: str,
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
        template = await get_template(db, context.user.id, template_id)
        if not template:
            status_code = status.HTTP_404_NOT_FOUND
            raise HTTPException(status_code=status_code, detail="Template not found")

        raw_pdf = await read_upload(file)
        auto_async = len(raw_pdf) >= 8 * 1024 * 1024 or ocr_fallback or bool(page_range)
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = template_extract_task.delay(
                {
                    "pdf_base64": base64.b64encode(raw_pdf).decode("utf-8"),
                    "regions": template.regions,
                    "template_id": template.id,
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

        results = extract_regions_from_template(
            raw_pdf,
            template.regions,
            ocr_fallback=ocr_fallback,
            ocr_languages=ocr_languages,
            ocr_dpi=ocr_dpi,
            password=password,
            page_range=page_range,
        )
        return JSONResponse(
            content=TemplateExtractionResult(template_id=template.id, results=results).model_dump(),
            headers={"x-execution-mode": execution_mode},
        )
    except ValueError as exc:
        status_code = status.HTTP_422_UNPROCESSABLE_ENTITY
        raise HTTPException(status_code=status_code, detail=str(exc)) from exc
    except HTTPException:
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=f"Template extraction failed: {exc}") from exc
    finally:
        await _usage(db, request, context, status_code, started_at)
