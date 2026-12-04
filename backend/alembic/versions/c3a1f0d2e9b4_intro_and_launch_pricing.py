"""Introductory first-period pricing and launch promotion.

Adds plans.intro_price_cents and orders.price_type. Moves the stock monthly plan from
"¥599 every month" to "¥599 first month, then ¥699" -- but only when its price is still the
untouched seed value, so an operator's own price edits are never overwritten.

Revision ID: c3a1f0d2e9b4
Revises: bb4755201666
"""
import sqlalchemy as sa
from alembic import op

revision = "c3a1f0d2e9b4"
down_revision = "bb4755201666"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("plans", sa.Column("intro_price_cents", sa.Integer(), nullable=True))
    op.create_check_constraint("ck_plans_intro_positive", "plans",
                               "intro_price_cents IS NULL OR intro_price_cents > 0")
    op.add_column("orders", sa.Column("price_type", sa.String(16), nullable=False, server_default="regular"))
    op.create_check_constraint("ck_orders_price_type", "orders",
                               "price_type IN ('regular', 'intro', 'launch_promo')")
    # Taglines are left alone: prices are always rendered live from these columns.
    op.execute("UPDATE plans SET price_cents = 69900, intro_price_cents = 59900 "
               "WHERE code = 'monthly' AND price_cents = 59900 AND intro_price_cents IS NULL")
    # Rebrand: only a site name that still equals the old default is renamed.
    op.execute("""UPDATE settings SET value = '"ClauBridge"'::jsonb WHERE key = 'site_name' AND value = '"PrivateConnect"'::jsonb""")


def downgrade() -> None:
    op.execute("UPDATE plans SET price_cents = 59900 WHERE code = 'monthly' AND price_cents = 69900 "
               "AND intro_price_cents = 59900")
    op.drop_constraint("ck_orders_price_type", "orders", type_="check")
    op.drop_column("orders", "price_type")
    op.drop_constraint("ck_plans_intro_positive", "plans", type_="check")
    op.drop_column("plans", "intro_price_cents")
