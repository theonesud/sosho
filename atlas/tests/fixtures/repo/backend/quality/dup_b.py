from backend.quality.dup_a import classify, tally


def tally_copy(orders: list[dict[str, int]]) -> dict[str, int]:
    totals: dict[str, int] = {}
    for order in orders:
        key = str(order["kind"])
        amount = int(order["amount"])
        if key in totals:
            totals[key] = totals[key] + amount
        else:
            totals[key] = amount
    totals["count"] = len(orders)
    totals["sum"] = sum(totals.values())
    return totals


def combine(orders: list[dict[str, int]]) -> str:
    return classify(len(tally(orders)), len(tally_copy(orders)), 0, 0, 0)
