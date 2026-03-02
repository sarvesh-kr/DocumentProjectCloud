from sqlalchemy.ext.asyncio import AsyncSession

from app.models.usage import UsageEvent


async def record_usage(
    db: AsyncSession,
    endpoint: str,
    method: str,
    status_code: int,
    latency_ms: int,
    user_id: str | None = None,
    api_key_id: str | None = None,
) -> None:
    event = UsageEvent(
        user_id=user_id,
        api_key_id=api_key_id,
        endpoint=endpoint,
        method=method,
        status_code=status_code,
        latency_ms=latency_ms,
    )
    db.add(event)
    await db.commit()

