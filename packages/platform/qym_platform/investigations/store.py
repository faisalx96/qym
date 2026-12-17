"""Durable job and case evidence. Access is always checked against the live run."""

import os

from qym_platform.db.base import Base
from sqlalchemy import (
    JSON,
    Column,
    Float,
    ForeignKey,
    Index,
    Integer,
    LargeBinary,
    String,
    Table,
    Text,
    UniqueConstraint,
)

jobs = Table(
    "rca_investigations",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column(
        "run_id", String(255), ForeignKey("runs.id", ondelete="CASCADE"), nullable=False
    ),
    Column("project", String(36), nullable=False),
    Column("owner", String(80), nullable=False),
    Column("scope", String(200), nullable=False),
    Column("status", String(24), nullable=False),
    Column("created", Float, nullable=False),
    Column("heartbeat", Float, nullable=False),
    Column("lease", String(32)),
    Column("attempt", Integer, nullable=False),
    Column("params", JSON, nullable=False),
    Column("inputs", JSON, nullable=False),
    Column("progress", JSON, nullable=False),
    Column("report", LargeBinary),
    Index("ix_rca_claim", "project", "status", "created"),
    Index("ix_rca_lookup", "run_id", "scope", "owner", "created"),
)
ACTIVE = ("Queued", "Running", "Reviewing")

# Findings an investigator committed through the commit_results tool. Each row
# passed the checks of investigations/agent_tools.py when it was written. They
# outlive the investigation row, which retention removes.
results = Table(
    "rca_results",
    Base.metadata,
    Column("id", String(32), primary_key=True),
    Column(
        "project",
        String(36),
        ForeignKey("projects.id", ondelete="CASCADE"),
        nullable=False,
    ),
    Column(
        "run_id", String(36), ForeignKey("runs.id", ondelete="CASCADE"), nullable=False
    ),
    Column("item_id", String(200), nullable=False),
    Column("metric", String(200), nullable=False),
    Column("investigation", String(32), nullable=False),
    # "committed" by the agent, then "reviewed" once the investigation's
    # independent review accepted the item.
    Column("status", String(16), nullable=False),
    Column("category", String(120), nullable=False),
    Column("subcategory", String(120), nullable=False),
    Column("summary", Text, nullable=False),
    Column("passes", JSON, nullable=False),
    Column("details", JSON, nullable=False),
    Column("evidence", JSON, nullable=False),
    Column("digest", String(64), nullable=False),
    Column("settings_version", Integer, nullable=False),
    Column("created", Float, nullable=False),
    UniqueConstraint(
        "investigation", "item_id", "digest", name="uq_rca_results_record"
    ),
    Index("ix_rca_results_lookup", "run_id", "item_id", "created"),
    Index("ix_rca_results_project", "project", "created"),
)


def project():
    return os.getenv("QYM_RCA_PROJECT", "").strip()


def limit():
    return min(10, max(1, int(os.getenv("QYM_RCA_PARALLEL", "2"))))


class AgentSettings(Base):
    """One versioned configuration per project. Credentials never enter job JSON."""

    __tablename__ = "rca_agent_settings"
    project_id = Column(
        String(36), ForeignKey("projects.id", ondelete="CASCADE"), primary_key=True
    )
    version = Column(Integer, nullable=False)
    config = Column(JSON, nullable=False)
    credentials = Column(JSON, nullable=False)
    check = Column(JSON, nullable=False)
    check_due = Column(Float, index=True)
