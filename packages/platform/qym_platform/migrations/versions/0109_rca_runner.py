"""RCA runner: settings, the runner, investigations, tasks, artifacts; platform controls.

Six new empty tables (quick DDL, no backfill): ``rca_settings`` (one row per
project), ``rca_runners`` (the project's runner process, one per project),
``rca_investigations`` (one analysis of a run), ``rca_tasks`` (prepare, item
and review work the runner claims with a lease), ``rca_artifacts`` (the
prepared report and the review's files, compressed) and ``platform_controls``
(admin switches such as ``drain``). Tasks and artifacts go with their
investigation, investigations with their run (``ON DELETE CASCADE``).

Revision ID: 0109
Revises: 0108
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0109"
down_revision = "0108"
branch_labels = None
depends_on = None


def _json() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "rca_settings",
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        sa.Column("max_sessions", sa.Integer(), nullable=False),
        sa.Column("session_minutes", sa.Integer(), nullable=False),
        sa.Column("max_items", sa.Integer(), nullable=False),
        sa.Column("threshold", sa.Float(), nullable=False),
        sa.Column("score_metric", sa.String(200), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=False),
        sa.Column("runner_key_id", sa.String(36), sa.ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("updated_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_table(
        "rca_runners",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False, unique=True),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("info", _json(), nullable=False),
        sa.Column("instance_id", sa.String(64), nullable=True),
        sa.Column("registered_at", sa.DateTime(), nullable=True),
        sa.Column("last_heartbeat_at", sa.DateTime(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "rca_investigations",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id", ondelete="CASCADE"), nullable=False),
        sa.Column("run_id", sa.String(36), sa.ForeignKey("runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("created_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("scope", sa.String(10), nullable=False),
        sa.Column("requested_items", _json(), nullable=False),
        sa.Column("interactive", sa.Boolean(), nullable=False),
        sa.Column("metric_name", sa.String(200), nullable=False),
        sa.Column("threshold", sa.Float(), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("status_message", sa.Text(), nullable=False),
        sa.Column("settings", _json(), nullable=False),
        sa.Column("run_name", sa.String(400), nullable=False),
        sa.Column("items_total", sa.Integer(), nullable=False),
        sa.Column("items_done", sa.Integer(), nullable=False),
        sa.Column("items_failed", sa.Integer(), nullable=False),
        sa.Column("items_skipped", sa.Integer(), nullable=False),
        sa.Column("review_round", sa.Integer(), nullable=False),
        sa.Column("published_items", sa.Integer(), nullable=False),
        sa.Column("protected_items", sa.Integer(), nullable=False),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("finished_at", sa.DateTime(), nullable=True),
        sa.Column("canceled_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )
    op.create_index("ix_rca_investigations_project_id", "rca_investigations", ["project_id"])
    op.create_index("ix_rca_investigations_run_id", "rca_investigations", ["run_id"])
    op.create_index("ix_rca_investigations_project_status", "rca_investigations", ["project_id", "status"])
    op.create_table(
        "rca_tasks",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "investigation_id",
            sa.String(36),
            sa.ForeignKey("rca_investigations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("project_id", sa.String(36), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False),
        sa.Column("item_id", sa.String(200), nullable=True),
        sa.Column("status", sa.String(10), nullable=False),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("lease_instance", sa.String(64), nullable=True),
        sa.Column("claimed_at", sa.DateTime(), nullable=True),
        sa.Column("heartbeat_at", sa.DateTime(), nullable=True),
        sa.Column("finished_at", sa.DateTime(), nullable=True),
        sa.Column("message", sa.Text(), nullable=False),
        sa.Column("error", sa.Text(), nullable=False),
        sa.Column("result", _json(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("investigation_id", "kind", "item_id", name="uq_rca_task_item"),
    )
    op.create_index("ix_rca_tasks_investigation_id", "rca_tasks", ["investigation_id"])
    op.create_index("ix_rca_tasks_project_status", "rca_tasks", ["project_id", "status"])
    op.create_table(
        "rca_artifacts",
        sa.Column(
            "investigation_id",
            sa.String(36),
            sa.ForeignKey("rca_investigations.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("name", sa.String(100), primary_key=True),
        sa.Column("content_type", sa.String(100), nullable=False),
        sa.Column("data", sa.LargeBinary(), nullable=False),
        sa.Column("size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_table(
        "platform_controls",
        sa.Column("key", sa.String(64), primary_key=True),
        sa.Column("value", _json(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.Column("updated_by_user_id", sa.String(36), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
    )


def downgrade() -> None:
    op.drop_table("platform_controls")
    op.drop_table("rca_artifacts")
    op.drop_index("ix_rca_tasks_project_status", table_name="rca_tasks")
    op.drop_index("ix_rca_tasks_investigation_id", table_name="rca_tasks")
    op.drop_table("rca_tasks")
    op.drop_index("ix_rca_investigations_project_status", table_name="rca_investigations")
    op.drop_index("ix_rca_investigations_run_id", table_name="rca_investigations")
    op.drop_index("ix_rca_investigations_project_id", table_name="rca_investigations")
    op.drop_table("rca_investigations")
    op.drop_table("rca_runners")
    op.drop_table("rca_settings")
