"""Viz agent workers, settings, runs, charts, pictures and reviews.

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

_ACTIVE = "status IN ('queued','running','waiting_for_token','stopping')"


def _json() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "viz_agent_workers",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("key", sa.String(100), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("info", _json(), nullable=False),
        sa.Column("defaults", _json(), nullable=False),
        sa.Column("models", _json(), nullable=False),
        sa.Column("instance_id", sa.String(64), nullable=True),
        sa.Column("registered_at", sa.DateTime(), nullable=True),
        sa.Column("last_heartbeat_at", sa.DateTime(), nullable=True),
        sa.Column("reported_state", sa.String(20), nullable=True),
        sa.Column("current_run_id", sa.String(36), nullable=True),
        sa.Column("settings_version", sa.Integer(), nullable=True),
        sa.Column("worker_key_id", sa.String(36), sa.ForeignKey("api_keys.id", ondelete="SET NULL"), nullable=True),
        sa.Column("worker_key_changed_at", sa.DateTime(), nullable=True),
        sa.Column("worker_key_changed_by_user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("project_id", "key", name="uq_viz_agent_worker_key"),
        sa.UniqueConstraint("project_id", name="uq_viz_agent_worker_project"),
    )

    op.create_table(
        "viz_agent_settings",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("values", _json(), nullable=False),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("created_by_user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("project_id", "version", name="uq_viz_agent_settings_version"),
    )

    op.create_table(
        "viz_agent_runs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id"), nullable=False),
        sa.Column("number", sa.Integer(), nullable=False),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("status", sa.String(20), nullable=False),
        sa.Column("status_reason", sa.String(40), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column("worker_id", sa.String(36), sa.ForeignKey("viz_agent_workers.id"), nullable=True),
        sa.Column("environment_kind", sa.String(20), nullable=False),
        sa.Column("target_id", sa.String(36), sa.ForeignKey("performance_targets.id", ondelete="SET NULL"), nullable=True),
        sa.Column("environment", _json(), nullable=False),
        sa.Column("credential_generation", sa.Integer(), nullable=True),
        sa.Column("dataset_id", sa.String(36), nullable=True),
        sa.Column("dataset_version_id", sa.String(36), sa.ForeignKey("dataset_versions.id", ondelete="SET NULL"), nullable=True),
        sa.Column("dataset_name", sa.String(200), nullable=False),
        sa.Column("dataset_version", sa.String(100), nullable=False),
        sa.Column("questions_total", sa.Integer(), nullable=False),
        sa.Column("asks", sa.Integer(), nullable=False),
        sa.Column("judge_enabled", sa.Boolean(), nullable=False),
        sa.Column("readings", sa.Integer(), nullable=False),
        sa.Column("settings_version", sa.Integer(), nullable=False),
        sa.Column("settings", _json(), nullable=False),
        sa.Column("judge_model", sa.String(200), nullable=True),
        sa.Column("tools", _json(), nullable=False),
        sa.Column("progress", _json(), nullable=False),
        sa.Column("progress_seq", sa.Integer(), nullable=False),
        sa.Column("seconds_per_ask", sa.Float(), nullable=True),
        sa.Column("seconds_per_chart", sa.Float(), nullable=True),
        sa.Column("requested_by_user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("requested_at", sa.DateTime(), nullable=False),
        sa.Column("claimed_at", sa.DateTime(), nullable=True),
        sa.Column("claim_instance_id", sa.String(64), nullable=True),
        sa.Column("started_at", sa.DateTime(), nullable=True),
        sa.Column("finished_at", sa.DateTime(), nullable=True),
        sa.Column("last_report_at", sa.DateTime(), nullable=True),
        sa.Column("stop_requested_at", sa.DateTime(), nullable=True),
        sa.Column("stop_requested_by_user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=True),
        sa.Column("token_needed", sa.String(100), nullable=True),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("project_id", "number", name="uq_viz_agent_run_number"),
    )
    op.create_index("uq_viz_agent_active_project", "viz_agent_runs", ["project_id"], unique=True, sqlite_where=sa.text(_ACTIVE), postgresql_where=sa.text(_ACTIVE))

    op.create_table(
        "viz_agent_charts",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("run_id", sa.String(36), sa.ForeignKey("viz_agent_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("question_key", sa.String(40), nullable=False),
        sa.Column("seq", sa.Integer(), nullable=False),
        sa.Column("item_id", sa.String(200), nullable=False),
        sa.Column("ask", sa.Integer(), nullable=False),
        sa.Column("tool_key", sa.String(40), nullable=False),
        sa.Column("tool_version", sa.String(100), nullable=True),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column("group", sa.String(60), nullable=True),
        sa.Column("asked_type", sa.String(60), nullable=True),
        sa.Column("delivered", sa.Boolean(), nullable=False),
        sa.Column("no_chart_expected", sa.Boolean(), nullable=False),
        sa.Column("failure", sa.Text(), nullable=True),
        sa.Column("chart_type", sa.String(60), nullable=True),
        sa.Column("chart_type_raw", sa.String(100), nullable=True),
        sa.Column("title", sa.Text(), nullable=True),
        sa.Column("state", sa.String(12), nullable=False),
        sa.Column("score", sa.Float(), nullable=True),
        sa.Column("passed", sa.Boolean(), nullable=True),
        sa.Column("score_without_numbers", sa.Float(), nullable=True),
        sa.Column("passed_without_numbers", sa.Boolean(), nullable=True),
        sa.Column("numbers_unknown", sa.Boolean(), nullable=False),
        sa.Column("groups", _json(), nullable=False),
        sa.Column("judge", _json(), nullable=True),
        sa.Column("marks", _json(), nullable=False),
        sa.Column("says", sa.Text(), nullable=False),
        sa.Column("rows_hash", sa.String(64), nullable=True),
        sa.Column("asked_seconds", sa.Float(), nullable=True),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("run_id", "question_key", "ask", "tool_key", name="uq_viz_agent_chart"),
    )
    op.create_index("ix_viz_agent_charts_run_seq", "viz_agent_charts", ["run_id", "seq"])

    op.create_table(
        "viz_agent_pictures",
        sa.Column("chart_id", sa.String(36), sa.ForeignKey("viz_agent_charts.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("content_type", sa.String(64), nullable=False),
        sa.Column("byte_size", sa.Integer(), nullable=False),
        sa.Column("width", sa.Integer(), nullable=False),
        sa.Column("height", sa.Integer(), nullable=False),
        sa.Column("sha256", sa.String(64), nullable=False),
        sa.Column("image", sa.LargeBinary(), nullable=False),
        sa.Column("received_at", sa.DateTime(), nullable=False),
    )

    op.create_table(
        "viz_agent_reviews",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column("run_id", sa.String(36), sa.ForeignKey("viz_agent_runs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("question_key", sa.String(40), nullable=False),
        sa.Column("user_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("agree", sa.Boolean(), nullable=False),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint("run_id", "question_key", "user_id", name="uq_viz_agent_review"),
    )


def downgrade() -> None:
    op.drop_table("viz_agent_reviews")
    op.drop_table("viz_agent_pictures")
    op.drop_table("viz_agent_charts")
    op.drop_table("viz_agent_runs")
    op.drop_table("viz_agent_settings")
    op.drop_table("viz_agent_workers")
