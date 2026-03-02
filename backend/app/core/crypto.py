import base64
import hashlib

from cryptography.fernet import Fernet

from app.core.config import get_settings


def _build_fernet_key(raw_value: str) -> bytes:
    try:
        decoded = base64.urlsafe_b64decode(raw_value.encode("utf-8"))
        if len(decoded) == 32:
            return raw_value.encode("utf-8")
    except Exception:
        pass

    digest = hashlib.sha256(raw_value.encode("utf-8")).digest()
    return base64.urlsafe_b64encode(digest)


def _get_fernet() -> Fernet:
    settings = get_settings()
    return Fernet(_build_fernet_key(settings.encryption_key))


def encrypt_value(value: str) -> str:
    token = _get_fernet().encrypt(value.encode("utf-8"))
    return token.decode("utf-8")


def decrypt_value(value: str) -> str:
    raw = _get_fernet().decrypt(value.encode("utf-8"))
    return raw.decode("utf-8")

