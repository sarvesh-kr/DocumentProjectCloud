import os
from pathlib import Path
from uuid import uuid4

from fastapi import HTTPException, UploadFile, status

from app.core.config import get_settings


async def read_upload(upload: UploadFile) -> bytes:
    settings = get_settings()
    body = await upload.read()
    size_limit = settings.max_upload_size_mb * 1024 * 1024
    if len(body) > size_limit:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"File exceeds {settings.max_upload_size_mb}MB limit",
        )
    return body


def save_binary(data: bytes, extension: str = "pdf") -> Path:
    settings = get_settings()
    name = f"{uuid4()}.{extension.lstrip('.')}"
    path = settings.data_dir / name
    with path.open("wb") as f:
        f.write(data)
    os.chmod(path, 0o600)
    return path

