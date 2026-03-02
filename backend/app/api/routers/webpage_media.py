import time

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status
from fastapi.responses import JSONResponse
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import AccessContext, get_access_context
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.schemas.media import WebpageMediaExtractRequest, WebpageMediaExtractResponse
from app.services.usage_service import record_usage
from app.services.webpage_media_service import extract_webpage_media
from app.workers.tasks import webpage_media_extract_task

router = APIRouter(prefix="/webpage-media", tags=["webpage-media"])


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


@router.post("/extract", response_model=WebpageMediaExtractResponse)
@limiter.limit("60/minute")
async def extract_webpage_media_endpoint(
    request: Request,
    payload: WebpageMediaExtractRequest,
    async_flag: bool | None = Query(None, alias="async"),
    db: AsyncSession = Depends(get_db),
    context: AccessContext = Depends(get_access_context),
) -> Response:
    started_at = time.perf_counter()
    status_code = 200

    try:
        auto_async = payload.timeout_ms >= 60000 or payload.additional_wait_ms >= 2500
        should_async = _resolve_async_flag(async_flag, auto_async)
        execution_mode = _execution_mode_label(async_flag, auto_async, should_async)
        if should_async:
            task = webpage_media_extract_task.delay(payload.model_dump(mode="json"))
            return JSONResponse(
                status_code=status.HTTP_202_ACCEPTED,
                content=_job_response(task.id),
                headers={"x-execution-mode": execution_mode},
            )

        return JSONResponse(
            content=(await extract_webpage_media(payload)).model_dump(),
            headers={"x-execution-mode": execution_mode},
        )
    except HTTPException as exc:
        status_code = exc.status_code
        raise
    except Exception as exc:
        status_code = 500
        raise HTTPException(status_code=500, detail=str(exc)) from exc
    finally:
        await _usage(db, request, context, status_code, started_at)
