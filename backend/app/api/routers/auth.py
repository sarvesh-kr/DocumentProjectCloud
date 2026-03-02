from datetime import UTC, datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.api.deps import get_current_user
from app.core.database import get_db
from app.core.rate_limit import limiter
from app.core.security import create_access_token
from app.models.user import User
from app.schemas.auth import AccessTokenCreate, TokenResponse, UserCreate, UserLogin, UserOut
from app.services.auth_service import authenticate_user, create_user, get_user_by_email

router = APIRouter(prefix="/auth", tags=["auth"])


EXPIRY_MAP: dict[str, tuple[timedelta, str]] = {
    "1h": (timedelta(hours=1), "1 Hour"),
    "3h": (timedelta(hours=3), "3 Hours"),
    "12h": (timedelta(hours=12), "12 Hours"),
    "1d": (timedelta(days=1), "1 Day"),
    "1mo": (timedelta(days=30), "1 Month"),
    "6mo": (timedelta(days=180), "6 Months"),
    "1y": (timedelta(days=365), "1 Year"),
}


@router.post("/register", response_model=UserOut)
@limiter.limit("20/minute")
async def register(
    request: Request,
    payload: UserCreate,
    db: AsyncSession = Depends(get_db),
) -> UserOut:
    existing = await get_user_by_email(db, payload.email)
    if existing:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Email already registered")
    user = await create_user(db, payload.full_name, payload.email, payload.password)
    return UserOut.model_validate(user)


@router.post("/login", response_model=TokenResponse)
@limiter.limit("30/minute")
async def login(
    request: Request,
    payload: UserLogin,
    db: AsyncSession = Depends(get_db),
) -> TokenResponse:
    user = await authenticate_user(db, payload.email, payload.password)
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Invalid credentials")
    token = create_access_token(user.id)
    return TokenResponse(access_token=token)


@router.get("/me", response_model=UserOut)
@limiter.limit("120/minute")
async def me(
    request: Request,
    current_user: User = Depends(get_current_user),
) -> UserOut:
    return UserOut.model_validate(current_user)


@router.post("/tokens", response_model=TokenResponse)
@limiter.limit("60/minute")
async def create_token(
    request: Request,
    payload: AccessTokenCreate,
    current_user: User = Depends(get_current_user),
) -> TokenResponse:
    expiry_delta, expiry_label = EXPIRY_MAP[payload.expires_in]
    token = create_access_token(current_user.id, expires_delta=expiry_delta)
    expires_at = datetime.now(UTC) + expiry_delta
    return TokenResponse(access_token=token, expires_at=expires_at, expires_in=expiry_label)

