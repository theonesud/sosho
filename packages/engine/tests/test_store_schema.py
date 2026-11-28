from pathlib import Path

from sosho_engine.store.repository import Store
from sqlalchemy import create_engine, inspect, text


def test_create_tables_keeps_unrelated_tables_and_is_repeatable(tmp_path: Path) -> None:
    url = f"sqlite:///{tmp_path / 'schema.sqlite'}"
    store = Store(url)
    store.create_tables()
    store.close()
    other = create_engine(url)
    with other.begin() as conn:
        conn.execute(text("CREATE TABLE engine_live (workflow_id TEXT)"))
    again = Store(url)
    again.create_tables()
    again.close()
    names = inspect(other).get_table_names()
    other.dispose()
    assert "engine_live" in names
    assert "engine_workflows" in names
