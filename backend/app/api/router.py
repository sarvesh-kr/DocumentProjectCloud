from fastapi import APIRouter

from app.api.routers import auth, health, images, keys, pdf, templates, webpage_media

api_router = APIRouter(prefix="/api/v1")
api_router.include_router(health.router)
api_router.include_router(auth.router)
api_router.include_router(keys.router)
api_router.include_router(images.router)
api_router.include_router(pdf.router)
api_router.include_router(templates.router)
api_router.include_router(webpage_media.router)

