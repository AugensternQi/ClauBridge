"""Owner management: lifecycle (archive / retire), owner-created orders, granted subscriptions,
scheduled announcements, customer anonymisation, and the content manager (versions + media).

Revision ID: f1c9a7e3b2d6
Revises: e4b8c2d17f30
"""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "f1c9a7e3b2d6"
down_revision = "e4b8c2d17f30"
branch_labels = None
depends_on = None


def upgrade() -> None:
    tz = sa.DateTime(timezone=True)
    op.add_column("plans", sa.Column("archived_at", tz))
    op.add_column("promotions", sa.Column("archived_at", tz))
    op.add_column("nodes", sa.Column("retired_at", tz))
    op.add_column("nodes", sa.Column("archived_at", tz))
    op.add_column("orders", sa.Column("created_by_id", sa.BigInteger(), sa.ForeignKey("users.id")))
    op.add_column("orders", sa.Column("cancel_reason", sa.String(300)))
    op.drop_constraint("ck_orders_price_type", "orders", type_="check")
    op.create_check_constraint("ck_orders_price_type", "orders",
                               "price_type IN ('regular', 'intro', 'launch_promo', 'campaign', 'manual')")
    op.add_column("subscriptions", sa.Column("grant_type", sa.String(24)))
    op.add_column("announcements", sa.Column("notify_on_publish", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("users", sa.Column("anonymized_at", tz))

    op.create_table(
        "content_versions",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("key", sa.String(80), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("data", postgresql.JSONB(), nullable=False),
        sa.Column("status", sa.String(16), nullable=False),
        sa.Column("note", sa.String(200)),
        sa.Column("created_by_id", sa.BigInteger(), sa.ForeignKey("users.id")),
        sa.Column("created_at", tz, nullable=False, server_default=sa.func.now()),
        sa.Column("updated_at", tz, nullable=False, server_default=sa.func.now()),
        sa.Column("published_at", tz),
        sa.Column("published_by_id", sa.BigInteger(), sa.ForeignKey("users.id")),
        sa.CheckConstraint("status IN ('draft', 'published', 'superseded')", name="ck_content_versions_status"),
    )
    op.create_index("ix_content_versions_key", "content_versions", ["key"])
    op.create_index("uq_content_versions_key_version", "content_versions", ["key", "version"], unique=True)
    op.create_index("uq_content_one_draft", "content_versions", ["key"], unique=True,
                    postgresql_where=sa.text("status = 'draft'"))
    op.create_index("uq_content_one_published", "content_versions", ["key"], unique=True,
                    postgresql_where=sa.text("status = 'published'"))

    op.create_table(
        "media_assets",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("filename", sa.String(200), nullable=False),
        sa.Column("content_type", sa.String(40), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("width", sa.Integer()),
        sa.Column("height", sa.Integer()),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("created_by_id", sa.BigInteger(), sa.ForeignKey("users.id")),
        sa.Column("created_at", tz, nullable=False, server_default=sa.func.now()),
    )
    op.create_index("ix_media_assets_sha256", "media_assets", ["sha256"])


def downgrade() -> None:
    op.drop_index("ix_media_assets_sha256", table_name="media_assets")
    op.drop_table("media_assets")
    for ix in ("uq_content_one_published", "uq_content_one_draft", "uq_content_versions_key_version", "ix_content_versions_key"):
        op.drop_index(ix, table_name="content_versions")
    op.drop_table("content_versions")
    op.drop_column("users", "anonymized_at")
    op.drop_column("announcements", "notify_on_publish")
    op.drop_column("subscriptions", "grant_type")
    op.drop_constraint("ck_orders_price_type", "orders", type_="check")
    op.create_check_constraint("ck_orders_price_type", "orders",
                               "price_type IN ('regular', 'intro', 'launch_promo', 'campaign')")
    op.drop_column("orders", "cancel_reason")
    op.drop_column("orders", "created_by_id")
    op.drop_column("nodes", "archived_at")
    op.drop_column("nodes", "retired_at")
    op.drop_column("promotions", "archived_at")
    op.drop_column("plans", "archived_at")
