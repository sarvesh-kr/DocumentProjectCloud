from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.models.template import ExtractionTemplate
from app.schemas.template import TemplateCreate


async def create_template(db: AsyncSession, user_id: str, payload: TemplateCreate) -> ExtractionTemplate:
    record = ExtractionTemplate(
        user_id=user_id,
        name=payload.name,
        description=payload.description,
        regions=[item.model_dump() for item in payload.regions],
    )
    db.add(record)
    await db.commit()
    await db.refresh(record)
    return record


async def list_templates(db: AsyncSession, user_id: str) -> list[ExtractionTemplate]:
    stmt = select(ExtractionTemplate).where(ExtractionTemplate.user_id == user_id)
    result = await db.execute(stmt)
    return list(result.scalars().all())


async def get_template(db: AsyncSession, user_id: str, template_id: str) -> ExtractionTemplate | None:
    stmt = select(ExtractionTemplate).where(
        ExtractionTemplate.user_id == user_id, ExtractionTemplate.id == template_id
    )
    result = await db.execute(stmt)
    return result.scalar_one_or_none()

