import json
import re
from collections.abc import Mapping

from pydantic import JsonValue

from backend.packages.workflow.domain.derive import PLACEHOLDER, placeholder_names


def value_text(value: JsonValue) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, bool):
        return "yes" if value else "no"
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, int | float):
        return str(value)
    return json.dumps(value, sort_keys=True)


def render_text(template: str, values: Mapping[str, JsonValue]) -> str:
    def fill(found: re.Match[str]) -> str:
        value = values.get(found.group(1))
        return found.group(0) if value is None else value_text(value)

    return PLACEHOLDER.sub(fill, template)


def render_fixed_values(
    values: Mapping[str, JsonValue], templated: set[str]
) -> dict[str, JsonValue]:
    rendered: dict[str, JsonValue] = {}

    def resolve(name: str, trail: tuple[str, ...]) -> JsonValue | None:
        if name in rendered:
            return rendered[name]
        value = values.get(name)
        if name not in templated or not isinstance(value, str):
            return value
        if name in trail:
            return None
        found = {
            other: resolved
            for other in placeholder_names(value)
            if (resolved := resolve(other, (*trail, name))) is not None
        }
        rendered[name] = render_text(value, found)
        return rendered[name]

    return {name: resolved for name in values if (resolved := resolve(name, ())) is not None}
