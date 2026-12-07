import type { Point, Rect } from "../../../shell/canvas/scene";
import { duplicateIn, type Pasted, pasteInto, type Where } from "../model/clipboard";
import type { Resolver } from "../model/derive/derive";
import {
  changedNodeIds,
  EMPTY_HISTORY,
  type History,
  pushed,
  type Snapshot,
  stepBack,
  stepForward,
} from "../model/history";
import { withoutNodeProblems } from "../model/problems";
import type {
  NodeUpdate,
  Problem,
  SaveResponse,
  Wire,
  Workflow,
  WorkflowNode,
} from "../model/schema/workflow";
import {
  addWire,
  patchNode,
  removeNode,
  removeWire,
  syncPorts,
  wireKey,
} from "../model/workflow-ops";
import { nudgePoints } from "../scene/placement";
import { keepNodes, NO_OVERRIDES, type Overrides, samePositions } from "../scene/positions";

export type Selection =
  | { readonly kind: "none" }
  | { readonly kind: "node"; readonly id: string }
  | { readonly kind: "nodes"; readonly ids: readonly string[] }
  | { readonly kind: "wire"; readonly id: string };

export type SaveStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "conflict" }
  | { readonly kind: "failed"; readonly message: string };

export interface EditorState extends History {
  readonly workflow: Workflow;
  readonly positions: Overrides;
  readonly baseVersion: number;
  readonly openedVersion: number;
  readonly loadId: number;
  readonly tidyId: number;
  readonly coalesce: string | null;
  readonly savedJson: string;
  readonly selection: Selection;
  readonly problems: readonly Problem[];
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly open: ReadonlyMap<string, ReadonlySet<string>>;
  readonly status: SaveStatus;
  readonly resolver: Resolver;
}

export type EditorAction =
  | { readonly type: "resolver"; readonly resolver: Resolver }
  | {
      readonly type: "patch";
      readonly nodeId: string;
      readonly change: (node: WorkflowNode) => WorkflowNode;
    }
  | {
      readonly type: "add-node";
      readonly node: WorkflowNode;
      readonly at?: Point;
      readonly avoid?: readonly Rect[];
    }
  | { readonly type: "wire"; readonly wire: Wire }
  | {
      readonly type: "reconnect";
      readonly from: Wire;
      readonly to: Wire | null;
    }
  | { readonly type: "delete-selection" }
  | { readonly type: "move"; readonly positions: Overrides }
  | { readonly type: "move-commit"; readonly from: Overrides }
  | { readonly type: "tidy" }
  | { readonly type: "select"; readonly selection: Selection }
  | { readonly type: "toggle-node"; readonly id: string }
  | { readonly type: "select-nodes"; readonly ids: readonly string[] }
  | { readonly type: "select-all" }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | {
      readonly type: "paste";
      readonly text: string;
      readonly newId: () => string;
      readonly at?: Point;
      readonly avoid?: readonly Rect[];
    }
  | {
      readonly type: "duplicate";
      readonly newId: () => string;
      readonly where?: Where;
      readonly at?: Point;
      readonly avoid?: readonly Rect[];
    }
  | {
      readonly type: "load";
      readonly workflow: Workflow;
      readonly baseVersion: number;
      readonly openedVersion: number;
    }
  | {
      readonly type: "toggle-open";
      readonly nodeId: string;
      readonly path: string;
    }
  | { readonly type: "saving" }
  | {
      readonly type: "saved";
      readonly response: SaveResponse;
      readonly workflow: Workflow;
    }
  | {
      readonly type: "refused";
      readonly problems: readonly Problem[];
      readonly message: string;
    }
  | { readonly type: "conflict" }
  | { readonly type: "failed"; readonly message: string };

export const NO_RESOLVER: Resolver = { fn: () => null, workflow: () => null };

export function workflowJson(workflow: Workflow): string {
  return JSON.stringify(workflow);
}

export function initialState(
  workflow: Workflow,
  baseVersion: number,
  resolver: Resolver,
  openedVersion: number = baseVersion,
): EditorState {
  return {
    ...EMPTY_HISTORY,
    workflow,
    positions: NO_OVERRIDES,
    baseVersion,
    openedVersion,
    loadId: 0,
    tidyId: 0,
    coalesce: null,
    savedJson: workflowJson(workflow),
    selection: { kind: "none" },
    problems: [],
    updates: {},
    open: new Map(),
    status: { kind: "idle" },
    resolver,
  };
}

export function isDirty(state: EditorState): boolean {
  return workflowJson(state.workflow) !== state.savedJson;
}

function snapshotOf(state: EditorState): Snapshot {
  return { workflow: state.workflow, positions: state.positions };
}

function movedCommit(state: EditorState, from: Overrides): EditorState {
  if (samePositions(from, state.positions)) return state;
  const before = { workflow: state.workflow, positions: from };
  return { ...state, ...pushed(state, before), coalesce: null };
}

function edited(
  state: EditorState,
  workflow: Workflow,
  nodeIds: readonly string[],
  coalesce: string | null = null,
): EditorState {
  const synced = syncPorts(workflow, state.resolver);
  if (workflowJson(synced) === workflowJson(state.workflow)) return state;
  const problems = nodeIds.reduce(withoutNodeProblems, state.problems);
  const merge = coalesce !== null && state.coalesce === coalesce;
  const history = merge ? { past: state.past, future: [] } : pushed(state, snapshotOf(state));
  const positions = keepNodes(state.positions, new Set(synced.nodes.map((node) => node.id)));
  return {
    ...state,
    ...history,
    coalesce,
    workflow: synced,
    positions,
    problems,
    status: { kind: "idle" },
  };
}

function withSelection(state: EditorState, ids: readonly string[]): EditorState {
  const [only, second] = ids;
  if (only === undefined) return { ...state, selection: { kind: "none" } };
  if (second === undefined) return { ...state, selection: { kind: "node", id: only } };
  return { ...state, selection: { kind: "nodes", ids } };
}

export function selectedIds(selection: Selection): readonly string[] {
  if (selection.kind === "node") return [selection.id];
  return selection.kind === "nodes" ? selection.ids : [];
}

function toggledNode(state: EditorState, id: string): EditorState {
  const ids = selectedIds(state.selection);
  return withSelection(state, ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
}

function travel(state: EditorState, step: typeof stepBack): EditorState {
  const moved = step(state, snapshotOf(state));
  if (!moved) return state;
  const workflow = syncPorts(moved.snapshot.workflow, state.resolver);
  const changed = changedNodeIds(state.workflow, workflow);
  const alive = new Set(workflow.nodes.map((node) => node.id));
  const base = {
    ...state,
    ...moved.history,
    coalesce: null,
    workflow,
    positions: moved.snapshot.positions,
    problems: changed.reduce(withoutNodeProblems, state.problems),
    status: { kind: "idle" } as const,
  };
  const ids = selectedIds(state.selection).filter((id) => alive.has(id));
  return state.selection.kind === "wire"
    ? { ...base, selection: { kind: "none" } }
    : withSelection(base, ids);
}

function pastedState(
  state: EditorState,
  pasted: Pasted | null,
  avoid: readonly Rect[] = [],
): EditorState {
  if (!pasted) return state;
  const next = edited(state, pasted.workflow, []);
  const positions = new Map(next.positions);
  for (const [id, at] of nudgePoints(avoid, pasted.positions)) positions.set(id, at);
  return withSelection({ ...next, positions }, pasted.ids);
}

function toggled(state: EditorState, nodeId: string, path: string): EditorState {
  const current = new Set(state.open.get(nodeId) ?? []);
  if (current.has(path)) current.delete(path);
  else current.add(path);
  return { ...state, open: new Map(state.open).set(nodeId, current) };
}

function deleted(state: EditorState): EditorState {
  const { selection } = state;
  const base = { ...state, selection: { kind: "none" } as const };
  const doomed = selectedIds(selection);
  if (doomed.length > 0) {
    const ends = state.workflow.wires.flatMap((w) => [w.from_node, w.to_node]);
    const workflow = doomed.reduce(removeNode, state.workflow);
    return edited(base, workflow, [...ends, ...doomed]);
  }
  if (selection.kind === "wire") {
    const wire = state.workflow.wires.find((w) => wireKey(w) === selection.id);
    const ends = wire ? [wire.from_node, wire.to_node] : [];
    return edited(base, removeWire(state.workflow, selection.id), ends);
  }
  return state;
}

function reconnected(state: EditorState, old: Wire, next: Wire | null): EditorState {
  const oldId = wireKey(old);
  if (next && (next.from_node === next.to_node || wireKey(next) === oldId)) return state;
  const removed = removeWire(state.workflow, oldId);
  const workflow = next ? addWire(removed, next) : removed;
  const ends = [old.from_node, old.to_node, ...(next ? [next.to_node] : [])];
  const changed = edited(state, workflow, ends);
  if (changed === state || state.selection.kind !== "wire" || state.selection.id !== oldId) {
    return changed;
  }
  const selection = next ? { kind: "wire" as const, id: wireKey(next) } : { kind: "none" as const };
  return { ...changed, selection };
}

export function reduce(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "resolver":
      return {
        ...state,
        resolver: action.resolver,
        workflow: syncPorts(state.workflow, action.resolver),
      };
    case "patch":
      return edited(
        state,
        patchNode(state.workflow, action.nodeId, action.change),
        [action.nodeId],
        `patch:${action.nodeId}`,
      );
    case "add-node": {
      const added = edited(
        state,
        { ...state.workflow, nodes: [...state.workflow.nodes, action.node] },
        [],
      );
      const at = action.at
        ? nudgePoints(action.avoid ?? [], new Map([[action.node.id, action.at]])).get(
            action.node.id,
          )
        : undefined;
      const positions = at ? new Map(added.positions).set(action.node.id, at) : added.positions;
      return {
        ...added,
        positions,
        selection: { kind: "node", id: action.node.id },
      };
    }
    case "wire":
      return edited(state, addWire(state.workflow, action.wire), [
        action.wire.from_node,
        action.wire.to_node,
      ]);
    case "reconnect":
      return reconnected(state, action.from, action.to);
    case "delete-selection":
      return deleted(state);
    case "move":
      return { ...state, positions: action.positions };
    case "move-commit":
      return movedCommit(state, action.from);
    case "tidy": {
      const next = { ...state, tidyId: state.tidyId + 1 };
      return state.positions.size === 0
        ? next
        : movedCommit({ ...next, positions: NO_OVERRIDES }, state.positions);
    }
    case "select":
      return { ...state, selection: action.selection };
    case "toggle-node":
      return toggledNode(state, action.id);
    case "select-nodes":
      return withSelection(state, action.ids);
    case "select-all":
      return withSelection(
        state,
        state.workflow.nodes.map((node) => node.id),
      );
    case "undo":
      return travel(state, stepBack);
    case "redo":
      return travel(state, stepForward);
    case "paste":
      return pastedState(
        state,
        pasteInto(state.workflow, action.text, action.newId, action.at),
        action.avoid,
      );
    case "duplicate":
      return pastedState(
        state,
        duplicateIn(
          state.workflow,
          selectedIds(state.selection),
          action.newId,
          action.where,
          action.at,
        ),
        action.avoid,
      );
    case "load":
      return {
        ...initialState(action.workflow, action.baseVersion, state.resolver, action.openedVersion),
        loadId: state.loadId + 1,
        open: state.open,
      };
    case "toggle-open":
      return toggled(state, action.nodeId, action.path);
    case "saving":
      return { ...state, status: { kind: "saving" } };
    case "saved":
      return {
        ...state,
        baseVersion: action.response.version,
        openedVersion: action.response.version,
        savedJson: workflowJson(action.workflow),
        problems: [],
        updates: action.response.updates,
        status: { kind: "idle" },
      };
    case "refused":
      return {
        ...state,
        problems: action.problems,
        status: { kind: "failed", message: action.message },
      };
    case "conflict":
      return { ...state, status: { kind: "conflict" } };
    case "failed":
      return { ...state, status: { kind: "failed", message: action.message } };
  }
}
