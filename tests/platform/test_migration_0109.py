"""Viz agent migrations 0109 and 0110 round-trip and match the models."""

from alembic.autogenerate import compare_metadata
from alembic.migration import MigrationContext
from alembic.operations import Operations
from sqlalchemy import inspect

from qym_platform.db.base import Base
from test_migrations import _load_migration


def test_viz_agent_migration_matches_models(database, monkeypatch):
    revision = _load_migration("0109_viz_agent.py")
    pages = _load_migration("0110_viz_agent_pages.py")
    assert (revision.revision, revision.down_revision) == ("0109", "0108")
    assert (pages.revision, pages.down_revision) == ("0110", "0109")
    names = {name for name in Base.metadata.tables if name.startswith("viz_agent_")}
    assert len(names) == 8

    def include(obj, name, kind, reflected, compare_to):
        table = obj if kind == "table" else getattr(obj, "table", None)
        return table is not None and table.name in names

    with database.begin() as conn:
        context = MigrationContext.configure(conn, opts={"include_object": include})
        monkeypatch.setattr(revision, "op", Operations(context))
        monkeypatch.setattr(pages, "op", Operations(context))
        pages.downgrade()
        revision.downgrade()
        assert names.isdisjoint(inspect(conn).get_table_names())
        revision.upgrade()
        pages.upgrade()
        assert compare_metadata(context, Base.metadata) == []
        indexes = inspect(conn).get_indexes("viz_agent_runs")
        active = next(i for i in indexes if i["name"] == "uq_viz_agent_active_project")
        assert active["unique"] and active["column_names"] == ["project_id"]
        condition = str(active["dialect_options"][conn.dialect.name + "_where"])
        assert all(status in condition for status in ("queued", "running", "waiting_for_token", "stopping"))
