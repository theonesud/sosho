from datetime import datetime

from pydantic import BaseModel, ConfigDict
from sqlalchemy import Engine, insert
from sqlalchemy.exc import IntegrityError

from backend.common.errors import ConflictError
from backend.database.versioned import VersionedRepo
from backend.database.workflow.tables import LIBRARY_CODE

MAX_ATTEMPTS = 5


class CodeRecord(BaseModel):
    model_config = ConfigDict(extra="forbid")

    item_id: str
    version: int
    name: str
    description: str
    code: str
    created_at: datetime


class LibraryStore:
    def __init__(self, engine: Engine) -> None:
        self._engine = engine
        self._versions = VersionedRepo(engine, LIBRARY_CODE, "item_id")

    def add(
        self, item_id: str, name: str, description: str, code: str, now: datetime
    ) -> CodeRecord:
        for _ in range(MAX_ATTEMPTS):
            try:
                with self._engine.begin() as conn:
                    record = CodeRecord(
                        item_id=item_id,
                        version=self._versions.current_version(conn, item_id) + 1,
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
        raise ConflictError(f"Library item {item_id} changed too often. Try again.")

    def get(self, item_id: str, version: int) -> CodeRecord | None:
        row = self._versions.get_row(item_id, version)
        return CodeRecord.model_validate(dict(row)) if row else None

    def code(self, item_id: str, version: int) -> str | None:
        found = self.get(item_id, version)
        return found.code if found else None

    def latest(self, item_id: str) -> CodeRecord | None:
        versions = self.versions(item_id)
        return self.get(item_id, versions[-1]) if versions else None

    def versions(self, item_id: str) -> list[int]:
        return self._versions.versions(item_id)

    def latest_all(self) -> list[CodeRecord]:
        return [CodeRecord.model_validate(dict(row)) for row in self._versions.latest_rows()]
