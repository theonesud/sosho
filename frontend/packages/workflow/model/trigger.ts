import type { Port, StartMethod } from "./schema/workflow";

export type ScheduleMethod = Extract<StartMethod, { readonly kind: "schedule" }>;
export type WebhookMethod = Extract<StartMethod, { readonly kind: "webhook" }>;
export type Every = ScheduleMethod["every"];

export const HOOK_PREFIX = "/api/workflow/hooks/";

export const EVERY_OPTIONS: readonly { readonly value: Every; readonly label: string }[] = [
  { value: "hour", label: "Every hour" },
  { value: "day", label: "Every day" },
  { value: "weekday", label: "Every weekday" },
  { value: "week", label: "Every week" },
  { value: "cron", label: "Custom cron" },
];

export const WEEKDAYS: readonly string[] = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function hookPath(workflowId: string, method: WebhookMethod): string {
  return method.path === "" ? workflowId : method.path;
}

export function webhookUrl(origin: string, workflowId: string, method: WebhookMethod): string {
  return `${origin}${HOOK_PREFIX}${encodeURIComponent(hookPath(workflowId, method))}`;
}

export function localTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

export function newSchedule(timezone: string): ScheduleMethod {
  return {
    kind: "schedule",
    every: "day",
    at: "09:00",
    minute: 0,
    weekday: 1,
    cron: "",
    timezone,
  };
}

export function startMethodFor(kind: StartMethod["kind"], timezone: string): StartMethod {
  if (kind === "webhook") return { kind, path: "" };
  if (kind === "schedule") return newSchedule(timezone);
  return { kind };
}

export function validTime(text: string): boolean {
  return TIME.test(text);
}

export function withTime(method: ScheduleMethod, text: string): ScheduleMethod {
  return validTime(text) ? { ...method, at: text } : method;
}

export function withMinute(method: ScheduleMethod, minute: number | null): ScheduleMethod {
  if (minute === null || !Number.isInteger(minute)) return method;
  return { ...method, minute: Math.min(59, Math.max(0, minute)) };
}

export function withWeekday(method: ScheduleMethod, text: string): ScheduleMethod {
  const weekday = Number(text);
  return Number.isInteger(weekday) && weekday >= 0 && weekday <= 6
    ? { ...method, weekday }
    : method;
}

export function withEvery(method: ScheduleMethod, every: Every): ScheduleMethod {
  return { ...method, every };
}

function two(value: number): string {
  return String(value).padStart(2, "0");
}

export function scheduleSummary(method: ScheduleMethod): string {
  const zone = method.timezone;
  switch (method.every) {
    case "hour":
      return `Every hour at minute ${two(method.minute)}, ${zone}`;
    case "day":
      return `Every day at ${method.at}, ${zone}`;
    case "weekday":
      return `Every weekday at ${method.at}, ${zone}`;
    case "week":
      return `Every ${WEEKDAYS[method.weekday] ?? "week"} at ${method.at}, ${zone}`;
    case "cron":
      return method.cron.trim() === ""
        ? `No cron text yet, ${zone}`
        : `Cron ${method.cron.trim()}, ${zone}`;
  }
}

export function timeZoneOptions(
  current: string,
  listed: readonly string[],
): readonly { readonly value: string; readonly label: string }[] {
  const names = new Set(["UTC", ...listed, current]);
  return [...names].sort().map((name) => ({ value: name, label: name }));
}

export function listedTimeZones(): readonly string[] {
  return Intl.supportedValuesOf("timeZone");
}

export type InputState = "default" | "missing";

export function scheduledState(port: Port): InputState {
  return port.default === null ? "missing" : "default";
}
