"""Durable, opt-in RCA investigations."""

from alembic import op
import sqlalchemy as sa

revision = "0109"
down_revision = "0108"
branch_labels = None
depends_on = None


def upgrade():
    op.create_table(
        "rca_investigations",
        sa.Column("id", sa.String(32), primary_key=True),
        sa.Column(
            "run_id",
            sa.String(255),
            sa.ForeignKey("runs.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("project", sa.String(36), nullable=False),
        sa.Column("owner", sa.String(80), nullable=False),
        sa.Column("scope", sa.String(200), nullable=False),
        sa.Column("status", sa.String(24), nullable=False),
        sa.Column("created", sa.Float(), nullable=False),
        sa.Column("heartbeat", sa.Float(), nullable=False),
        sa.Column("lease", sa.String(32)),
        sa.Column("attempt", sa.Integer(), nullable=False),
        sa.Column("params", sa.JSON(), nullable=False),
        sa.Column("inputs", sa.JSON(), nullable=False),
        sa.Column("progress", sa.JSON(), nullable=False),
        sa.Column("report", sa.LargeBinary()),
    )
    op.create_index(
        "ix_rca_claim", "rca_investigations", ["project", "status", "created"]
    )
    op.create_index(
        "ix_rca_lookup", "rca_investigations", ["run_id", "scope", "owner", "created"]
    )


def downgrade():
    op.drop_table("rca_investigations")
