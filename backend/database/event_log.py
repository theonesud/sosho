from collections.abc import Mapping, Sequence

from sqlalchemy import Connection, Engine, Table, insert, select
from sqlalchemy.engine import RowMapping


class EventLog:
    def __init__(self, engine: Engine, table: Table) -> None:
        self._engine = engine
        self._table = table

    def append(self, conn: Connection, values: Mapping[str, object]) -> None:
        conn.execute(insert(self._table).values(**values))

    def rows_after(self, run_ids: Sequence[str], after: int, limit: int = 500) -> list[RowMapping]:
        run_column = self._table.c["run_id"]
        seq_column = self._table.c["seq"]
        query = (
            select(self._table)
            .where(run_column.in_(list(run_ids)), seq_column > after)
            .order_by(seq_column)
            .limit(limit)
        )
        with self._engine.connect() as conn:
            return list(conn.execute(query).mappings())
