"""product categories, product availability/fulfillment, reusable promotions

Adds product_categories (existing plans are filed under a "网络连接服务" category), plan drafts,
descriptions and fulfillment methods, promotions + promotion_items, orders.promotion_id and the
"campaign" price type. Existing plans, prices, orders and subscriptions are unchanged.

Revision ID: e4b8c2d17f30
Revises: d7e2b9c41a05
"""

import sqlalchemy as sa
from alembic import op

revision = "e4b8c2d17f30"
down_revision = "d7e2b9c41a05"
branch_labels = None
depends_on = None


def _ts() -> list[sa.Column]:
    return [sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
            sa.Column("updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False)]


def upgrade() -> None:
    op.create_table(
        "product_categories",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("code", sa.String(40), nullable=False, unique=True),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("description", sa.String(400)),
        sa.Column("is_visible", sa.Boolean(), nullable=False, server_default="true"),
        sa.Column("sort_order", sa.Integer(), nullable=False, server_default="0"),
        *_ts(),
    )
    op.add_column("plans", sa.Column("is_draft", sa.Boolean(), nullable=False, server_default="false"))
    op.add_column("plans", sa.Column("category_id", sa.BigInteger(), sa.ForeignKey("product_categories.id")))
    op.add_column("plans", sa.Column("description", sa.Text()))
    op.add_column("plans", sa.Column("fulfillment", sa.String(16), nullable=False, server_default="standard"))
    op.create_check_constraint("ck_plans_draft_not_active", "plans", "NOT (is_draft AND is_active)")
    op.create_check_constraint("ck_plans_fulfillment", "plans", "fulfillment IN ('standard', 'manual')")

    # File every existing plan under one category so nothing becomes uncategorised.
    op.execute("INSERT INTO product_categories (code, name, description, sort_order) "
               "VALUES ('network', '网络连接服务', NULL, 10)")
    op.execute("UPDATE plans SET category_id = (SELECT id FROM product_categories WHERE code = 'network')")

    op.create_table(
        "promotions",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("name", sa.String(60), nullable=False),
        sa.Column("description", sa.String(300)),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("starts_at", sa.DateTime(timezone=True)),
        sa.Column("ends_at", sa.DateTime(timezone=True)),
        sa.Column("show_countdown", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("include_renewals", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("new_customers_only", sa.Boolean(), nullable=False, server_default="false"),
        sa.Column("hold_minutes", sa.Integer(), nullable=False, server_default="30"),
        *_ts(),
        sa.CheckConstraint("ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at", name="ck_promotions_window"),
        sa.CheckConstraint("hold_minutes BETWEEN 5 AND 1440", name="ck_promotions_hold"),
    )
    op.create_table(
        "promotion_items",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("promotion_id", sa.BigInteger(), sa.ForeignKey("promotions.id", ondelete="CASCADE"), nullable=False),
        sa.Column("plan_id", sa.BigInteger(), sa.ForeignKey("plans.id"), nullable=False),
        sa.Column("price_cents", sa.Integer(), nullable=False),
        sa.UniqueConstraint("promotion_id", "plan_id", name="uq_promotion_items_plan"),
        sa.CheckConstraint("price_cents > 0", name="ck_promotion_items_price_positive"),
    )
    op.create_index("ix_promotion_items_promotion_id", "promotion_items", ["promotion_id"])

    op.add_column("orders", sa.Column("promotion_id", sa.BigInteger(), sa.ForeignKey("promotions.id")))
    op.drop_constraint("ck_orders_price_type", "orders", type_="check")
    op.create_check_constraint("ck_orders_price_type", "orders",
                               "price_type IN ('regular', 'intro', 'launch_promo', 'campaign')")


def downgrade() -> None:
    op.drop_constraint("ck_orders_price_type", "orders", type_="check")
    op.create_check_constraint("ck_orders_price_type", "orders", "price_type IN ('regular', 'intro', 'launch_promo')")
    op.drop_column("orders", "promotion_id")
    op.drop_index("ix_promotion_items_promotion_id", table_name="promotion_items")
    op.drop_table("promotion_items")
    op.drop_table("promotions")
    op.drop_constraint("ck_plans_fulfillment", "plans", type_="check")
    op.drop_constraint("ck_plans_draft_not_active", "plans", type_="check")
    for c in ("fulfillment", "description", "category_id", "is_draft"):
        op.drop_column("plans", c)
    op.drop_table("product_categories")
