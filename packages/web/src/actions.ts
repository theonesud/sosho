import type { HumanAction } from "./api/schema";

const DEFAULT_ACTIONS: readonly HumanAction[] = ["approve", "reject"];

export function actionsOf(actions: unknown): readonly string[] {
  if (!Array.isArray(actions)) return DEFAULT_ACTIONS;
  return actions.filter((entry): entry is string => typeof entry === "string");
}

export function fixedDefault(actions: unknown, current: string): string | undefined {
  const names = actionsOf(actions);
  const [first] = names;
  return names.includes(current) ? undefined : first;
}
