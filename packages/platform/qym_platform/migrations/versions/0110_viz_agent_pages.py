"""Viz agent chart provenance, conversation links and live pages.

Revision ID: 0110
Revises: 0109
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0110"
down_revision = "0109"
branch_labels = None
depends_on = None


def _json() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    for name, length in (("chat_url", 2000), ("trace_url", 2000), ("site_shows", 10), ("site_note", 300)):
        op.add_column("viz_agent_charts", sa.Column(name, sa.String(length), nullable=True))
    op.add_column("viz_agent_charts", sa.Column("drawn_with", _json(), nullable=True))

    op.create_table(
        "viz_agent_page_templates",
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("sha256", sa.String(64), primary_key=True),
        sa.Column("body", sa.LargeBinary(), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "viz_agent_pages",
        sa.Column("chart_id", sa.String(36), sa.ForeignKey("viz_agent_charts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("template_sha256", sa.String(64), nullable=False),
        sa.Column("parts", _json(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("received_at", sa.DateTime(), nullable=False),
    )


def downgrade() -> None:
    op.drop_table("viz_agent_pages")
    op.drop_table("viz_agent_page_templates")
    for name in ("drawn_with", "site_note", "site_shows", "trace_url", "chat_url"):
        op.drop_column("viz_agent_charts", name)
