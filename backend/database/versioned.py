from sqlalchemy import Connection, Engine, Table, func, select
from sqlalchemy.engine import RowMapping


class VersionedRepo:
    def __init__(self, engine: Engine, table: Table, owner_column: str) -> None:
        self._engine = engine
        self._table = table
        self._owner = table.c[owner_column]
        self._version = table.c["version"]

    def current_version(self, conn: Connection, owner: str) -> int:
        query = select(func.max(self._version)).where(self._owner == owner)
        return conn.execute(query).scalar() or 0

    def versions(self, owner: str) -> list[int]:
        query = select(self._version).where(self._owner == owner).order_by(self._version)
        with self._engine.connect() as conn:
            return list(conn.execute(query).scalars())

    def get_row(self, owner: str, version: int) -> RowMapping | None:
        query = select(self._table).where(self._owner == owner, self._version == version)
        with self._engine.connect() as conn:
            return conn.execute(query).mappings().first()

    def latest_rows(self) -> list[RowMapping]:
        newest = (
            select(self._owner.label("owner"), func.max(self._version).label("newest"))
            .group_by(self._owner)
            .subquery()
        )
        query = (
            select(self._table)
            .join(newest, (newest.c.owner == self._owner) & (newest.c.newest == self._version))
            .order_by(self._owner)
        )
        with self._engine.connect() as conn:
            return list(conn.execute(query).mappings())
