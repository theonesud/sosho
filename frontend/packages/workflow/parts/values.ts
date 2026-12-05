import type { JsonValue } from "../model/schema/json";
import { isJsonObject } from "../model/schema/json";
import type { Wire } from "../model/schema/workflow";
import { latestAttempt, type NodeStatus, type RunData } from "./run-state";

export const LINE_HEIGHT = 16;
export const PREVIEW_LINES = 3;
export const EXPANDED_LINES = 12;
export const TOGGLE_HEIGHT = 18;
export const PREVIEW_PAD = 8;
const CHARS_PER_LINE = 29;
const LABEL_CHARS = 14;
const TOOLTIP_CHARS = 1500;

export function valueAt(
  outputs: Readonly<Record<string, JsonValue>>,
  path: string,
): JsonValue | undefined {
  let current: JsonValue | undefined = outputs;
  for (const name of path.split(".")) {
    if (!isJsonObject(current)) return undefined;
    current = current[name];
  }
  return current;
}

export function wireValue(wire: Wire, run: RunData | undefined): JsonValue | undefined {
  const attempt = latestAttempt(run, wire.from_node);
  if (attempt?.status !== "done") return undefined;
  return valueAt(attempt.outputs, wire.from_port);
}

export function valueText(value: JsonValue): string {
  return typeof value === "string" ? value : JSON.stringify(value, null, 2);
}

export function wireLabel(value: JsonValue): string {
  const flat = (typeof value === "string" ? value : JSON.stringify(value)).replace(/\s+/g, " ");
  return flat.length <= LABEL_CHARS ? flat : `${flat.slice(0, LABEL_CHARS - 1)}…`;
}

export function tooltipText(value: JsonValue): string {
  const text = valueText(value);
  return text.length <= TOOLTIP_CHARS ? text : `${text.slice(0, TOOLTIP_CHARS)}…`;
}

export function lineCount(text: string): number {
  return text
    .split("\n")
    .reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / CHARS_PER_LINE)), 0);
}

export interface PreviewShape {
  readonly lines: number;
  readonly overflow: boolean;
  readonly height: number;
}

export function previewShape(text: string, expanded: boolean): PreviewShape {
  const total = lineCount(text);
  const overflow = total > PREVIEW_LINES;
  const shown = expanded ? Math.min(total, EXPANDED_LINES) : Math.min(total, PREVIEW_LINES);
  const height = shown * LINE_HEIGHT + PREVIEW_PAD + (overflow ? TOGGLE_HEIGHT : 0);
  return { lines: shown, overflow, height };
}

export function formatDuration(
  startedAt: string | null,
  finishedAt: string | null,
  now: number,
): string | null {
  if (startedAt === null) return null;
  const end = finishedAt === null ? now : Date.parse(finishedAt);
  const seconds = Math.max(0, (end - Date.parse(startedAt)) / 1000);
  if (seconds < 10) return `${seconds.toFixed(1)}s`;
  if (seconds < 60) return `${Math.round(seconds)}s`;
  return `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

export function formatCost(cost: number | null | undefined): string | null {
  if (cost === null || cost === undefined || cost <= 0) return null;
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(2)}`;
}

export const STATUS_LABELS: Readonly<Record<NodeStatus, string>> = {
  waiting: "Waiting",
  running: "Running",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  not_run: "Not run",
  cancelled: "Cancelled",
};
