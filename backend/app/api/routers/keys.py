from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.models.user import User
from app.schemas.api_key import APIKeyCreate, APIKeyCreateResponse, APIKeyOut
from app.schemas.common import MessageResponse
from app.services.api_key_service import create_api_key, list_api_keys, revoke_api_key

router = APIRouter(prefix="/keys", tags=["api-keys"])


@router.post("", response_model=APIKeyCreateResponse)
@limiter.limit("60/minute")
async def create_key(
    request: Request,
    payload: APIKeyCreate,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> APIKeyCreateResponse:
    raw_key, record = await create_api_key(db, current_user.id, payload.name)
    return APIKeyCreateResponse(key=raw_key, details=APIKeyOut.model_validate(record))


@router.get("", response_model=list[APIKeyOut])
@limiter.limit("120/minute")
async def get_keys(
    request: Request,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> list[APIKeyOut]:
    rows = await list_api_keys(db, current_user.id)
    return [APIKeyOut.model_validate(row) for row in rows]


@router.delete("/{key_id}", response_model=MessageResponse)
@limiter.limit("60/minute")
async def delete_key(
    request: Request,
    key_id: str,
    db: AsyncSession = Depends(get_db),
    current_user: User = Depends(get_current_user),
) -> MessageResponse:
    row = await revoke_api_key(db, current_user.id, key_id)
    if not row:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="API key not found")
    return MessageResponse(message="API key revoked")

