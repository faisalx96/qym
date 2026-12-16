"""Migration 0109 (RCA runner, platform controls): matches the models and round-trips on SQLite and PostgreSQL."""

from __future__ import annotations

import importlib.util
import os
from pathlib import Path
from uuid import uuid4

import pytest
import sqlalchemy as sa
from alembic import command
from alembic.autogenerate import compare_metadata
from alembic.config import Config
from alembic.migration import MigrationContext

ROOT = Path(__file__).resolve().parents[2]
MIGRATIONS = ROOT / "packages/platform/qym_platform/migrations"
FILE = MIGRATIONS / "versions/0109_rca_runner.py"
TABLES = {
    "rca_settings",
    "rca_runners",
    "rca_investigations",
    "rca_tasks",
    "rca_artifacts",
    "platform_controls",
}


@pytest.fixture(params=["sqlite", "postgres"])
def engine(request, tmp_path, monkeypatch):
    """A database at revision 0108: every table of the models but the new ones."""
    from qym_platform.db import models  # noqa: F401
    from qym_platform.db.base import Base

    admin = schema = None
    if request.param == "postgres":
        url = os.environ.get("QYM_TEST_POSTGRES_URL")
        if not url:
            pytest.skip("QYM_TEST_POSTGRES_URL not configured")
        schema = "qym_rca_" + uuid4().hex
        admin = sa.create_engine(url)
        with admin.begin() as conn:
            conn.execute(sa.text(f'CREATE SCHEMA "{schema}"'))
        url = sa.engine.make_url(url).update_query_dict({"options": f"-csearch_path={schema}"})
    else:
        url = sa.engine.URL.create("sqlite", database=str(tmp_path / "migration.db"))
    eng = sa.create_engine(url)
    monkeypatch.setenv("QYM_DATABASE_URL", url.render_as_string(hide_password=False))
    monkeypatch.setenv("PYTHON_DOTENV_DISABLED", "1")
    try:
        Base.metadata.create_all(
            eng, tables=[t for t in Base.metadata.sorted_tables if t.name not in TABLES]
        )
        yield eng
    finally:
        eng.dispose()
        if admin is not None:
            with admin.begin() as conn:
                conn.execute(sa.text(f'DROP SCHEMA "{schema}" CASCADE'))
            admin.dispose()


def _config() -> Config:
    config = Config()
    config.set_main_option("script_location", str(MIGRATIONS))
    return config


def test_revision_chain_names_0108() -> None:
    spec = importlib.util.spec_from_file_location("migration_0109", FILE)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    assert (module.revision, module.down_revision) == ("0109", "0108")


def test_matches_models_and_round_trips(engine) -> None:
    from qym_platform.db.base import Base

    config = _config()
    command.stamp(config, "0108")
    command.upgrade(config, "0109")

    def include(obj, name, kind, reflected, compare_to):
        table = obj if kind == "table" else getattr(obj, "table", None)
        return table is not None and table.name in TABLES

    with engine.connect() as connection:
        assert TABLES <= set(sa.inspect(connection).get_table_names())
        context = MigrationContext.configure(
            connection, opts={"include_object": include, "compare_type": True}
        )
        assert compare_metadata(context, Base.metadata) == []

    command.downgrade(config, "0108")
    assert not TABLES & set(sa.inspect(engine).get_table_names())
    command.upgrade(config, "0109")
    assert TABLES <= set(sa.inspect(engine).get_table_names())
