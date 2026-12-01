import type {
  Issue,
  OnStatus,
  QueueName,
  RetryPolicy,
  TriggerFollower,
  TriggerInfo,
  TriggerNode,
  TriggerSchedule,
} from "../api/schema";
import { formatTimestamp } from "../format-time";

export type TriggerMode = NonNullable<TriggerNode["mode"]>;

export interface TriggerSpec {
  readonly id: string;
  readonly kind: "trigger";
  readonly name?: string | null | undefined;
  readonly mode?: TriggerMode | undefined;
  readonly cron?: string | null | undefined;
  readonly cron_timezone?: string | null | undefined;
  readonly source_workflow_id?: string | null | undefined;
  readonly on_status?: OnStatus | undefined;
  readonly queue?: QueueName | null | undefined;
  readonly retry?: RetryPolicy | undefined;
  readonly timeout_seconds?: number | null | undefined;
  readonly continue_on_error?: boolean | undefined;
}
type TriggerField = "name" | "mode" | "cron" | "cron_timezone" | "source_workflow_id" | "on_status";

export const TRIGGER_MODES: readonly { readonly value: TriggerMode; readonly label: string }[] = [
  { value: "manual", label: "Manual" },
  { value: "cron", label: "Schedule" },
  { value: "webhook", label: "Webhook" },
  { value: "workflow_finished", label: "After workflow" },
];

export const STATUS_OPTIONS = [
  { value: "succeeded", label: "Succeeded" },
  { value: "failed", label: "Failed" },
  { value: "any", label: "Any" },
] as const;

const MODE_FIELDS: Readonly<Record<TriggerMode, readonly TriggerField[]>> = {
  manual: ["name", "mode"],
  cron: ["name", "mode", "cron", "cron_timezone"],
  webhook: ["name", "mode"],
  workflow_finished: ["name", "mode", "source_workflow_id", "on_status"],
};

const SAMPLES: Readonly<Record<TriggerMode, string>> = {
  manual: "{}",
  cron: "{}",
  webhook: '{"example": "body"}',
  workflow_finished: '{"source_run_id": "test", "status": "succeeded", "output": {}}',
};

const modeLabel = (mode: TriggerMode): string =>
  TRIGGER_MODES.find((entry) => entry.value === mode)?.label ?? mode;

export const defaultName = modeLabel;

export const triggerMode = (node: TriggerSpec): TriggerMode => node.mode ?? "manual";

export function triggerLabel(node: TriggerSpec): string {
  const name = node.name?.trim();
  return name ? name : defaultName(triggerMode(node));
}

export function browserZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone;
}

export const sampleInput = (mode: TriggerMode): string => SAMPLES[mode];

export function isSampleInput(text: string): boolean {
  const trimmed = text.trim();
  return trimmed === "" || Object.values(SAMPLES).includes(trimmed);
}

function isDefaultName(name: string | null | undefined): boolean {
  const trimmed = name?.trim() ?? "";
  return trimmed === "" || TRIGGER_MODES.some((entry) => entry.label === trimmed);
}

function triggerFields(mode: TriggerMode): readonly TriggerField[] {
  return MODE_FIELDS[mode];
}

function carried(node: TriggerSpec) {
  return {
    ...(node.queue !== undefined ? { queue: node.queue } : {}),
    ...(node.retry !== undefined ? { retry: node.retry } : {}),
    ...(node.timeout_seconds !== undefined ? { timeout_seconds: node.timeout_seconds } : {}),
    ...(node.continue_on_error !== undefined ? { continue_on_error: node.continue_on_error } : {}),
  };
}

function base(node: TriggerSpec, mode: TriggerMode, name: string | null | undefined): TriggerSpec {
  const named = name ? { name } : {};
  return { id: node.id, kind: "trigger", ...named, ...carried(node), mode };
}

export function switchMode(node: TriggerSpec, mode: TriggerMode): TriggerSpec {
  const name = isDefaultName(node.name) ? defaultName(mode) : node.name;
  const next = base(node, mode, name);
  if (mode === "cron") {
    return {
      ...next,
      ...(node.cron ? { cron: node.cron } : {}),
      cron_timezone: node.cron_timezone || browserZone(),
    };
  }
  if (mode === "workflow_finished") {
    return {
      ...next,
      ...(node.source_workflow_id ? { source_workflow_id: node.source_workflow_id } : {}),
      ...(node.on_status ? { on_status: node.on_status } : {}),
    };
  }
  return next;
}

export function toTrigger(spec: TriggerSpec): TriggerNode {
  const named = spec.name ? { name: spec.name } : {};
  const common = { id: spec.id, kind: "trigger" as const, ...named, ...carried(spec) };
  switch (triggerMode(spec)) {
    case "cron":
      return {
        ...common,
        mode: "cron",
        cron: spec.cron ?? "",
        ...(spec.cron_timezone ? { cron_timezone: spec.cron_timezone } : {}),
      };
    case "workflow_finished":
      return {
        ...common,
        mode: "workflow_finished",
        source_workflow_id: spec.source_workflow_id ?? "",
        ...(spec.on_status ? { on_status: spec.on_status } : {}),
      };
    case "webhook":
      return { ...common, mode: "webhook" };
    case "manual":
      return { ...common, mode: "manual" };
  }
}

export function normalizeTrigger(node: TriggerSpec): TriggerNode {
  return toTrigger(switchMode(node, triggerMode(node)));
}

export function renameTrigger(node: TriggerSpec, name: string): TriggerSpec {
  const { name: _old, ...rest } = node;
  return name.trim() === "" ? rest : { ...rest, name };
}

type TriggerValue = string | null | undefined;

export function setTriggerField(
  node: TriggerSpec,
  key: "cron" | "cron_timezone" | "source_workflow_id",
  value: TriggerValue,
): TriggerSpec {
  const { [key]: _old, ...rest } = node;
  return value ? { ...rest, [key]: value } : rest;
}

type FieldErrors = Partial<Record<TriggerField, string>>;

export function requiredErrors(node: TriggerSpec): FieldErrors {
  const mode = triggerMode(node);
  if (mode === "cron") {
    const value = node.cron ?? "";
    if (cronFromEngine(value).text === "") return { cron: "Enter a cron expression." };
    if (cronFieldCount(value) !== 6) {
      return { cron: "A cron expression needs 5 fields: minute, hour, day, month, weekday." };
    }
  }
  if (mode === "workflow_finished" && !node.source_workflow_id) {
    return { source_workflow_id: "Choose the workflow to follow." };
  }
  return {};
}

const FIELD_SET: ReadonlySet<string> = new Set<TriggerField>([
  "name",
  "mode",
  "cron",
  "cron_timezone",
  "source_workflow_id",
  "on_status",
]);

const CODE_FIELDS: Readonly<Record<string, TriggerField>> = {
  bad_cron: "cron",
  bad_timezone: "cron_timezone",
  finished_self: "source_workflow_id",
  trigger_cycle: "source_workflow_id",
};

function isField(value: string): value is TriggerField {
  return FIELD_SET.has(value);
}

export function fieldOfIssue(issue: Issue): TriggerField | null {
  if (issue.field && isField(issue.field)) return issue.field;
  const byCode = CODE_FIELDS[issue.code];
  if (byCode !== undefined) return byCode;
  if (/source_workflow_id/.test(issue.message)) return "source_workflow_id";
  if (/cron string/.test(issue.message)) return "cron";
  return null;
}

function cleanMessage(message: string): string {
  const plain = message.replace(/^Value error, /, "");
  return plain.charAt(0).toUpperCase() + plain.slice(1);
}

interface TriggerIssueView {
  readonly fields: FieldErrors;
  readonly general: readonly string[];
}

export function triggerIssueView(node: TriggerSpec, issues: readonly Issue[]): TriggerIssueView {
  const visible = triggerFields(triggerMode(node));
  const fields: Record<string, string> = { ...requiredErrors(node) };
  const general: string[] = [];
  for (const issue of issues) {
    const field = fieldOfIssue(issue);
    const clean = cleanMessage(issue.message);
    const message = field === "cron" ? cronIssueMessage(node.cron ?? "", clean) : clean;
    if (field === null) {
      if (!general.includes(message)) general.push(message);
    } else if (!visible.includes(field)) {
    } else if (fields[field] === undefined) {
      fields[field] = message;
    }
  }
  return { fields, general };
}

export function triggerMessages(node: TriggerSpec, issues: readonly Issue[]): readonly string[] {
  const view = triggerIssueView(node, issues);
  return [...Object.values(view.fields), ...view.general];
}

export function statusPhrase(onStatus: string): string {
  return onStatus === "any" ? "finishes" : onStatus;
}

export function formatNextFire(iso: string, timezone: string | null): string | null {
  if (Number.isNaN(new Date(iso).getTime())) return null;
  try {
    return formatTimestamp(iso, timezone ?? "UTC", true);
  } catch {
    return null;
  }
}

export function maskToken(token: string): string {
  return `${"•".repeat(8)}${token.slice(-4)}`;
}

export function curlCommand(url: string, token: string): string {
  return `curl -X POST ${url} -H 'X-Sosho-Token: ${token}' -H 'Content-Type: application/json' -d '{"example":"body"}'`;
}

interface CronText {
  readonly text: string;
  readonly seconds: boolean;
}

const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const WEEKDAY_NAMES = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

function fieldsOf(value: string): readonly string[] {
  return value.split(/\s+/).filter((part) => part !== "");
}

export function cronFromEngine(value: string): CronText {
  const parts = fieldsOf(value);
  if (parts.length === 6 && parts[0] === "0")
    return { text: parts.slice(1).join(" "), seconds: false };
  return { text: parts.join(" "), seconds: parts.length === 6 };
}

export function cronToEngine(text: string): string {
  const parts = fieldsOf(text);
  return parts.length === 5 ? `0 ${parts.join(" ")}` : parts.join(" ");
}

function cronFieldCount(engineValue: string): number {
  return fieldsOf(engineValue).length;
}

const isNumber = (part: string): boolean => /^\d+$/.test(part);
const inRange = (part: string, max: number): boolean => isNumber(part) && Number(part) <= max;
const pad = (part: string): string => part.padStart(2, "0");

function weekdayName(part: string): string | null {
  const lower = part.toLowerCase();
  const byName = WEEKDAY_NAMES.indexOf(lower);
  if (byName >= 0) return WEEKDAYS[byName] ?? null;
  if (!isNumber(part)) return null;
  return WEEKDAYS[Number(part) % 7] ?? null;
}

function dayClause(day: string, month: string, weekday: string): string | null {
  if (day === "*" && month === "*" && weekday === "*") return "every day";
  if (day === "*" && month === "*" && weekday === "1-5") return "on weekdays";
  if (day === "*" && month === "*" && weekday === "0,6") return "on weekends";
  const name = day === "*" && month === "*" ? weekdayName(weekday) : null;
  if (name !== null) return `on ${name}`;
  if (isNumber(day) && month === "*" && weekday === "*") return `on day ${day} of every month`;
  return null;
}

function stepOf(part: string): string | null {
  const match = /^\*\/(\d+)$/.exec(part);
  return match?.[1] ?? null;
}

function describeFields(parts: readonly string[]): string | null {
  const [minute = "", hour = "", day = "", month = "", weekday = ""] = parts;
  const rest = [hour, day, month, weekday];
  if (minute === "*" && rest.every((part) => part === "*")) return "Every minute";
  const minuteStep = stepOf(minute);
  if (minuteStep !== null && rest.every((part) => part === "*"))
    return `Every ${minuteStep} minutes`;
  if (isNumber(minute) && rest.every((part) => part === "*"))
    return `Every hour at minute ${minute}`;
  const hourStep = stepOf(hour);
  if (isNumber(minute) && hourStep !== null && [day, month, weekday].every((p) => p === "*")) {
    return `Every ${hourStep} hours at minute ${minute}`;
  }
  if (!inRange(minute, 59) || !inRange(hour, 23)) return null;
  const clause = dayClause(day, month, weekday);
  return clause === null ? null : `At ${pad(hour)}:${pad(minute)} ${clause}`;
}

function describeCron(text: string): string | null {
  const parts = fieldsOf(text);
  return parts.length === 5 ? describeFields(parts) : null;
}

export function cronPreview(text: string, zone: string): string | null {
  const trimmed = fieldsOf(text).join(" ");
  if (trimmed === "") return null;
  return `${describeCron(trimmed) ?? trimmed} (time zone ${zone})`;
}

const CRON_LIMITS: readonly (readonly [string, number, number])[] = [
  ["Minute", 0, 59],
  ["Hour", 0, 23],
  ["Day", 1, 31],
  ["Month", 1, 12],
  ["Weekday", 0, 7],
];

function badCronField(parts: readonly string[]): string | null {
  for (const [index, [name, min, max]] of CRON_LIMITS.entries()) {
    const part = parts[index] ?? "";
    if (isNumber(part) && (Number(part) < min || Number(part) > max)) {
      return `${name} must be ${min} to ${max}`;
    }
  }
  return null;
}

export function cronIssueMessage(engineValue: string, message: string): string {
  const five = cronFromEngine(engineValue);
  const parts = fieldsOf(five.text);
  const local = !five.seconds && parts.length === 5 ? badCronField(parts) : null;
  if (local !== null) return local;
  const engine = fieldsOf(engineValue).join(" ");
  return five.seconds || engine === "" ? message : message.replace(engine, five.text);
}

const TYPEAHEAD_MS = 500;

const normalize = (text: string): string => text.toLowerCase().replaceAll(" ", "_");

function segmentStarts(zone: string): readonly string[] {
  const parts = zone.split("/");
  return parts.map((_, index) => normalize(parts.slice(index).join("/")));
}

export function matchZone(zones: readonly string[], typed: string): number {
  const query = normalize(typed);
  if (query === "") return -1;
  const whole = zones.findIndex((zone) => normalize(zone).startsWith(query));
  if (whole >= 0) return whole;
  return zones.findIndex((zone) => segmentStarts(zone).some((tail) => tail.startsWith(query)));
}

interface TypeaheadBuffer {
  readonly push: (key: string) => string;
  readonly text: () => string;
  readonly clear: () => void;
}

export const triggerLoadMessage = (error: Error | null): string | null =>
  error === null ? null : `The trigger details did not load: ${error.message}`;

interface ZoneKey {
  readonly key: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
}

interface ZoneHit {
  readonly handled: boolean;
  readonly zone: string | null;
}

export function zoneTypeahead(
  zones: readonly string[],
  buffer: TypeaheadBuffer,
  input: ZoneKey,
): ZoneHit {
  const { key } = input;
  if (key.length !== 1 || input.ctrlKey || input.metaKey || input.altKey) {
    return { handled: false, zone: null };
  }
  if (key === " " && buffer.text() === "") return { handled: false, zone: null };
  const at = matchZone(zones, buffer.push(key));
  return { handled: true, zone: zones[at] ?? null };
}

export function createTypeaheadBuffer(wait: number = TYPEAHEAD_MS): TypeaheadBuffer {
  let text = "";
  let handle: ReturnType<typeof setTimeout> | null = null;
  const clear = () => {
    text = "";
    if (handle !== null) clearTimeout(handle);
    handle = null;
  };
  return {
    push(key) {
      if (handle !== null) clearTimeout(handle);
      text += key;
      handle = setTimeout(clear, wait);
      return text;
    },
    text: () => text,
    clear,
  };
}

type TriggerStatus<T> =
  | { readonly kind: "unsaved" }
  | { readonly kind: "saved"; readonly entry: T };

export function scheduleStatus(
  spec: TriggerSpec,
  info: TriggerInfo,
): TriggerStatus<TriggerSchedule> {
  const entry = info.schedules.find((item) => item.node_id === spec.id);
  const same =
    entry !== undefined &&
    entry.cron === (spec.cron ?? "") &&
    entry.timezone === (spec.cron_timezone ?? null);
  return same ? { kind: "saved", entry } : { kind: "unsaved" };
}

export function followerStatus(
  spec: TriggerSpec,
  info: TriggerInfo,
): TriggerStatus<TriggerFollower> {
  const entry = info.followers.find((item) => item.node_id === spec.id);
  const same =
    entry !== undefined &&
    entry.source_workflow_id === (spec.source_workflow_id ?? "") &&
    entry.on_status === (spec.on_status ?? "succeeded");
  return same ? { kind: "saved", entry } : { kind: "unsaved" };
}
