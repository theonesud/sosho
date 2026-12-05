import json

from pydantic import JsonValue


def dump_json(values: dict[str, JsonValue]) -> str:
    return json.dumps(values, sort_keys=True)


def load_json(text: str) -> dict[str, JsonValue]:
    loaded: dict[str, JsonValue] = json.loads(text)
    return loaded
