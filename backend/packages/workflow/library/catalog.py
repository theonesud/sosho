from pydantic import BaseModel, JsonValue

from backend.database.workflow.library import CodeRecord
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.library.code.ids import library_item
from backend.packages.workflow.library.code.parse import parse_code
from backend.packages.workflow.library.code.source import VersionSettings
from backend.packages.workflow.library.registry import LIBRARY


class LibraryItem(BaseModel):
    id: str
    description: str
    settings_schema: dict[str, JsonValue]
    example_settings: dict[str, JsonValue]
    example_inputs: list[Port]
    example_outputs: list[Port]


def library_items() -> list[LibraryItem]:
    items: list[LibraryItem] = []
    for item_id, item in LIBRARY.items():
        example = item.example_settings
        signature = item.signature(example)
        items.append(
            LibraryItem(
                id=item_id,
                description=item.description,
                settings_schema=item.settings_model.model_json_schema(),
                example_settings=example,
                example_inputs=signature.inputs,
                example_outputs=signature.outputs,
            )
        )
    return items


def custom_items(records: list[CodeRecord]) -> list[LibraryItem]:
    items: list[LibraryItem] = []
    for record in records:
        parsed = parse_code(record.code)
        items.append(
            LibraryItem(
                id=library_item(record.item_id),
                description=record.description or record.name,
                settings_schema=VersionSettings.model_json_schema(),
                example_settings={"version": record.version},
                example_inputs=parsed.inputs,
                example_outputs=parsed.outputs,
            )
        )
    return items
