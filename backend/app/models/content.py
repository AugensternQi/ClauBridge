"""Owner-editable content: versioned documents (homepage, footer, legal, email templates) and media."""

from datetime import datetime

from sqlalchemy import BigInteger, CheckConstraint, DateTime, ForeignKey, Index, Integer, LargeBinary, String, func, text
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.core.db import Base
from app.models.base import check_in

CONTENT_STATUSES = ("draft", "published", "superseded")


class ContentVersion(Base):
    """One version of a content document. Versions are never deleted once published, so every past
    text (legal documents in particular) stays on record; at most one draft and one published per key."""
    __tablename__ = "content_versions"
    __table_args__ = (
        CheckConstraint(check_in("status", CONTENT_STATUSES), name="ck_content_versions_status"),
        Index("uq_content_versions_key_version", "key", "version", unique=True),
        Index("uq_content_one_draft", "key", unique=True, postgresql_where=text("status = 'draft'")),
        Index("uq_content_one_published", "key", unique=True, postgresql_where=text("status = 'published'")),
    )

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    key: Mapped[str] = mapped_column(String(80), index=True)
    version: Mapped[int] = mapped_column(Integer)
    data: Mapped[dict] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(16))
    note: Mapped[str | None] = mapped_column(String(200))
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now(), onupdate=func.now())
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))


class MediaAsset(Base):
    """An uploaded image (PNG / JPEG / WebP only), stored in the database so backups include it."""
    __tablename__ = "media_assets"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    filename: Mapped[str] = mapped_column(String(200))
    content_type: Mapped[str] = mapped_column(String(40))
    size: Mapped[int] = mapped_column(Integer)
    sha256: Mapped[str] = mapped_column(String(64), index=True)
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    data: Mapped[bytes] = mapped_column(LargeBinary)
    created_by_id: Mapped[int | None] = mapped_column(ForeignKey("users.id"))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
