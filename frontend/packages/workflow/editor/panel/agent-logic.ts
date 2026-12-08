import type { Port, ValueSource } from "../../model/schema/workflow";

type Sources = Readonly<Record<string, ValueSource>>;

export interface Inserted {
  readonly text: string;
  readonly cursor: number;
}

export function insertAtCursor(text: string, start: number, end: number, name: string): Inserted {
  const from = Math.max(0, Math.min(start, end, text.length));
  const to = Math.min(text.length, Math.max(start, end));
  const token = `{${name}}`;
  return { text: `${text.slice(0, from)}${token}${text.slice(to)}`, cursor: from + token.length };
}

export function wiredNames(inputs: readonly Port[], sources: Sources): readonly string[] {
  return inputs.filter((port) => sources[port.name] === "wired").map((port) => port.name);
}

export function missingNames(inputs: readonly Port[], sources: Sources): readonly string[] {
  return inputs.filter((port) => sources[port.name] === "missing").map((port) => port.name);
}

function count(total: number, noun: string): string {
  return `${total} ${noun}${total === 1 ? "" : "s"}`;
}

export function agentAdvancedSummary(settings: {
  readonly system_prompt: string;
  readonly tools: readonly string[];
}): string {
  const parts = [
    settings.system_prompt.trim() === "" ? null : "System prompt set",
    settings.tools.length === 0 ? null : count(settings.tools.length, "tool"),
  ].filter((part): part is string => part !== null);
  return parts.length === 0 ? "Nothing set" : parts.join(", ");
}
