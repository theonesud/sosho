from croniter import croniter

CRON_FIELDS = 5


def cron_problem(cron: str) -> str | None:
    if len(cron.split()) != CRON_FIELDS:
        return f"The schedule needs a cron text with {CRON_FIELDS} fields."
    if croniter.is_valid(cron):
        return None
    return f"The cron text {cron} is not valid."
