from datetime import datetime
from typing import Literal

from email_validator import EmailNotValidError, validate_email
from pydantic import BaseModel, ConfigDict, Field, field_validator


def _validate_email_for_auth(value: str) -> str:
    try:
        result = validate_email(
            value,
            check_deliverability=False,
            test_environment=True,
        )
        return result.normalized
    except EmailNotValidError as exc:
        raise ValueError(str(exc)) from exc


class UserCreate(BaseModel):
    full_name: str = Field(min_length=2, max_length=120)
    email: str
    password: str = Field(min_length=8, max_length=128)
    terms_accepted: Literal[True]

    @field_validator("full_name")
    @classmethod
    def validate_full_name(cls, value: str) -> str:
        normalized = " ".join(value.strip().split())
        if len(normalized) < 2:
            raise ValueError("Full name must be at least 2 characters")
        return normalized

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return _validate_email_for_auth(value)


class UserLogin(BaseModel):
    email: str
    password: str

    @field_validator("email")
    @classmethod
    def validate_email(cls, value: str) -> str:
        return _validate_email_for_auth(value)


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "bearer"
    expires_at: datetime | None = None
    expires_in: str | None = None


TokenExpiryOption = Literal["1h", "3h", "12h", "1d", "1mo", "6mo", "1y"]


class AccessTokenCreate(BaseModel):
    expires_in: TokenExpiryOption = "1h"


class UserOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    full_name: str
    email: str
    is_active: bool
    created_at: datetime
