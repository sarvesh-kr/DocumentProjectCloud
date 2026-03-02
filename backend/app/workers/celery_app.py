from celery import Celery

from app.core.config import get_settings

settings = get_settings()

celery_app = Celery(
    "pdf_infra_worker",
    broker=settings.celery_broker_url,
    backend=settings.celery_result_backend,
    include=["app.workers.tasks"],
)

celery_app.conf.update(
    task_serializer="json",
    result_serializer="json",
    accept_content=["json"],
    timezone="UTC",
    task_track_started=True,
    task_acks_late=settings.celery_task_acks_late,
    task_reject_on_worker_lost=settings.celery_task_reject_on_worker_lost,
    task_acks_on_failure_or_timeout=True,
    task_time_limit=settings.celery_task_time_limit_seconds,
    task_soft_time_limit=settings.celery_task_soft_time_limit_seconds,
    result_expires=settings.celery_result_expires_seconds,
    broker_transport_options={"visibility_timeout": settings.celery_visibility_timeout_seconds},
    worker_prefetch_multiplier=1,
    worker_max_tasks_per_child=settings.celery_worker_max_tasks_per_child,
)

if settings.celery_worker_max_memory_per_child_kb:
    celery_app.conf.worker_max_memory_per_child = settings.celery_worker_max_memory_per_child_kb

