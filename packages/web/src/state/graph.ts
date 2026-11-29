import { useMemo, useSyncExternalStore } from "react";
import { z } from "zod";
import type {
  Edge,
  Issue,
  JsonObject,
  JsonValue,
  Node,
  NodeKind,
  Workflow,
  WorkflowDraft,
} from "../api/schema";
import { edge as edgeSchema, jsonObject, node as nodeSchema } from "../api/schema";
import { CLIPBOARD_KEY, defaultStorage, type KeyValueStore } from "./storage";

const MAX_ID = 64;
const CLIPBOARD_TAG = "sosho.nodes";

export function toDraft(source: WorkflowDraft | Workflow): WorkflowDraft {
  const draft: WorkflowDraft = {
    name: source.name,
    nodes: source.nodes,
    edges: source.edges ?? [],
    entry: source.entry,
  };
  return {
    ...draft,
    ...(source.description !== undefined ? { description: source.description } : {}),
    ...(source.policy !== undefined ? { policy: source.policy } : {}),
  };
}

export function emptyDraft(): WorkflowDraft {
  return { name: "", nodes: [], edges: [], entry: "" };
}

export function edgeKey(edge: Pick<Edge, "source" | "target">): string {
  return `${edge.source}>${edge.target}`;
}

export function uniqueId(base: string, taken: ReadonlySet<string>): string {
  const root = base.slice(0, MAX_ID);
  if (!taken.has(root)) return root;
  for (let n = 2; ; n += 1) {
    const suffix = `_${n}`;
    const candidate = `${root.slice(0, MAX_ID - suffix.length)}${suffix}`;
    if (!taken.has(candidate)) return candidate;
  }
}

export function copySelection(workflow: WorkflowDraft, ids: readonly string[]): string | null {
  const chosen = new Set(ids);
  const nodes = workflow.nodes.filter((node) => chosen.has(node.id));
  if (nodes.length === 0) return null;
  const edges = (workflow.edges ?? []).filter(
    (edge) => chosen.has(edge.source) && chosen.has(edge.target),
  );
  return JSON.stringify({ tag: CLIPBOARD_TAG, nodes, edges });
}

export interface Pasted {
  readonly nodes: readonly Node[];
  readonly edges: readonly Edge[];
}

const clipboardSchema = z.strictObject({
  tag: z.literal(CLIPBOARD_TAG),
  nodes: z.array(nodeSchema).readonly(),
  edges: z.array(edgeSchema).readonly(),
});

export function parseClipboard(text: string): Pasted | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  const clip = clipboardSchema.safeParse(parsed);
  if (!clip.success || clip.data.nodes.length === 0) return null;
  const ids = new Set(clip.data.nodes.map((node) => node.id));
  if (ids.size !== clip.data.nodes.length) return null;
  return { nodes: clip.data.nodes, edges: clip.data.edges };
}

const PLACEHOLDER = /(\{\{\s*)([a-zA-Z0-9_.-]+)(\s*\}\})/g;
const NODE_REF = /^(nodes\.)([A-Za-z][A-Za-z0-9_-]*)/;
const BARE_PATH_KEYS: ReadonlySet<string> = new Set(["path", "items"]);

export type RefMap = ReadonlyMap<string, string | null>;

function rewritePath(path: string, refs: RefMap): string | null {
  const match = NODE_REF.exec(path);
  const head = match?.[1];
  const id = match?.[2];
  if (match === null || head === undefined || id === undefined || !refs.has(id)) return path;
  const next = refs.get(id) ?? null;
  return next === null ? null : `${head}${next}${path.slice(match[0].length)}`;
}

function rewriteText(text: string, key: string | null, refs: RefMap): string {
  const placed = text.replace(
    PLACEHOLDER,
    (_all: string, open: string, path: string, close: string) => {
      const next = rewritePath(path, refs);
      return next === null ? "" : `${open}${next}${close}`;
    },
  );
  if (key === null || !BARE_PATH_KEYS.has(key) || placed !== text) return placed;
  const trimmed = text.trim();
  const next = rewritePath(trimmed, refs);
  return next === null ? "" : next === trimmed ? text : next;
}

function rewriteValue(value: JsonValue, key: string | null, refs: RefMap): JsonValue {
  if (typeof value === "string") return rewriteText(value, key, refs);
  if (Array.isArray(value)) return value.map((item) => rewriteValue(item, null, refs));
  if (value !== null && typeof value === "object") return rewriteObject(value, refs);
  return value;
}

function rewriteObject(value: JsonObject | readonly JsonValue[], refs: RefMap): JsonObject {
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, rewriteValue(item, key, refs)]),
  );
}

export function rewriteReferences(node: Node, refs: RefMap): Node {
  if (refs.size === 0) return node;
  const json = jsonObject.safeParse(JSON.parse(JSON.stringify(node)));
  if (!json.success) return node;
  const kept = new Set(["id", "name"]);
  const rewritten = Object.fromEntries(
    Object.entries(json.data).map(([key, item]) => [
      key,
      kept.has(key) ? item : rewriteValue(item, key, refs),
    ]),
  );
  if (JSON.stringify(rewritten) === JSON.stringify(json.data)) return node;
  const parsed = nodeSchema.safeParse(rewritten);
  return parsed.success ? parsed.data : node;
}

export function reid(clip: Pasted, taken: ReadonlySet<string>): Pasted {
  const used = new Set(taken);
  const map = new Map<string, string>();
  for (const node of clip.nodes) {
    const id = uniqueId(node.id, used);
    used.add(id);
    map.set(node.id, id);
  }
  const rename = (id: string) => map.get(id) ?? id;
  const changed: RefMap = new Map([...map].filter(([from, to]) => from !== to));
  return {
    nodes: clip.nodes.map((node) => ({ ...rewriteReferences(node, changed), id: rename(node.id) })),
    edges: clip.edges.map((edge) => ({
      ...edge,
      source: rename(edge.source),
      target: rename(edge.target),
    })),
  };
}

export interface PastePlan extends Pasted {
  readonly skippedTrigger: boolean;
}

export function hasTrigger(workflow: WorkflowDraft): boolean {
  return workflow.nodes.some((node) => node.kind === "trigger");
}

export function planPaste(workflow: WorkflowDraft, text: string): PastePlan | null {
  const clip = parseClipboard(text);
  if (!clip) return null;
  let triggerTaken = hasTrigger(workflow);
  let skippedTrigger = false;
  const kept: Node[] = [];
  for (const node of clip.nodes) {
    if (node.kind === "trigger") {
      if (triggerTaken) {
        skippedTrigger = true;
        continue;
      }
      triggerTaken = true;
    }
    kept.push(node);
  }
  const keptIds = new Set(kept.map((node) => node.id));
  const edges = clip.edges.filter((edge) => keptIds.has(edge.source) && keptIds.has(edge.target));
  const placed = reid({ nodes: kept, edges }, new Set(workflow.nodes.map((node) => node.id)));
  return { ...placed, skippedTrigger };
}

export const MAX_NAME = 200;

export function minimalDraft(name: string): WorkflowDraft {
  return {
    name,
    nodes: [{ id: "start", kind: "trigger", mode: "manual" }],
    edges: [],
    entry: "start",
  };
}

export function newWorkflowId(now: number): string {
  return `wf-${now.toString(36)}`;
}

export function duplicateId(id: string, taken: ReadonlySet<string>): string {
  return uniqueId(`${id}-copy`, taken);
}

export function duplicateName(name: string): string {
  return `${name} copy`.slice(0, MAX_NAME);
}

export function issuesByNode(issues: readonly Issue[]): ReadonlyMap<string, readonly Issue[]> {
  const grouped = new Map<string, Issue[]>();
  for (const issue of issues) {
    if (issue.node === null) continue;
    grouped.set(issue.node, [...(grouped.get(issue.node) ?? []), issue]);
  }
  return grouped;
}

export function workflowIssues(issues: readonly Issue[]): readonly string[] {
  return issues.filter((issue) => issue.node === null).map((issue) => issue.message);
}

export interface SaveState {
  readonly dirty: boolean;
  readonly opened: number | null;
  readonly latest: number | null;
  readonly saving: boolean;
}

export const nextVersion = (latest: number | null): number => (latest ?? 0) + 1;

export function canSave({ dirty, opened, latest, saving }: SaveState): boolean {
  return !saving && (dirty || opened !== latest);
}

export function latestOfList(
  items: readonly { readonly id: string; readonly created_at: string }[],
): string | null {
  let best: { readonly id: string; readonly created_at: string } | null = null;
  for (const item of items) {
    if (best === null || item.created_at > best.created_at) best = item;
  }
  return best?.id ?? null;
}

const listeners = new Set<() => void>();

export function readBuffer(storage: KeyValueStore | null = defaultStorage()): string | null {
  try {
    return storage?.getItem(CLIPBOARD_KEY) ?? null;
  } catch {
    return null;
  }
}

export function writeBuffer(text: string, storage: KeyValueStore | null = defaultStorage()): void {
  try {
    storage?.setItem(CLIPBOARD_KEY, text);
  } catch {
    return;
  }
  for (const listener of listeners) listener();
}

export function bufferHasNodes(text: string | null): boolean {
  return text !== null && parseClipboard(text) !== null;
}

function subscribe(listener: () => void): () => void {
  const onStorage = (change: StorageEvent) => {
    if (change.key === null || change.key === CLIPBOARD_KEY) listener();
  };
  listeners.add(listener);
  window.addEventListener("storage", onStorage);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function useClipboardBuffer(): boolean {
  const text = useSyncExternalStore(subscribe, () => readBuffer());
  return useMemo(() => bufferHasNodes(text), [text]);
}

export const edgesOf = (workflow: WorkflowDraft): readonly Edge[] => workflow.edges ?? [];

export const idsOf = (workflow: WorkflowDraft): Set<string> =>
  new Set(workflow.nodes.map((node) => node.id));

export interface LinkOptions {
  readonly when?: string | null | undefined;
  readonly loop?: boolean | undefined;
}

const BRANCH_KINDS: ReadonlySet<NodeKind> = new Set(["router", "human"]);
export const DEFAULT_MAX_ITERATIONS = 3;

function reaches(edges: readonly Edge[], from: string, to: string): boolean {
  const seen = new Set<string>();
  const queue = [from];
  for (let current = queue.pop(); current !== undefined; current = queue.pop()) {
    if (current === to) return true;
    if (seen.has(current)) continue;
    seen.add(current);
    for (const edge of edges) if (edge.source === current) queue.push(edge.target);
  }
  return false;
}

const forwardEdges = (workflow: WorkflowDraft): readonly Edge[] =>
  edgesOf(workflow).filter((edge) => edge.loop !== true);

interface LinkEnd {
  readonly id: string;
  readonly kind: NodeKind;
}

function checkLink(
  workflow: WorkflowDraft,
  source: LinkEnd | undefined,
  target: LinkEnd,
  options: LinkOptions,
): boolean {
  if (source === undefined || target.kind === "trigger") return false;
  if (source.kind === "trigger" && target.kind === "join") return false;
  if (edgesOf(workflow).some((e) => e.source === source.id && e.target === target.id)) return false;
  if (options.when && !BRANCH_KINDS.has(source.kind)) return false;
  const forward = forwardEdges(workflow);
  const backward = reaches(forward, target.id, source.id);
  if (options.loop === true) return backward;
  if (backward) return false;
  return target.kind === "join" || !forward.some((e) => e.target === target.id);
}

function endOf(workflow: WorkflowDraft, id: string): LinkEnd | undefined {
  const found = workflow.nodes.find((node) => node.id === id);
  return found === undefined ? undefined : { id, kind: found.kind };
}

export function canLink(
  workflow: WorkflowDraft,
  source: string,
  target: string,
  options: LinkOptions = {},
): boolean {
  const end = endOf(workflow, target);
  return end !== undefined && checkLink(workflow, endOf(workflow, source), end, options);
}

export function canAddAfter(workflow: WorkflowDraft, source: string, kind: NodeKind): boolean {
  const probe = { id: uniqueId("probe", idsOf(workflow)), kind };
  return checkLink(workflow, endOf(workflow, source), probe, {});
}

export function withoutEdge(workflow: WorkflowDraft, edge: Edge): WorkflowDraft {
  const key = edgeKey(edge);
  return { ...workflow, edges: edgesOf(workflow).filter((e) => edgeKey(e) !== key) };
}

export function canLabel(workflow: WorkflowDraft, edge: Edge): boolean {
  const options = { when: "label", loop: edge.loop === true };
  return canLink(withoutEdge(workflow, edge), edge.source, edge.target, options);
}

export function loopPatch(
  edge: Edge,
  on: boolean,
): {
  readonly loop: boolean;
  readonly max_iterations?: number;
  readonly on_limit?: "exit" | "fail";
} {
  if (!on) return { loop: false };
  return {
    loop: true,
    max_iterations: edge.max_iterations ?? DEFAULT_MAX_ITERATIONS,
    on_limit: edge.on_limit ?? "exit",
  };
}

export function normalizeEdge(edge: Edge): Edge {
  const { when, max_iterations: iterations, on_limit: onLimit, loop, ...rest } = edge;
  const named = when ? { when } : {};
  if (loop !== true) return { ...rest, ...named };
  return {
    ...rest,
    ...named,
    loop: true,
    max_iterations: iterations ?? DEFAULT_MAX_ITERATIONS,
    on_limit: onLimit ?? "exit",
  };
}

export function withEntry(workflow: WorkflowDraft): WorkflowDraft {
  const entry = workflow.nodes.find((node) => node.kind === "trigger")?.id ?? "";
  return entry === workflow.entry ? workflow : { ...workflow, entry };
}

export function addNodeTo(
  workflow: WorkflowDraft,
  node: Node,
  from?: string,
  when?: string,
): { readonly workflow: WorkflowDraft; readonly id: string } | null {
  if (node.kind === "trigger" && hasTrigger(workflow)) return null;
  const added = { ...node, id: uniqueId(node.id, idsOf(workflow)) };
  const grown = { ...workflow, nodes: [...workflow.nodes, added] };
  if (from === undefined) return { workflow: withEntry(grown), id: added.id };
  if (!canLink(grown, from, added.id, { when })) return null;
  const edge: Edge = when
    ? { source: from, target: added.id, when }
    : { source: from, target: added.id };
  const edges = [...edgesOf(workflow), edge];
  return { workflow: withEntry({ ...grown, edges }), id: added.id };
}

export function renameNode(workflow: WorkflowDraft, id: string, node: Node): WorkflowDraft | null {
  if (!workflow.nodes.some((n) => n.id === id)) return null;
  if (node.id !== id && idsOf(workflow).has(node.id)) return null;
  if (node.kind === "trigger" && workflow.nodes.some((n) => n.kind === "trigger" && n.id !== id)) {
    return null;
  }
  const refs: RefMap = node.id === id ? new Map() : new Map([[id, node.id]]);
  const rename = (value: string) => (value === id ? node.id : value);
  const nodes = workflow.nodes.map((n) => (n.id === id ? node : rewriteReferences(n, refs)));
  const edges = edgesOf(workflow).map((e) => ({
    ...e,
    source: rename(e.source),
    target: rename(e.target),
  }));
  return withEntry({ ...workflow, nodes, edges });
}

export function removeNodes(workflow: WorkflowDraft, gone: ReadonlySet<string>): WorkflowDraft {
  const refs: RefMap = new Map([...gone].map((id) => [id, null]));
  const nodes = workflow.nodes
    .filter((node) => !gone.has(node.id))
    .map((node) => rewriteReferences(node, refs));
  const edges = edgesOf(workflow).filter((e) => !gone.has(e.source) && !gone.has(e.target));
  return withEntry({ ...workflow, nodes, edges });
}

export function pasteNodes(
  workflow: WorkflowDraft,
  text: string,
): { readonly workflow: WorkflowDraft; readonly ids: readonly string[] } | null {
  const plan = planPaste(workflow, text);
  if (plan === null || plan.nodes.length === 0) return null;
  const grown = {
    ...workflow,
    nodes: [...workflow.nodes, ...plan.nodes],
    edges: [...edgesOf(workflow), ...plan.edges],
  };
  return { workflow: withEntry(grown), ids: plan.nodes.map((node) => node.id) };
}

export function connectEdge(
  workflow: WorkflowDraft,
  source: string,
  target: string,
  when?: string,
): Edge | null {
  const base: Edge = when ? { source, target, when } : { source, target };
  if (canLink(workflow, source, target, { when })) return base;
  if (!canLink(workflow, source, target, { when, loop: true })) return null;
  return normalizeEdge({ ...base, loop: true });
}

export function patchedEdge(
  workflow: WorkflowDraft,
  edge: Edge,
  patch: Partial<Edge>,
): Edge | null {
  const merged = normalizeEdge({ ...edge, ...patch });
  const options = { when: merged.when, loop: merged.loop === true };
  return canLink(withoutEdge(workflow, edge), merged.source, merged.target, options)
    ? merged
    : null;
}

function edgeCodes(workflow: WorkflowDraft): string[] {
  const kinds = new Map(workflow.nodes.map((node) => [node.id, node.kind]));
  const seen = new Set<string>();
  const codes: string[] = [];
  for (const e of edgesOf(workflow)) {
    const from = kinds.get(e.source);
    const to = kinds.get(e.target);
    if (from === undefined || to === undefined) codes.push("dangling_edge");
    if (to === "trigger") codes.push("trigger_input");
    if (e.when && from !== undefined && !BRANCH_KINDS.has(from)) codes.push("when_source");
    if (e.loop === true && (e.max_iterations ?? null) === null) codes.push("loop_unbounded");
    if (e.loop !== true && (e.max_iterations ?? null) !== null) codes.push("loop_flag");
    if (seen.has(edgeKey(e))) codes.push("duplicate_edge");
    seen.add(edgeKey(e));
  }
  return codes;
}

function joinCodes(workflow: WorkflowDraft): string[] {
  const inputs = new Map<string, number>();
  for (const e of forwardEdges(workflow)) inputs.set(e.target, (inputs.get(e.target) ?? 0) + 1);
  return workflow.nodes.flatMap((node) => {
    const count = inputs.get(node.id) ?? 0;
    if (node.kind === "join") return count < 2 ? ["join_inputs"] : [];
    return count > 1 ? ["missing_join"] : [];
  });
}

function cycleCodes(workflow: WorkflowDraft): string[] {
  const forward = forwardEdges(workflow);
  if (forward.some((e) => reaches(forward, e.target, e.source))) return ["cycle"];
  const all = edgesOf(workflow);
  return all.some((e) => e.loop === true && !reaches(forward, e.target, e.source))
    ? ["loop_not_back"]
    : [];
}

function entryCodes(workflow: WorkflowDraft): string[] {
  const entry = workflow.nodes.find((node) => node.id === workflow.entry);
  if (entry === undefined) return ["unknown_entry"];
  return entry.kind === "trigger" ? [] : ["entry_not_trigger"];
}

export function graphIssues(workflow: WorkflowDraft): readonly string[] {
  const duplicate = idsOf(workflow).size !== workflow.nodes.length ? ["duplicate_node"] : [];
  const codes = [
    ...duplicate,
    ...entryCodes(workflow),
    ...edgeCodes(workflow),
    ...joinCodes(workflow),
    ...cycleCodes(workflow),
  ];
  return [...new Set(codes)].sort();
}

export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    return (
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length &&
      a.every((item, at) => sameValue(item, b[at]))
    );
  }
  const left = Object.entries(a);
  return (
    left.length === Object.keys(b).length &&
    left.every(([key, value]) => Object.hasOwn(b, key) && sameValue(value, Reflect.get(b, key)))
  );
}
