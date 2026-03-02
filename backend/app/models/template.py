from sqlalchemy import ForeignKey, String, Text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship
from sqlalchemy.types import JSON

from app.models.base import Base, TimestampMixin, UUIDMixin


def _json_type():
    try:
        return JSONB
    except Exception:
        return JSON


class ExtractionTemplate(Base, UUIDMixin, TimestampMixin):
    __tablename__ = "extraction_templates"

    user_id: Mapped[str] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    description: Mapped[str | None] = mapped_column(Text, nullable=True)
    regions: Mapped[list[dict]] = mapped_column(_json_type(), nullable=False, default=list)

    user = relationship("User", back_populates="templates")

