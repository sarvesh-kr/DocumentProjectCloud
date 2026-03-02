from datetime import UTC, datetime

from sqlalchemy import and_, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.crypto import encrypt_value
from app.core.security import generate_api_key, hash_api_key
from app.models.api_key import APIKey


async def create_api_key(db: AsyncSession, user_id: str, name: str) -> tuple[str, APIKey]:
    raw_key = generate_api_key()
    record = APIKey(
        user_id=user_id,
        name=name,
        key_hash=hash_api_key(raw_key),
        key_encrypted=encrypt_value(raw_key),
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return raw_key, record


async def list_api_keys(db: AsyncSession, user_id: str) -> list[APIKey]:
    stmt = select(APIKey).where(APIKey.user_id == user_id).order_by(APIKey.created_at.desc())
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def revoke_api_key(db: AsyncSession, user_id: str, key_id: str) -> APIKey | None:
    stmt = select(APIKey).where(and_(APIKey.id == key_id, APIKey.user_id == user_id))
    result = await db.execute(stmt)
    row = result.scalar_one_or_none()
    if not row:
        return None
    row.revoked_at = datetime.now(UTC)
    await db.commit()
    await db.refresh(row)
    return row


async def resolve_api_key(db: AsyncSession, candidate_key: str) -> APIKey | None:
    key_hash = hash_api_key(candidate_key)
    stmt = select(APIKey).where(and_(APIKey.key_hash == key_hash, APIKey.revoked_at.is_(None)))
    result = await db.execute(stmt)
    row = result.scalar_one_or_none()
    if row:
        row.last_used_at = datetime.now(UTC)
        await db.commit()
        await db.refresh(row)
    return row

