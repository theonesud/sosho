from collections.abc import Iterator
from dataclasses import dataclass, field

SCIP_PROTO_SOURCE = "https://github.com/scip-code/scip/blob/v0.10.0/scip.proto"

VARINT = 0
FIXED64 = 1
LENGTH = 2
FIXED32 = 5

INDEX_DOCUMENTS = 2
DOC_RELATIVE_PATH = 1
DOC_OCCURRENCES = 2
DOC_SYMBOLS = 3
OCC_RANGE = 1
OCC_SYMBOL = 2
OCC_ROLES = 3
OCC_ENCLOSING = 7
OCC_SINGLE_LINE = 8
OCC_MULTI_LINE = 9
OCC_SINGLE_ENCLOSING = 10
OCC_MULTI_ENCLOSING = 11
INFO_SYMBOL = 1
INFO_RELATIONSHIPS = 4
INFO_KIND = 5
INFO_DISPLAY_NAME = 6
INFO_ENCLOSING = 8
REL_SYMBOL = 1
REL_IMPLEMENTATION = 3
SINGLE_LINE = 1
MULTI_START_LINE = 1
MULTI_END_LINE = 3

Field = tuple[int, int | bytes]


@dataclass(frozen=True)
class Occurrence:
    line: int
    symbol: str
    roles: int
    enclosing: tuple[int, int] | None
    col: int = 0


@dataclass(frozen=True)
class Info:
    symbol: str
    kind: int
    name: str
    enclosing_symbol: str
    implements: tuple[str, ...]


@dataclass
class Document:
    path: str
    occurrences: list[Occurrence] = field(default_factory=list[Occurrence])
    symbols: list[Info] = field(default_factory=list[Info])


def varint(buf: bytes, pos: int) -> tuple[int, int]:
    result = 0
    shift = 0
    while True:
        if pos >= len(buf):
            raise ValueError("truncated varint in SCIP data")
        byte = buf[pos]
        pos += 1
        result |= (byte & 0x7F) << shift
        if not byte & 0x80:
            return result, pos
        shift += 7


def fields(buf: bytes) -> Iterator[Field]:
    pos = 0
    while pos < len(buf):
        tag, pos = varint(buf, pos)
        number, wire = tag >> 3, tag & 7
        if wire == VARINT:
            value, pos = varint(buf, pos)
            yield number, value
        elif wire == LENGTH:
            size, pos = varint(buf, pos)
            if pos + size > len(buf):
                raise ValueError("truncated field in SCIP data")
            yield number, buf[pos : pos + size]
            pos += size
        elif wire == FIXED64:
            pos += 8
        elif wire == FIXED32:
            pos += 4
        else:
            raise ValueError(f"unsupported wire type {wire} in SCIP data")


def as_bytes(value: int | bytes) -> bytes:
    if not isinstance(value, bytes):
        raise TypeError("unexpected varint in SCIP length-delimited field")
    return value


def as_int(value: int | bytes) -> int:
    if isinstance(value, bytes):
        raise TypeError("unexpected bytes in SCIP varint field")
    return value


def as_str(value: int | bytes) -> str:
    return as_bytes(value).decode("utf-8")


def int_list(found: list[Field]) -> list[int]:
    out: list[int] = []
    for _, value in found:
        if isinstance(value, bytes):
            pos = 0
            while pos < len(value):
                number, pos = varint(value, pos)
                out.append(number)
        else:
            out.append(value)
    return out


def span(raw: list[int]) -> tuple[int, int] | None:
    if len(raw) == 3:
        return raw[0], raw[0]
    if len(raw) == 4:
        return raw[0], raw[2]
    return None


def typed_span(number: int, body: bytes, single: int, multi: int) -> tuple[int, int] | None:
    if number == single:
        for key, value in fields(body):
            if key == SINGLE_LINE:
                return as_int(value), as_int(value)
        return 0, 0
    if number == multi:
        parts = {key: as_int(value) for key, value in fields(body)}
        return parts.get(MULTI_START_LINE, 0), parts.get(MULTI_END_LINE, 0)
    return None


def occurrence(buf: bytes) -> Occurrence | None:
    raw_range: list[Field] = []
    raw_enclosing: list[Field] = []
    symbol = ""
    roles = 0
    where: tuple[int, int] | None = None
    enclosing: tuple[int, int] | None = None
    for number, value in fields(buf):
        if number == OCC_RANGE:
            raw_range.append((number, value))
        elif number == OCC_ENCLOSING:
            raw_enclosing.append((number, value))
        elif number == OCC_SYMBOL:
            symbol = as_str(value)
        elif number == OCC_ROLES:
            roles = as_int(value)
        elif number in (OCC_SINGLE_LINE, OCC_MULTI_LINE):
            where = typed_span(number, as_bytes(value), OCC_SINGLE_LINE, OCC_MULTI_LINE)
        elif number in (OCC_SINGLE_ENCLOSING, OCC_MULTI_ENCLOSING):
            enclosing = typed_span(
                number, as_bytes(value), OCC_SINGLE_ENCLOSING, OCC_MULTI_ENCLOSING
            )
    raw = int_list(raw_range)
    where = where or span(raw)
    enclosing = enclosing or span(int_list(raw_enclosing))
    if where is None:
        return None
    return Occurrence(where[0], symbol, roles, enclosing, raw[1] if len(raw) > 1 else 0)


def relationship(buf: bytes) -> str | None:
    symbol = ""
    implements = False
    for number, value in fields(buf):
        if number == REL_SYMBOL:
            symbol = as_str(value)
        elif number == REL_IMPLEMENTATION:
            implements = bool(as_int(value))
    return symbol if implements and symbol else None


def info(buf: bytes) -> Info:
    symbol = name = enclosing = ""
    kind = 0
    implements: list[str] = []
    for number, value in fields(buf):
        if number == INFO_SYMBOL:
            symbol = as_str(value)
        elif number == INFO_KIND:
            kind = as_int(value)
        elif number == INFO_DISPLAY_NAME:
            name = as_str(value)
        elif number == INFO_ENCLOSING:
            enclosing = as_str(value)
        elif number == INFO_RELATIONSHIPS:
            found = relationship(as_bytes(value))
            if found:
                implements.append(found)
    return Info(symbol, kind, name, enclosing, tuple(implements))


def document(buf: bytes) -> Document:
    doc = Document("")
    for number, value in fields(buf):
        if number == DOC_RELATIVE_PATH:
            doc.path = as_str(value)
        elif number == DOC_OCCURRENCES:
            found = occurrence(as_bytes(value))
            if found is not None:
                doc.occurrences.append(found)
        elif number == DOC_SYMBOLS:
            doc.symbols.append(info(as_bytes(value)))
    return doc


def read_index(data: bytes) -> list[Document]:
    return [document(as_bytes(v)) for n, v in fields(data) if n == INDEX_DOCUMENTS]
