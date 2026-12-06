export type SelectMode = "replace" | "add" | "toggle";

export interface Modifiers {
  readonly shiftKey: boolean;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
}

const hasMod = (m: Modifiers): boolean => m.ctrlKey || m.metaKey;

export function clickMode(m: Modifiers): SelectMode {
  if (hasMod(m)) return "toggle";
  return m.shiftKey ? "add" : "replace";
}

export const boxAdditive = (m: Modifiers): boolean => m.shiftKey || hasMod(m);

export function mergeSelection(
  current: readonly string[],
  picked: readonly string[],
  additive: boolean,
): readonly string[] {
  return additive ? [...new Set([...current, ...picked])] : picked;
}
