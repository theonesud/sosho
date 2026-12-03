from datetime import datetime

from pydantic import BaseModel, ConfigDict
from sqlalchemy import Connection, Engine, func, insert, select
from sqlalchemy.exc import IntegrityError

from sosho_flow.tables import LIBRARY_CODE

MAX_ATTEMPTS = 5


class CodeRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: str
    version: int
    name: str
    description: str
    code: str
    created_at: datetime


class LibraryBusyError(Exception):
    pass


class LibraryStore:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine

    def _current(self, conn: Connection, item_id: str) -> int:
        query = select(func.max(LIBRARY_CODE.c.version)).where(LIBRARY_CODE.c.item_id == item_id)
        return conn.execute(query).scalar() or 0

    def add(
        self, item_id: str, name: str, description: str, code: str, now: datetime
    ) -> CodeRecord:
        for _ in range(MAX_ATTEMPTS):
            try:
                with self._engine.begin() as conn:
                    record = CodeRecord(
                        item_id=item_id,
                        version=self._current(conn, item_id) + 1,
                        name=name,
                        description=description,
                        code=code,
                        created_at=now,
                    )
                    conn.execute(insert(LIBRARY_CODE).values(**record.model_dump()))
            except IntegrityError:
                continue
            else:
                return record
        raise LibraryBusyError(f"Library item {item_id} changed too often. Try again.")

    def get(self, item_id: str, version: int) -> CodeRecord | None:
        query = select(LIBRARY_CODE).where(
            LIBRARY_CODE.c.item_id == item_id, LIBRARY_CODE.c.version == version
        )
        with self._engine.connect() as conn:
            row = conn.execute(query).mappings().first()
        return CodeRecord.model_validate(dict(row)) if row else None

    def code(self, item_id: str, version: int) -> str | None:
        found = self.get(item_id, version)
        return found.code if found else None

    def latest(self, item_id: str) -> CodeRecord | None:
        versions = self.versions(item_id)
        return self.get(item_id, versions[-1]) if versions else None

    def versions(self, item_id: str) -> list[int]:
        query = (
            select(LIBRARY_CODE.c.version)
            .where(LIBRARY_CODE.c.item_id == item_id)
            .order_by(LIBRARY_CODE.c.version)
        )
        with self._engine.connect() as conn:
            return list(conn.execute(query).scalars())

    def latest_all(self) -> list[CodeRecord]:
        newest = (
            select(LIBRARY_CODE.c.item_id, func.max(LIBRARY_CODE.c.version).label("newest"))
            .group_by(LIBRARY_CODE.c.item_id)
            .subquery()
        )
        query = (
            select(LIBRARY_CODE)
            .join(
                newest,
                (newest.c.item_id == LIBRARY_CODE.c.item_id)
                & (newest.c.newest == LIBRARY_CODE.c.version),
            )
            .order_by(LIBRARY_CODE.c.item_id)
        )
        with self._engine.connect() as conn:
            return [CodeRecord.model_validate(dict(row)) for row in conn.execute(query).mappings()]
