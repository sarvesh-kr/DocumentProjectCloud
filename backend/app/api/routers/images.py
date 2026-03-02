import time
import base64

from fastapi import APIRouter, Depends, File, HTTPException, Request, Response, UploadFile, status
from fastapi import Form
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AccessContext, get_access_context
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.schemas.image import ImageMetadataResponse
from app.services.file_service import read_upload
from app.services.image_metadata_service import extract_image_metadata
from app.services.usage_service import record_usage
from app.workers.tasks import image_metadata_task

router = APIRouter(prefix="/images", tags=["images"])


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


@router.post("/metadata", response_model=ImageMetadataResponse)
@limiter.limit("120/minute")
async def extract_image_metadata_endpoint(
    request: Request,
    file: UploadFile = File(...),
    async_flag: bool | None = Form(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200

    try:
        raw_image = await read_upload(file)
        if not raw_image:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="Uploaded image is empty",
            )

        auto_async = len(raw_image) >= 8 * 1024 * 1024
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = image_metadata_task.delay(
                {
                    "image_base64": base64.b64encode(raw_image).decode("utf-8"),
                    "filename": file.filename,
                }
            )
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        return JSONResponse(
            content=extract_image_metadata(raw_image, filename=file.filename).model_dump(),
            headers={"x-execution-mode": execution_mode},
        )
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(
            status_code=500,
            detail=f"Image metadata extraction failed: {exc}",
        ) from exc
    finally:
        await _usage(db, request, context, status_code, started_at)
