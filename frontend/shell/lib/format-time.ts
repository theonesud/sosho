const MISSING = "-";

interface Parts {
  readonly hour: string;
  readonly minute: string;
  readonly period: string;
  readonly day: string;
  readonly month: string;
  readonly zone: string;
}

function partsOf(date: Date, timeZone: string | undefined, withZone: boolean): Parts {
  const found = new Map<string, string>();
  const format = new Intl.DateTimeFormat("en-US", {
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
    day: "numeric",
    month: "short",
    ...(timeZone === undefined ? {} : { timeZone }),
    ...(withZone ? { timeZoneName: "short" as const } : {}),
  });
  for (const part of format.formatToParts(date)) found.set(part.type, part.value);
  return {
    hour: found.get("hour") ?? "",
    minute: found.get("minute") ?? "",
    period: (found.get("dayPeriod") ?? "").toLowerCase(),
    day: found.get("day") ?? "",
    month: found.get("month") ?? "",
    zone: found.get("timeZoneName") ?? "",
  };
}

export function formatTimestamp(
  value: number | string | null,
  timeZone?: string,
  withZone = false,
): string {
  if (value === null) return MISSING;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return MISSING;
  const p = partsOf(date, timeZone, withZone);
  const text = `${p.hour}:${p.minute}${p.period} ${p.day} ${p.month}`;
  return withZone ? `${text} ${p.zone}` : text;
}
