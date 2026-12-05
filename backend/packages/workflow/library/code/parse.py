import ast
import re
from dataclasses import dataclass, field

from pydantic import BaseModel, Field, JsonValue, TypeAdapter, ValidationError

from backend.packages.workflow.domain.ports import Port
from backend.packages.workflow.domain.types import (
    IDENTIFIER,
    ChoiceType,
    ListType,
    NamedType,
    NumberType,
    ObjectType,
    TextType,
    ValueType,
    YesNoType,
)
from backend.packages.workflow.domain.values import check_value

MAX_CODE_CHARS = 100_000
JSON_VALUE: TypeAdapter[JsonValue] = TypeAdapter(JsonValue)
SCALARS: dict[str, ValueType] = {
    "str": TextType(),
    "int": NumberType(),
    "float": NumberType(),
    "bool": YesNoType(),
}


class CodeParse(BaseModel):
    function: str | None = None
    inputs: list[Port] = Field(default_factory=list[Port])
    outputs: list[Port] = Field(default_factory=list[Port])
    object_result: bool = False
    problems: list[str] = Field(default_factory=list[str])


class CodeRefusalError(Exception):
    pass


def _base_name(node: ast.expr) -> str | None:
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute) and isinstance(node.value, ast.Name):
        return node.attr if node.value.id == "typing" else None
    return None


def _is_typed_dict(node: ast.ClassDef) -> bool:
    return len(node.bases) == 1 and _base_name(node.bases[0]) == "TypedDict" and not node.keywords


@dataclass
class _Types:
    classes: dict[str, ast.ClassDef]
    done: dict[str, ObjectType] = field(default_factory=dict[str, ObjectType])
    active: set[str] = field(default_factory=set[str])

    def convert(self, node: ast.expr, where: str) -> ValueType:
        if isinstance(node, ast.Name):
            if node.id in SCALARS:
                return SCALARS[node.id]
            if node.id in self.classes:
                return self._object(node.id)
            raise CodeRefusalError(f"{where}: the type {node.id} is not supported.")
        if isinstance(node, ast.Subscript):
            return self._generic(node, where)
        raise CodeRefusalError(f"{where}: this type hint is not supported.")

    def _generic(self, node: ast.Subscript, where: str) -> ValueType:
        base = _base_name(node.value)
        if base == "list":
            return ListType(item=self.convert(node.slice, where))
        if base == "Literal":
            return _choice(node.slice, where)
        raise CodeRefusalError(f"{where}: this type hint is not supported.")

    def _object(self, name: str) -> ObjectType:
        if name in self.done:
            return self.done[name]
        if name in self.active:
            raise CodeRefusalError(f"The TypedDict {name} contains itself.")
        self.active.add(name)
        fields: list[NamedType] = []
        for item in self.classes[name].body:
            if isinstance(item, ast.AnnAssign) and isinstance(item.target, ast.Name):
                where = f"{name}.{item.target.id}"
                if not re.fullmatch(IDENTIFIER, item.target.id):
                    raise CodeRefusalError(f"{where}: this field name is not allowed.")
                fields.append(
                    NamedType(name=item.target.id, type=self.convert(item.annotation, where))
                )
            elif not (isinstance(item, ast.Pass) or _is_docstring(item)):
                raise CodeRefusalError(f"The TypedDict {name} may contain only typed fields.")
        if not fields:
            raise CodeRefusalError(f"The TypedDict {name} has no fields.")
        self.active.discard(name)
        self.done[name] = ObjectType(fields=fields)
        return self.done[name]


def _is_docstring(node: ast.stmt) -> bool:
    return isinstance(node, ast.Expr) and isinstance(node.value, ast.Constant)


def _choice(node: ast.expr, where: str) -> ChoiceType:
    members = node.elts if isinstance(node, ast.Tuple) else [node]
    options: list[str] = []
    for member in members:
        if not (isinstance(member, ast.Constant) and isinstance(member.value, str)):
            raise CodeRefusalError(f"{where}: Literal options must be text.")
        options.append(member.value)
    if len(set(options)) != len(options):
        raise CodeRefusalError(f"{where}: Literal options must be different.")
    return ChoiceType(options=options)


def _json(value: object) -> JsonValue:
    try:
        return JSON_VALUE.validate_python(value, strict=True)
    except ValidationError as error:
        raise CodeRefusalError("the default is not a JSON value") from error


def _default(node: ast.expr, value_type: ValueType, where: str) -> JsonValue:
    try:
        value = _json(ast.literal_eval(node))
    except (
        ValueError,
        SyntaxError,
        CodeRefusalError,
        TypeError,
        MemoryError,
        RecursionError,
    ) as error:
        raise CodeRefusalError(
            f"{where}: the default must be a text, number, yes/no, list, or dict literal."
        ) from error
    if value is None:
        raise CodeRefusalError(f"{where}: None is not a supported default.")
    found = check_value(value_type, value, where)
    if found:
        raise CodeRefusalError(f"{where}: the default does not match the type hint. {found[0]}")
    return value


def _port(arg: ast.arg, default: ast.expr | None, types: _Types) -> Port:
    where = f"Parameter {arg.arg}"
    if not re.fullmatch(IDENTIFIER, arg.arg):
        raise CodeRefusalError(
            f"{where}: this name is not allowed. Use letters, digits, and underscore."
        )
    if arg.annotation is None:
        raise CodeRefusalError(f"{where}: the type hint is missing.")
    value_type = types.convert(arg.annotation, where)
    if default is None:
        return Port(name=arg.arg, type=value_type)
    return Port(
        name=arg.arg,
        type=value_type,
        required=False,
        default=_default(default, value_type, where),
    )


def _inputs(fn: ast.FunctionDef, types: _Types, problems: list[str]) -> list[Port]:
    args = fn.args
    problems.extend(
        f"Parameter {arg.arg}: a positional-only parameter is not supported."
        for arg in args.posonlyargs
    )
    if args.vararg:
        problems.append(f"Parameter *{args.vararg.arg}: *args is not supported.")
    if args.kwarg:
        problems.append(f"Parameter **{args.kwarg.arg}: **kwargs is not supported.")
    pad = [None] * (len(args.args) - len(args.defaults))
    pairs = [*zip(args.args, [*pad, *args.defaults], strict=True)]
    pairs += zip(args.kwonlyargs, args.kw_defaults, strict=True)
    ports: list[Port] = []
    for arg, default in pairs:
        try:
            ports.append(_port(arg, default, types))
        except CodeRefusalError as error:
            problems.append(str(error))
    return ports


def _outputs(fn: ast.FunctionDef, types: _Types) -> tuple[list[Port], bool]:
    if fn.returns is None:
        raise CodeRefusalError("The return type hint is missing.")
    result = types.convert(fn.returns, "Return type")
    if isinstance(result, ObjectType):
        return [Port(name=f.name, type=f.type) for f in result.fields], True
    return [Port(name="result", type=result)], False


def _public_class_problems(tree: ast.Module) -> list[str]:
    return [
        f"The class {node.name} must be a TypedDict or have a private name."
        for node in tree.body
        if isinstance(node, ast.ClassDef)
        and not _is_typed_dict(node)
        and not node.name.startswith("_")
    ]


def _public_functions(tree: ast.Module) -> list[ast.FunctionDef | ast.AsyncFunctionDef]:
    return [
        node
        for node in tree.body
        if isinstance(node, ast.FunctionDef | ast.AsyncFunctionDef)
        and not node.name.startswith("_")
    ]


def parse_code(source: str) -> CodeParse:
    if len(source) > MAX_CODE_CHARS:
        return CodeParse(problems=[f"The code is longer than {MAX_CODE_CHARS} characters."])
    try:
        tree = ast.parse(source)
    except (SyntaxError, ValueError, MemoryError, RecursionError) as error:
        line = f"line {error.lineno}: " if isinstance(error, SyntaxError) and error.lineno else ""
        message = error.msg if isinstance(error, SyntaxError) else str(error)
        return CodeParse(problems=[f"The code has a syntax error. {line}{message}"])
    problems = _public_class_problems(tree)
    functions = _public_functions(tree)
    if len(functions) != 1:
        problems.append(f"The code needs exactly one public function. It has {len(functions)}.")
        return CodeParse(problems=problems)
    fn = functions[0]
    if not isinstance(fn, ast.FunctionDef):
        return CodeParse(
            function=fn.name, problems=[*problems, "An async function is not supported."]
        )
    types = _Types(
        {n.name: n for n in tree.body if isinstance(n, ast.ClassDef) and _is_typed_dict(n)}
    )
    inputs = _inputs(fn, types, problems)
    try:
        outputs, as_object = _outputs(fn, types)
    except CodeRefusalError as error:
        return CodeParse(function=fn.name, inputs=inputs, problems=[*problems, str(error)])
    return CodeParse(
        function=fn.name,
        inputs=inputs,
        outputs=outputs,
        object_result=as_object,
        problems=problems,
    )
