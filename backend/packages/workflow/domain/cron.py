MONTHS = ("jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec")
WEEKDAYS = ("sun", "mon", "tue", "wed", "thu", "fri", "sat")

FIELDS: tuple[tuple[str, int, int, tuple[str, ...]], ...] = (
    ("minute", 0, 59, ()),
    ("hour", 0, 23, ()),
    ("day of month", 1, 31, ()),
    ("month", 1, 12, MONTHS),
    ("day of week", 0, 7, WEEKDAYS),
)


def _number(text: str, low: int, high: int, names: tuple[str, ...]) -> int | None:
    if text.isascii() and text.isdigit():
        value = int(text)
        return value if low <= value <= high else None
    if text.lower() in names:
        return names.index(text.lower()) + (1 if names is MONTHS else 0)
    return None


def _range(text: str, low: int, high: int, names: tuple[str, ...]) -> bool:
    if text == "*":
        return True
    ends = [_number(part, low, high, names) for part in text.split("-")]
    if len(ends) > 2 or None in ends:
        return False
    return len(ends) == 1 or (ends[0] is not None and ends[1] is not None and ends[0] <= ends[1])


def _item(text: str, low: int, high: int, names: tuple[str, ...]) -> bool:
    head, sep, step = text.partition("/")
    if sep and not (step.isascii() and step.isdigit() and int(step) > 0):
        return False
    return _range(head, low, high, names)


def cron_field_problem(index: int, text: str) -> str | None:
    name, low, high, names = FIELDS[index]
    if all(_item(item, low, high, names) for item in text.split(",")):
        return None
    return f"The cron {name} field {text} is not valid. Use values from {low} to {high}."


def cron_problems(cron: str) -> list[tuple[int | None, str]]:
    parts = cron.split()
    if len(parts) != len(FIELDS):
        return [(None, f"The schedule needs a cron text with {len(FIELDS)} fields.")]
    found = ((index, cron_field_problem(index, text)) for index, text in enumerate(parts))
    return [(index, message) for index, message in found if message is not None]
