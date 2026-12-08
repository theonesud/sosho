from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from backend.packages.workflow.domain.nodes import ScheduleMethod


def schedule_cron(method: ScheduleMethod) -> tuple[str, str]:
    return _cron_text(method), method.timezone


def _cron_text(method: ScheduleMethod) -> str:
    hour, _, minute = method.at.partition(":")
    clock = f"{int(minute)} {int(hour)}"
    match method.every:
        case "hour":
            return f"{method.minute} * * * *"
        case "day":
            return f"{clock} * * *"
        case "weekday":
            return f"{clock} * * 1-5"
        case "week":
            return f"{clock} * * {method.weekday}"
        case "cron":
            return method.cron.strip()


def zone_named(name: str) -> ZoneInfo | None:
    try:
        return ZoneInfo(name)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return None
