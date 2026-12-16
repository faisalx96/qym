"""Launch presets: ready-made evaluations that members start in one click.

Two new empty tables (quick DDL, no backfill): ``eval_launch_presets`` (a name and
description, the environment and config preset it starts from, an optional dataset,
the locked product call limit, the fields a member may change and the metrics of
the results summary) and ``eval_launch_preset_runs`` (which experiment each launch
created, by whom, with which values). Both go with their project, preset or
experiment (``ON DELETE CASCADE``).

Revision ID: 0110
Revises: 0109
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "0110"
# TODO(parent): rebase onto 0109 (the RCA runner migration) at merge.
down_revision = "0108"
branch_labels = None
depends_on = None


def _json() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "eval_launch_presets",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "project_id",
            sa.String(36),
            sa.ForeignKey("projects.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(200), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column(
            "environment_id",
            sa.String(36),
            sa.ForeignKey("eval_environments.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "config_preset_id",
            sa.String(36),
            sa.ForeignKey("eval_config_presets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("config_preset_version", sa.Integer(), nullable=True),
        sa.Column("dataset", sa.String(500), nullable=True),
        sa.Column("dataset_version", sa.String(100), nullable=True),
        sa.Column("max_concurrency", sa.Integer(), nullable=True),
        sa.Column("fields", _json(), nullable=False),
        sa.Column("summary_metrics", _json(), nullable=False),
        sa.Column("enabled", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column(
            "created_by_user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column(
            "updated_by_user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("created_at", sa.DateTime(), nullable=False),
        sa.Column("updated_at", sa.DateTime(), nullable=False),
        sa.UniqueConstraint(
            "project_id", "name", name="uq_eval_launch_presets_project_name"
        ),
        sa.CheckConstraint(
            "max_concurrency IS NULL OR max_concurrency >= 1",
            name="ck_eval_launch_presets_max_concurrency",
        ),
    )
    op.create_index(
        "ix_eval_launch_presets_project_id", "eval_launch_presets", ["project_id"]
    )
    op.create_index(
        "ix_eval_launch_presets_environment_id",
        "eval_launch_presets",
        ["environment_id"],
    )
    op.create_index(
        "ix_eval_launch_presets_config_preset_id",
        "eval_launch_presets",
        ["config_preset_id"],
    )
    op.create_table(
        "eval_launch_preset_runs",
        sa.Column("id", sa.String(36), primary_key=True),
        sa.Column(
            "launch_preset_id",
            sa.String(36),
            sa.ForeignKey("eval_launch_presets.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "experiment_id",
            sa.String(36),
            sa.ForeignKey("eval_experiments.id", ondelete="CASCADE"),
            nullable=False,
            unique=True,
        ),
        sa.Column(
            "user_id",
            sa.String(36),
            sa.ForeignKey("users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("values", _json(), nullable=False),
        sa.Column("created_at", sa.DateTime(), nullable=False),
    )
    op.create_index(
        "ix_eval_launch_preset_runs_preset_user",
        "eval_launch_preset_runs",
        ["launch_preset_id", "user_id"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_eval_launch_preset_runs_preset_user", table_name="eval_launch_preset_runs"
    )
    op.drop_table("eval_launch_preset_runs")
    op.drop_index(
        "ix_eval_launch_presets_config_preset_id", table_name="eval_launch_presets"
    )
    op.drop_index(
        "ix_eval_launch_presets_environment_id", table_name="eval_launch_presets"
    )
    op.drop_index("ix_eval_launch_presets_project_id", table_name="eval_launch_presets")
    op.drop_table("eval_launch_presets")
