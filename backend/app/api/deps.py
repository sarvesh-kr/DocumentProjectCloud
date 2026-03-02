from dataclasses import dataclass

from fastapi import Depends, HTTPException, Request, status
from fastapi.security import APIKeyHeader, HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.security import decode_access_token
from app.models.api_key import APIKey
from app.models.user import User
from app.services.api_key_service import resolve_api_key

bearer_scheme = HTTPBearer(auto_error=False)
api_key_scheme = APIKeyHeader(name="X-API-Key", auto_error=False)


@dataclass
class AccessContext:
    user: User
    api_key: APIKey | None = None


async def _resolve_user_from_token(
    db: AsyncSession, credentials: HTTPAuthorizationCredentials | None
) -> User | None:
    if not credentials:
        return None
    user_id = decode_access_token(credentials.credentials)
    if not user_id:
        return None
    stmt = select(User).where(User.id == user_id, User.is_active.is_(True))
    result = await db.execute(stmt)
    return result.scalar_one_or_none()


async def get_access_context(
    request: Request,
    db: AsyncSession = Depends(get_db),
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    api_key: str | None = Depends(api_key_scheme),
) -> AccessContext:
    user = await _resolve_user_from_token(db, credentials)
    if user:
        return AccessContext(user=user, api_key=None)

    api_key_header = api_key or request.headers.get("x-api-key")
    if api_key_header:
        key_record = await resolve_api_key(db, api_key_header)
        if key_record:
            stmt = select(User).where(User.id == key_record.user_id, User.is_active.is_(True))
            user_result = await db.execute(stmt)
            key_user = user_result.scalar_one_or_none()
            if key_user:
                return AccessContext(user=key_user, api_key=key_record)

    raise HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Authentication required (Bearer token or X-API-Key)",
    )


async def get_current_user(
    context: AccessContext = Depends(get_access_context),
) -> User:
    return context.user

