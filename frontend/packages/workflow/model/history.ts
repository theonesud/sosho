import type { Point } from "../../../shell/canvas/scene";
import type { Workflow } from "./schema/workflow";
import { wireKey } from "./workflow-ops";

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

function differing(left: ReadonlyMap<string, string>, right: ReadonlyMap<string, string>) {
  const ids = new Set([...left.keys(), ...right.keys()]);
  return [...ids].filter((id) => left.get(id) !== right.get(id));
}

export function changedNodeIds(before: Workflow, after: Workflow): readonly string[] {
  const nodes = (workflow: Workflow) =>
    new Map(workflow.nodes.map((node) => [node.id, JSON.stringify(node)]));
  const wires = (workflow: Workflow) =>
    new Map(workflow.wires.map((wire) => [wireKey(wire), JSON.stringify(wire)]));
  const ends = [...before.wires, ...after.wires].filter((wire) =>
    differing(wires(before), wires(after)).includes(wireKey(wire)),
  );
  const ids = [
    ...differing(nodes(before), nodes(after)),
    ...ends.flatMap((wire) => [wire.from_node, wire.to_node]),
  ];
  return [...new Set(ids)];
}
