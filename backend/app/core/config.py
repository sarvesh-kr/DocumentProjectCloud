from functools import lru_cache
from pathlib import Path
import secrets

from pydantic import field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    app_name: str = "Document Infrastructure API"
    environment: str = "development"
    secret_key: str = "change-this-secret"
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 60

    database_url: str = "postgresql+asyncpg://postgres:postgres@localhost:5432/document_forge_cloud"
    redis_url: str = "redis://localhost:6379/0"
    celery_broker_url: str = "redis://localhost:6379/1"
    celery_result_backend: str = "redis://localhost:6379/2"

    data_dir: Path = Path("./data")
    encryption_key: str = "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY="
    tesseract_cmd: str | None = None
    ocr_languages: str = "eng+osd"
    ocr_dpi: int = 300
    max_upload_size_mb: int = 40
    auto_create_tables: bool = True
    api_rate_limit: str = "120/minute"

    cors_origins: str = "*"
    trusted_hosts: str = "*"
    cors_allow_credentials: bool = True
    security_headers_enabled: bool = True
    force_https_redirect: bool = False
    metrics_enabled: bool = True
    metrics_token: str | None = None

    celery_task_time_limit_seconds: int = 900
    celery_task_soft_time_limit_seconds: int = 840
    celery_result_expires_seconds: int = 3600
    celery_visibility_timeout_seconds: int = 7200
    celery_worker_max_tasks_per_child: int = 200
    celery_worker_max_memory_per_child_kb: int | None = None
    celery_task_acks_late: bool = True
    celery_task_reject_on_worker_lost: bool = True

    @field_validator("celery_worker_max_memory_per_child_kb", mode="before")
    @classmethod
    def parse_optional_int(cls, value):
        if value in (None, ""):
            return None
        return value

    @model_validator(mode="after")
    def validate_production_security(self):
        is_production = self.environment.strip().lower() in {"prod", "production"}
        if not is_production:
            return self

        if self.secret_key.strip() == "change-this-secret":
            raise ValueError("SECRET_KEY must be set to a strong, unique value in production")

        if self.encryption_key.strip() == "MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=":
            raise ValueError("ENCRYPTION_KEY must be set to a secure Fernet key in production")

        if self.cors_origins.strip() == "*":
            raise ValueError("CORS_ORIGINS cannot be '*' in production")

        if self.trusted_hosts.strip() == "*":
            raise ValueError("TRUSTED_HOSTS cannot be '*' in production")

        if self.metrics_enabled:
            token = (self.metrics_token or "").strip()
            if not token:
                raise ValueError("METRICS_TOKEN must be set when metrics are enabled in production")
            if token in {"change-this-metrics-token", "replace-with-strong-metrics-token"}:
                raise ValueError("METRICS_TOKEN must be replaced with a strong unique value in production")

        return self

    def metrics_token_matches(self, provided: str | None) -> bool:
        configured = (self.metrics_token or "").strip()
        if not configured:
            return True
        if not provided:
            return False
        return secrets.compare_digest(provided, configured)

    @property
    def parsed_cors_origins(self) -> list[str]:
        origins = [origin.strip() for origin in self.cors_origins.split(",") if origin.strip()]
        return origins or ["*"]

    @property
    def parsed_trusted_hosts(self) -> list[str]:
        hosts = [host.strip() for host in self.trusted_hosts.split(",") if host.strip()]
        return hosts or ["*"]

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")


@lru_cache
def get_settings() -> Settings:
    settings = Settings()
    settings.data_dir.mkdir(parents=True, exist_ok=True)
    return settings
