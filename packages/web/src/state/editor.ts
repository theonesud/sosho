import { useCallback, useEffect, useReducer, useRef } from "react";
import type { Node, Workflow, WorkflowDraft } from "../api/schema";
import { syncBranches } from "./branches";
import { type FieldProblems, keepNodes, NO_PROBLEMS, setProblem } from "./field-problems";
import {
  addNodeTo,
  connectEdge,
  edgeKey,
  edgesOf,
  emptyDraft,
  pasteNodes,
  patchedEdge,
  removeNodes,
  renameNode,
  sameValue,
  toDraft,
} from "./graph";
import { clearDraft, loadDraft, saveDraft } from "./storage";

export const HISTORY_LIMIT = 100;
const MERGE_WINDOW_MS = 500;

interface LastEdit {
  readonly nodeId: string;
  readonly at: number;
}

export interface EdgePatch {
  readonly when?: string | null;
  readonly loop?: boolean;
  readonly max_iterations?: number | null;
  readonly on_limit?: "exit" | "fail";
}

export type Mode = { readonly kind: "edit" } | { readonly kind: "run"; readonly runId: string };

export interface EditorState {
  readonly workflowId: string | null;
  readonly workflow: WorkflowDraft;
  readonly baseline: WorkflowDraft;
  readonly baseVersion: number | null;
  readonly selection: Selection;
  readonly mode: Mode;
  readonly past: readonly WorkflowDraft[];
  readonly future: readonly WorkflowDraft[];
  readonly lastEdit: LastEdit | null;
  readonly problems: FieldProblems;
  readonly loads: number;
  readonly advanced: readonly string[];
  readonly autoOpened: readonly string[];
}

export type EditorAction =
  | {
      readonly type: "load";
      readonly workflowId: string;
      readonly baseline: WorkflowDraft | Workflow;
      readonly baseVersion: number | null;
      readonly draft?: WorkflowDraft;
    }
  | {
      readonly type: "fieldProblem";
      readonly nodeId: string;
      readonly path: string;
      readonly message: string | null;
    }
  | { readonly type: "advanced"; readonly id: string; readonly open: boolean }
  | { readonly type: "autoOpened"; readonly id: string }
  | { readonly type: "markSaved"; readonly version: number; readonly saved: WorkflowDraft }
  | {
      readonly type: "addNode";
      readonly node: Node;
      readonly from?: string;
      readonly when?: string;
    }
  | { readonly type: "updateNode"; readonly id: string; readonly node: Node; readonly at: number }
  | { readonly type: "deleteSelection" }
  | {
      readonly type: "connect";
      readonly source: string;
      readonly target: string;
      readonly when?: string;
    }
  | { readonly type: "patchEdge"; readonly id: string; readonly patch: EdgePatch }
  | { readonly type: "select"; readonly selection: Selection }
  | { readonly type: "toggleNode"; readonly id: string }
  | { readonly type: "selectNodes"; readonly ids: readonly string[] }
  | { readonly type: "selectAll" }
  | { readonly type: "undo" }
  | { readonly type: "redo" }
  | { readonly type: "paste"; readonly text: string }
  | { readonly type: "enterRun"; readonly runId: string }
  | { readonly type: "exitRun" };

export function initialState(): EditorState {
  const blank = emptyDraft();
  return {
    workflowId: null,
    workflow: blank,
    baseline: blank,
    baseVersion: null,
    selection: NO_SELECTION,
    mode: { kind: "edit" },
    past: [],
    future: [],
    lastEdit: null,
    problems: NO_PROBLEMS,
    loads: 0,
    advanced: [],
    autoOpened: [],
  };
}

export function baseVersionOf(state: EditorState): number {
  return state.baseVersion ?? 0;
}

export function isDirty(state: EditorState): boolean {
  return !sameValue(state.workflow, state.baseline);
}

function commit(state: EditorState, next: WorkflowDraft, selection?: Selection): EditorState {
  return {
    ...state,
    workflow: next,
    selection: selection ?? state.selection,
    past: [...state.past, state.workflow].slice(-HISTORY_LIMIT),
    future: [],
  };
}

function addNode(state: EditorState, node: Node, from?: string, when?: string): EditorState {
  const added = addNodeTo(state.workflow, node, from, when);
  if (added === null) return state;
  return commit(state, added.workflow, nodesSelection([added.id]));
}

function updateNode(state: EditorState, id: string, node: Node, at: number): EditorState {
  const renamed = renameNode(state.workflow, id, node);
  const old = state.workflow.nodes.find((n) => n.id === id);
  if (renamed === null || old === undefined) return state;
  const next = syncBranches(renamed, old, node);
  const ids = selectedIds(state.selection);
  const selection = ids.includes(id)
    ? nodesSelection(ids.map((item) => (item === id ? node.id : item)))
    : undefined;
  const advanced = state.advanced.map((item) => (item === id ? node.id : item));
  const autoOpened = state.autoOpened.map((item) => (item === id ? node.id : item));
  const merged = state.lastEdit?.nodeId === id && at - state.lastEdit.at <= MERGE_WINDOW_MS;
  const lastEdit = { nodeId: node.id, at };
  if (merged) {
    return {
      ...state,
      workflow: next,
      selection: selection ?? state.selection,
      advanced,
      autoOpened,
      lastEdit,
    };
  }
  return { ...commit(state, next, selection), advanced, autoOpened, lastEdit };
}

function deleteSelection(state: EditorState): EditorState {
  const { workflow, selection } = state;
  if (selection.kind === "nodes") {
    const gone = new Set(selection.ids);
    if (!workflow.nodes.some((n) => gone.has(n.id))) return state;
    return commit(state, removeNodes(workflow, gone), NO_SELECTION);
  }
  if (selection.kind === "edge") {
    const edges = edgesOf(workflow).filter((e) => edgeKey(e) !== selection.id);
    if (edges.length === edgesOf(workflow).length) return state;
    return commit(state, { ...workflow, edges }, NO_SELECTION);
  }
  return state;
}

function connect(state: EditorState, source: string, target: string, when?: string): EditorState {
  const edge = connectEdge(state.workflow, source, target, when);
  if (edge === null) return state;
  const next = { ...state.workflow, edges: [...edgesOf(state.workflow), edge] };
  return commit(state, next, { kind: "edge", id: edgeKey(edge) });
}

function patchEdge(state: EditorState, id: string, patch: EdgePatch): EditorState {
  const { workflow } = state;
  const current = edgesOf(workflow).find((e) => edgeKey(e) === id);
  if (current === undefined) return state;
  const patched = patchedEdge(workflow, current, patch);
  if (patched === null) return state;
  const edges = edgesOf(workflow).map((e) => (e === current ? patched : e));
  return commit(state, { ...workflow, edges });
}

function paste(state: EditorState, text: string): EditorState {
  const pasted = pasteNodes(state.workflow, text);
  if (pasted === null) return state;
  return commit(state, pasted.workflow, nodesSelection(pasted.ids));
}

function undo(state: EditorState): EditorState {
  const previous = state.past.at(-1);
  if (!previous) return state;
  return {
    ...state,
    workflow: previous,
    past: state.past.slice(0, -1),
    future: [state.workflow, ...state.future],
    selection: NO_SELECTION,
  };
}

function redo(state: EditorState): EditorState {
  const [next, ...rest] = state.future;
  if (!next) return state;
  return {
    ...state,
    workflow: next,
    past: [...state.past, state.workflow].slice(-HISTORY_LIMIT),
    future: rest,
    selection: NO_SELECTION,
  };
}

function load(state: EditorState, action: Extract<EditorAction, { type: "load" }>): EditorState {
  const baseline = toDraft(action.baseline);
  return {
    ...initialState(),
    workflowId: action.workflowId,
    baseline,
    workflow: action.draft ?? baseline,
    baseVersion: action.baseVersion,
    mode: state.mode,
    loads: state.loads + 1,
  };
}

function step(state: EditorState, action: EditorAction): EditorState {
  switch (action.type) {
    case "load":
      return load(state, action);
    case "select":
      return { ...state, selection: action.selection };
    case "selectNodes":
      return { ...state, selection: nodesSelection(action.ids) };
    case "enterRun":
      return { ...state, mode: { kind: "run", runId: action.runId }, selection: NO_SELECTION };
    case "exitRun":
      return { ...state, mode: { kind: "edit" } };
    case "advanced":
      return { ...state, advanced: withAdvanced(state.advanced, action.id, action.open) };
    case "autoOpened":
      return state.autoOpened.includes(action.id)
        ? state
        : { ...state, autoOpened: [...state.autoOpened, action.id] };
    case "fieldProblem":
      return {
        ...state,
        problems: setProblem(state.problems, action.nodeId, action.path, action.message),
      };
    case "markSaved":
      return {
        ...state,
        baseline: action.saved,
        baseVersion: action.version,
      };
    default:
      break;
  }
  if (state.mode.kind === "run") return state;
  switch (action.type) {
    case "addNode":
      return addNode(state, action.node, action.from, action.when);
    case "updateNode":
      return updateNode(state, action.id, action.node, action.at);
    case "deleteSelection":
      return deleteSelection(state);
    case "connect":
      return connect(state, action.source, action.target, action.when);
    case "patchEdge":
      return patchEdge(state, action.id, action.patch);
    case "toggleNode":
      return { ...state, selection: toggleNode(state.selection, action.id) };
    case "selectAll":
      return { ...state, selection: nodesSelection(state.workflow.nodes.map((n) => n.id)) };
    case "paste":
      return paste(state, action.text);
    case "undo":
      return undo(state);
    case "redo":
      return redo(state);
    default:
      return state;
  }
}

function withAdvanced(open: readonly string[], id: string, on: boolean): readonly string[] {
  const rest = open.filter((item) => item !== id);
  return on ? [...rest, id] : rest;
}

function pruned(state: EditorState, next: EditorState): EditorState {
  if (next.workflow === state.workflow) return next;
  const live = new Set(next.workflow.nodes.map((n) => n.id));
  const problems = keepNodes(next.problems, live);
  const advanced = next.advanced.filter((id) => live.has(id));
  const autoOpened = next.autoOpened.filter((id) => live.has(id));
  return problems === next.problems &&
    advanced.length === next.advanced.length &&
    autoOpened.length === next.autoOpened.length
    ? next
    : { ...next, problems, advanced, autoOpened };
}

export function reduce(state: EditorState, action: EditorAction): EditorState {
  const next = pruned(state, step(state, action));
  if (action.type === "updateNode" || next.lastEdit === null) return next;
  return { ...next, lastEdit: null };
}

export type Selection =
  | { readonly kind: "nodes"; readonly ids: readonly string[] }
  | { readonly kind: "edge"; readonly id: string }
  | { readonly kind: null };

const NO_SELECTION: Selection = { kind: null };

export function nodesSelection(ids: readonly string[]): Selection {
  return ids.length === 0 ? NO_SELECTION : { kind: "nodes", ids };
}

export function selectedIds(selection: Selection): readonly string[] {
  return selection.kind === "nodes" ? selection.ids : [];
}

export function singleNode(selection: Selection): string | null {
  return selection.kind === "nodes" && selection.ids.length === 1
    ? (selection.ids[0] ?? null)
    : null;
}

export function toggleNode(selection: Selection, id: string): Selection {
  const ids = selectedIds(selection);
  return nodesSelection(ids.includes(id) ? ids.filter((item) => item !== id) : [...ids, id]);
}

export function sameSelection(a: Selection, b: Selection): boolean {
  if (a.kind === "nodes" && b.kind === "nodes") {
    return a.ids.length === b.ids.length && a.ids.every((id, at) => id === b.ids[at]);
  }
  if (a.kind === "edge" && b.kind === "edge") return a.id === b.id;
  return a.kind === b.kind;
}

type Leaving = Pick<BeforeUnloadEvent, "preventDefault" | "returnValue">;

export function unloadGuard(dirty: boolean): (event: Leaving) => void {
  return (event) => {
    if (!dirty) return;
    event.preventDefault();
    event.returnValue = "";
  };
}

export function useEditor(onStorageError: (message: string) => void) {
  const [state, dispatch] = useReducer(reduce, undefined, initialState);

  const load = useCallback((workflowId: string, source: Workflow) => {
    const stored = loadDraft(workflowId, source.version);
    dispatch({
      type: "load",
      workflowId,
      baseline: source,
      baseVersion: source.version,
      ...(stored === null ? {} : { draft: stored.workflow }),
    });
  }, []);

  const { workflowId, workflow, baseVersion } = state;
  const dirty = isDirty(state);
  const failing = useRef(false);
  const base = useRef({ workflowId, baseVersion });
  base.current = { workflowId, baseVersion };
  useEffect(() => {
    if (workflowId === null) return;
    const result = dirty
      ? saveDraft({ workflowId, baseVersion, workflow })
      : clearDraft(workflowId, baseVersion);
    if (!result.ok && !failing.current) onStorageError(result.message);
    failing.current = !result.ok;
  }, [workflowId, workflow, baseVersion, dirty, onStorageError]);

  useEffect(() => {
    const guard = unloadGuard(dirty);
    window.addEventListener("beforeunload", guard);
    return () => window.removeEventListener("beforeunload", guard);
  }, [dirty]);

  const send = useCallback((action: EditorAction) => {
    if (action.type === "markSaved" && base.current.workflowId !== null) {
      clearDraft(base.current.workflowId, base.current.baseVersion);
    }
    dispatch(action);
  }, []);
  return { state, dispatch: send, load, dirty };
}
