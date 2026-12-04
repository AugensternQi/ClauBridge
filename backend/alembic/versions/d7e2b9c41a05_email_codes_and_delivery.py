"""email verification codes and outbox delivery tracking

Revision ID: d7e2b9c41a05
Revises: c3a1f0d2e9b4
"""

import sqlalchemy as sa
from alembic import op

revision = "d7e2b9c41a05"
down_revision = "c3a1f0d2e9b4"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "email_codes",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("email", sa.String(254), nullable=False),
        sa.Column("purpose", sa.String(16), nullable=False),
        sa.Column("code_hash", sa.String(64), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("ip", sa.String(64)),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("consumed_at", sa.DateTime(timezone=True)),
        sa.CheckConstraint("purpose IN ('register', 'reset')", name="ck_email_codes_purpose"),
    )
    op.create_index("ix_email_codes_email", "email_codes", ["email"])
    op.add_column("email_outbox", sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"))
    op.add_column("email_outbox", sa.Column("sent_at", sa.DateTime(timezone=True)))
    op.add_column("email_outbox", sa.Column("last_error", sa.String(300)))


def downgrade() -> None:
    op.drop_column("email_outbox", "last_error")
    op.drop_column("email_outbox", "sent_at")
    op.drop_column("email_outbox", "attempts")
    op.drop_index("ix_email_codes_email", table_name="email_codes")
    op.drop_table("email_codes")
