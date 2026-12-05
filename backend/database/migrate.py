from collections.abc import Sequence

from sqlalchemy import Engine

from backend.database.schema import ModuleSchema


def migrate(engine: Engine, schemas: Sequence[ModuleSchema]) -> None:
    for schema in schemas:
        schema.metadata.create_all(engine)
