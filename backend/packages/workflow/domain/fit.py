from collections.abc import Mapping

from pydantic import JsonValue

from backend.packages.workflow.domain.nodes import Node, StartNode
from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.problems import InputProblem
from backend.packages.workflow.domain.sources import value_source
from backend.packages.workflow.domain.values import check_value


def input_ports(node: Node) -> list[Port]:
    if isinstance(node, StartNode):
        return list(node.settings.inputs)
    return list(node.inputs)


def fit_inputs(
    ports: list[Port], values: Mapping[str, JsonValue]
) -> tuple[dict[str, JsonValue], list[InputProblem]]:
    known = {port.name for port in ports}
    problems = [
        InputProblem(port=name, message=f"{name}: this is not an input.")
        for name in values
        if name not in known
    ]
    fitted: dict[str, JsonValue] = {}
    for port in ports:
        source = value_source(port, None, values)
        if source == "missing":
            problems.append(InputProblem(port=port.name, message=f"{port.name}: no value."))
            continue
        value = values[port.name] if source == "typed" else port.default
        if value is None:
            continue
        found = check_value(port.type, value, port.name)
        problems += [InputProblem(port=port.name, message=message) for message in found]
        if not found:
            fitted[port.name] = value
    return fitted, problems


def fit_outputs(
    ports: list[Port], values: Mapping[str, JsonValue]
) -> tuple[dict[str, JsonValue], list[InputProblem]]:
    problems: list[InputProblem] = []
    kept: dict[str, JsonValue] = {}
    for port in ports:
        if port.name not in values:
            problems.append(InputProblem(port=port.name, message=f"{port.name}: no value."))
            continue
        found = check_value(port.type, values[port.name], port.name)
        problems += [InputProblem(port=port.name, message=message) for message in found]
        kept[port.name] = values[port.name]
    return kept, problems
