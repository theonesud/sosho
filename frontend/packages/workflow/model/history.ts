import type { Point } from "../../../shell/canvas/scene";
import type { Workflow } from "./schema/workflow";

export const HISTORY_LIMIT = 100;

export interface Snapshot {
  readonly workflow: Workflow;
  readonly positions: ReadonlyMap<string, Point>;
}

export interface History {
  readonly past: readonly Snapshot[];
  readonly future: readonly Snapshot[];
}

export const EMPTY_HISTORY: History = { past: [], future: [] };

export function pushed(history: History, before: Snapshot): History {
  return { past: [...history.past, before].slice(-HISTORY_LIMIT), future: [] };
}

export function stepBack(history: History, current: Snapshot) {
  const target = history.past.at(-1);
  if (!target) return null;
  const next: History = { past: history.past.slice(0, -1), future: [current, ...history.future] };
  return { snapshot: target, history: next };
}

export function stepForward(history: History, current: Snapshot) {
  const [target, ...rest] = history.future;
  if (!target) return null;
  const next: History = {
    past: [...history.past, current].slice(-HISTORY_LIMIT),
    future: rest,
  };
  return { snapshot: target, history: next };
}
