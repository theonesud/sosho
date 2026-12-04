import type { FlowNode, NodeUpdate, Problem, SaveResponse, Wire, Workflow } from "../api/schema";
import type { Resolver } from "../derive/derive";
import { withoutNodeProblems } from "../problems/marks";
import { addWire, patchNode, removeNode, removeWire, syncPorts, wireKey } from "./workflow-ops";

export type Selection =
  | { readonly kind: "none" }
  | { readonly kind: "node"; readonly id: string }
  | { readonly kind: "wire"; readonly id: string };

export type SaveStatus =
  | { readonly kind: "idle" }
  | { readonly kind: "saving" }
  | { readonly kind: "conflict" }
  | { readonly kind: "failed"; readonly message: string };

export interface EditorState {
  readonly workflow: Workflow;
  readonly baseVersion: number;
  readonly savedJson: string;
  readonly selection: Selection;
  readonly problems: readonly Problem[];
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly open: ReadonlyMap<string, ReadonlySet<string>>;
  readonly basedOn: Readonly<Record<string, string>>;
  readonly status: SaveStatus;
  readonly resolver: Resolver;
}

export type EditorAction =
  | { readonly type: "resolver"; readonly resolver: Resolver }
  | {
      readonly type: "patch";
      readonly nodeId: string;
      readonly change: (node: FlowNode) => FlowNode;
    }
  | { readonly type: "add-node"; readonly node: FlowNode }
  | { readonly type: "wire"; readonly wire: Wire }
  | { readonly type: "delete-selection" }
  | { readonly type: "select"; readonly selection: Selection }
  | { readonly type: "toggle-open"; readonly nodeId: string; readonly path: string }
  | { readonly type: "based-on"; readonly nodeId: string; readonly name: string }
  | { readonly type: "saving" }
  | { readonly type: "saved"; readonly response: SaveResponse; readonly workflow: Workflow }
  | { readonly type: "refused"; readonly problems: readonly Problem[]; readonly message: string }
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
): EditorState {
  return {
    workflow,
    baseVersion,
    savedJson: workflowJson(workflow),
    selection: { kind: "none" },
    problems: [],
    updates: {},
    open: new Map(),
    basedOn: {},
    status: { kind: "idle" },
    resolver,
  };
}

export function isDirty(state: EditorState): boolean {
  return workflowJson(state.workflow) !== state.savedJson;
}

function edited(state: EditorState, workflow: Workflow, nodeIds: readonly string[]): EditorState {
  const synced = syncPorts(workflow, state.resolver);
  const problems = nodeIds.reduce(withoutNodeProblems, state.problems);
  return { ...state, workflow: synced, problems, status: { kind: "idle" } };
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
  if (selection.kind === "node") {
    const ends = state.workflow.wires.flatMap((w) => [w.from_node, w.to_node]);
    return edited(base, removeNode(state.workflow, selection.id), [...ends, selection.id]);
  }
  if (selection.kind === "wire") {
    const wire = state.workflow.wires.find((w) => wireKey(w) === selection.id);
    const ends = wire ? [wire.from_node, wire.to_node] : [];
    return edited(base, removeWire(state.workflow, selection.id), ends);
  }
  return state;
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
      return edited(state, patchNode(state.workflow, action.nodeId, action.change), [
        action.nodeId,
      ]);
    case "add-node":
      return {
        ...edited(state, { ...state.workflow, nodes: [...state.workflow.nodes, action.node] }, []),
        selection: { kind: "node", id: action.node.id },
      };
    case "wire":
      return edited(state, addWire(state.workflow, action.wire), [
        action.wire.from_node,
        action.wire.to_node,
      ]);
    case "delete-selection":
      return deleted(state);
    case "select":
      return { ...state, selection: action.selection };
    case "toggle-open":
      return toggled(state, action.nodeId, action.path);
    case "based-on":
      return { ...state, basedOn: { ...state.basedOn, [action.nodeId]: action.name } };
    case "saving":
      return { ...state, status: { kind: "saving" } };
    case "saved":
      return {
        ...state,
        baseVersion: action.response.version,
        savedJson: workflowJson(action.workflow),
        problems: action.response.problems,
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
