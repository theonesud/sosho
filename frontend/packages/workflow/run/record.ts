import type { JsonValue } from "../model/schema/json";
import type { StartMethod } from "../model/schema/workflow";
import { valueText } from "../parts/values";

const PLACEHOLDER = /\{([A-Za-z_][A-Za-z0-9_]*)\}/g;

export function fillTemplate(
  template: string,
  inputs: Readonly<Record<string, JsonValue>>,
): string {
  return template.replace(PLACEHOLDER, (whole, name: string) => {
    const value = inputs[name];
    return value === undefined ? whole : valueText(value);
  });
}

export function renderPrompt(
  template: string,
  inputs: Readonly<Record<string, JsonValue>>,
): string {
  const used = new Set<string>();
  const filled = template.replace(PLACEHOLDER, (whole, name: string) => {
    const value = inputs[name];
    if (value === undefined) return whole;
    used.add(name);
    return valueText(value);
  });
  for (const match of template.matchAll(PLACEHOLDER)) used.add(match[1] ?? "");
  const extra = Object.entries(inputs)
    .filter(([name]) => !used.has(name))
    .map(([name, value]) => `${name}\n${valueText(value)}`);
  const text = filled.trim();
  return extra.length === 0 ? text : `${text}\n\n${extra.join("\n\n")}`;
}

export function triggerText(method: StartMethod): string {
  if (method.kind === "schedule") return "Schedule";
  if (method.kind === "webhook") return "Webhook";
  return "Manual";
}

export type HumanOutcome = "waiting" | "answered" | "rejected" | "none";

export function humanOutcome(
  status: string,
  stopCode: string | null,
  hasRequest: boolean,
): HumanOutcome {
  if (hasRequest || status === "waiting") return "waiting";
  if (status === "done") return "answered";
  if (stopCode === "rejected" && (status === "stopped" || status === "failed")) return "rejected";
  return "none";
}

export const LONG_VALUE = 160;

export function isLong(text: string): boolean {
  return text.length > LONG_VALUE || text.split("\n").length > 4;
}
