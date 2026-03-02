from datetime import UTC, datetime, timedelta
from pathlib import Path
from uuid import uuid4

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509.oid import NameOID
from sqlalchemy import desc, select
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import get_settings
from app.core.crypto import decrypt_value, encrypt_value
from app.models.user import User
from app.models.user_certificate import UserCertificateFile


def _certificates_dir(user_id: str) -> Path:
    settings = get_settings()
    path = settings.data_dir / "certificates" / user_id
    path.mkdir(parents=True, exist_ok=True)
    return path


def _save_certificate_bytes(user_id: str, source: str, bundle: bytes, extension: str = "p12") -> Path:
    directory = _certificates_dir(user_id)
    path = directory / f"{source}_{uuid4().hex}.{extension.lstrip('.')}"
    path.write_bytes(bundle)
    path.chmod(0o600)
    return path


def _parse_pkcs12_cert(bundle: bytes, password: str | None) -> x509.Certificate:
    private_key, certificate, _ = pkcs12.load_key_and_certificates(
        data=bundle,
        password=password.encode("utf-8") if password else None,
    )
    if private_key is None:
        raise ValueError("PKCS#12 file has no private key")
    if certificate is None:
        raise ValueError("PKCS#12 file has no certificate")
    return certificate


def _fingerprint_sha256(certificate: x509.Certificate) -> str:
    return certificate.fingerprint(hashes.SHA256()).hex()


def _build_platform_certificate(email: str) -> tuple[bytes, str, x509.Certificate]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    now = datetime.now(UTC)
    subject = issuer = x509.Name(
        [
            x509.NameAttribute(NameOID.COMMON_NAME, email),
            x509.NameAttribute(NameOID.ORGANIZATION_NAME, "Document Forge Cloud"),
        ]
    )
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now - timedelta(minutes=1))
        .not_valid_after(now + timedelta(days=365 * 3))
        .add_extension(x509.BasicConstraints(ca=False, path_length=None), critical=True)
        .add_extension(x509.SubjectAlternativeName([x509.RFC822Name(email)]), critical=False)
        .sign(private_key=key, algorithm=hashes.SHA256())
    )
    password = uuid4().hex
    bundle = pkcs12.serialize_key_and_certificates(
        name=email.encode("utf-8"),
        key=key,
        cert=cert,
        cas=None,
        encryption_algorithm=serialization.BestAvailableEncryption(password.encode("utf-8")),
    )
    return bundle, password, cert


async def store_uploaded_certificate(
    db: AsyncSession,
    user: User,
    cert_bytes: bytes,
    filename: str | None,
    password: str | None,
) -> UserCertificateFile:
    try:
        certificate = _parse_pkcs12_cert(cert_bytes, password)
    except Exception as exc:
        raise ValueError("Invalid PKCS#12 file or password") from exc

    file_path = _save_certificate_bytes(user.id, "uploaded", cert_bytes, extension="p12")
    record = UserCertificateFile(
        user_id=user.id,
        source="uploaded",
        file_path=str(file_path),
        original_filename=filename,
        password_encrypted=encrypt_value(password) if password else None,
        fingerprint_sha256=_fingerprint_sha256(certificate),
        subject=certificate.subject.rfc4514_string(),
        not_valid_after=certificate.not_valid_after_utc,
        is_active=True,
        last_used_at=datetime.now(UTC),
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return record


async def get_or_create_platform_certificate(db: AsyncSession, user: User) -> UserCertificateFile:
    stmt = (
        select(UserCertificateFile)
        .where(
            UserCertificateFile.user_id == user.id,
            UserCertificateFile.source == "platform_generated",
            UserCertificateFile.is_active.is_(True),
        )
        .order_by(desc(UserCertificateFile.created_at))
    )
    result = await db.execute(stmt)
    existing = result.scalar_one_or_none()
    if existing and Path(existing.file_path).is_file():
        legacy_org = "PDF Infrastructure Platform"
        if legacy_org not in (existing.subject or ""):
            existing.last_used_at = datetime.now(UTC)
            db.add(existing)
            await db.commit()
            await db.refresh(existing)
            return existing

        existing.is_active = False
        db.add(existing)
        await db.commit()

    bundle, password, certificate = _build_platform_certificate(user.email)
    path = _save_certificate_bytes(user.id, "platform", bundle, extension="p12")
    generated = UserCertificateFile(
        user_id=user.id,
        source="platform_generated",
        file_path=str(path),
        original_filename=f"platform_{user.email}.p12",
        password_encrypted=encrypt_value(password),
        fingerprint_sha256=_fingerprint_sha256(certificate),
        subject=certificate.subject.rfc4514_string(),
        not_valid_after=certificate.not_valid_after_utc,
        is_active=True,
        last_used_at=datetime.now(UTC),
    )
    db.add(generated)
    await db.commit()
    await db.refresh(generated)
    return generated


async def get_user_certificate_by_id(
    db: AsyncSession, user: User, certificate_id: str
) -> UserCertificateFile | None:
    stmt = select(UserCertificateFile).where(
        UserCertificateFile.id == certificate_id,
        UserCertificateFile.user_id == user.id,
        UserCertificateFile.is_active.is_(True),
    )
    result = await db.execute(stmt)
    record = result.scalar_one_or_none()
    if record:
        record.last_used_at = datetime.now(UTC)
        db.add(record)
        await db.commit()
        await db.refresh(record)
    return record


async def list_user_certificates(db: AsyncSession, user: User) -> list[UserCertificateFile]:
    stmt = (
        select(UserCertificateFile)
        .where(UserCertificateFile.user_id == user.id)
        .order_by(desc(UserCertificateFile.created_at))
    )
    result = await db.execute(stmt)
    return list(result.scalars().all())


def load_certificate_bundle(record: UserCertificateFile) -> tuple[bytes, str | None]:
    cert_path = Path(record.file_path)
    if not cert_path.is_file():
        raise ValueError("Stored certificate file is missing")
    cert_bytes = cert_path.read_bytes()
    password = decrypt_value(record.password_encrypted) if record.password_encrypted else None
    return cert_bytes, password
