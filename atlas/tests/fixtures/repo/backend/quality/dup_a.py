def helper(value: int) -> int:
    return value + 1


def tally(orders: list[dict[str, int]]) -> dict[str, int]:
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


def classify(a: int, b: int, c: int, d: int, e: int) -> str:
    if a > 0:
        if b > 0:
            for item in range(c):
                while d > item:
                    if e > c and a > b:
                        return "deep"
                    d -= 1
                if item == a or b > item:
                    return "match"
        elif b < 0:
            return "negative"
    elif a < 0:
        return "below"
    return "high" if c > e else "low"
