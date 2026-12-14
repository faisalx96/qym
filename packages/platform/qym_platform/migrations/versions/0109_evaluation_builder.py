"""Frozen evaluation revisions and disposable execution attempts."""

import sqlalchemy as sa
from alembic import op

revision = "0109"
down_revision = "0108"
branch_labels = depends_on = None


def upgrade():
    for table in ("evaluation_revisions", "evaluation_attempts"):
        common = [
            sa.Column("id", sa.String(36), primary_key=True),
            sa.Column("project_id", sa.String(36), sa.ForeignKey("projects.id"), nullable=False),
            sa.Column("author_id", sa.String(36), sa.ForeignKey("users.id"), nullable=False),
            sa.Column(
                "version_id", sa.String(36), sa.ForeignKey("dataset_versions.id"), nullable=False
            ),
            sa.Column("created_at", sa.DateTime(), nullable=False),
            sa.Column("spec", sa.JSON(), nullable=False),
            sa.Column("image", sa.String(512), nullable=False),
        ]
        if table == "evaluation_revisions":
            op.create_table(table, *common, sa.Column("published", sa.Boolean(), nullable=False))
        else:
            op.create_table(
                table,
                *common,
                sa.Column("kind", sa.String(16), nullable=False),
                sa.Column("status", sa.String(16), nullable=False),
                sa.Column("work", sa.JSON(), nullable=False),
                sa.Column("result", sa.JSON(), nullable=False),
                sa.Column("token_hash", sa.String(64)),
                sa.Column("deadline", sa.DateTime()),
                sa.Column("position", sa.Integer(), nullable=False),
                sa.Column("run_id", sa.String(36), sa.ForeignKey("runs.id", ondelete="SET NULL")),
            )
            op.create_index("ix_eval_attempt_queue", table, ["status", "created_at"])
        op.create_index("ix_" + table + "_project", table, ["project_id", "created_at"])


def downgrade():
    op.drop_table("evaluation_attempts")
    op.drop_table("evaluation_revisions")
