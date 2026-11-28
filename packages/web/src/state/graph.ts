import { useMemo, useSyncExternalStore } from "react";
import type { Edge, Issue, Node, NodeKind, Workflow, WorkflowDraft } from "../api/schema";
import { isEdge, isNode, isRecord } from "../api/schema";
import { defaultStorage, type KeyValueStore } from "./storage";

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
  if (!taken.has(base)) return base;
  for (let n = 2; ; n += 1) {
    const suffix = `_${n}`;
    const candidate = `${base.slice(0, MAX_ID - suffix.length)}${suffix}`;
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

export function parseClipboard(
  text: string,
): { nodes: readonly Node[]; edges: readonly Edge[] } | null {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed.tag !== CLIPBOARD_TAG) return null;
  const { nodes, edges } = parsed;
  if (!Array.isArray(nodes) || !Array.isArray(edges)) return null;
  if (!nodes.every(isNode) || !edges.every(isEdge)) return null;
  return nodes.length > 0 ? { nodes, edges } : null;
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
  return {
    nodes: clip.nodes.map((node) => ({ ...node, id: rename(node.id) })),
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

export function freshIssues(
  issues: readonly Issue[],
  checked: readonly Node[],
  current: readonly Node[],
): readonly Issue[] {
  if (checked === current || issues.length === 0) return issues;
  const before = new Map(checked.map((node) => [node.id, node]));
  const now = new Map(current.map((node) => [node.id, node]));
  return issues.filter(
    (issue) => issue.node === null || before.get(issue.node) === now.get(issue.node),
  );
}

export function workflowIssues(issues: readonly Issue[]): readonly string[] {
  return issues.filter((issue) => issue.node === null).map((issue) => issue.message);
}

function describeDetail(entry: unknown, nodes: readonly { readonly id: string }[]): Issue | null {
  if (!isRecord(entry) || !Array.isArray(entry.loc) || typeof entry.msg !== "string") return null;
  const loc = entry.loc.slice(entry.loc[0] === "body" ? 1 : 0);
  const draftAt = loc[0] === "draft" ? 1 : 0;
  const rest = loc.slice(draftAt);
  const index = rest[0] === "nodes" ? rest[1] : undefined;
  const node = typeof index === "number" ? (nodes[index]?.id ?? null) : null;
  const path = node === null ? rest : rest.slice(3);
  const where = path.length > 0 ? `${path.join(".")}: ` : "";
  const field = node !== null && typeof path[0] === "string" ? { field: path[0] } : {};
  return { code: String(entry.type ?? "invalid"), message: `${where}${entry.msg}`, node, ...field };
}

export function issuesFromDetail(
  body: unknown,
  nodes: readonly { readonly id: string }[],
): readonly Issue[] {
  if (!isRecord(body) || !Array.isArray(body.detail)) return [];
  return body.detail
    .map((entry) => describeDetail(entry, nodes))
    .filter((issue): issue is Issue => issue !== null);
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

export const CLIPBOARD_KEY = "sosho.clipboard";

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

type TargetRule = (target: string) => boolean;

const TARGET_RULES: Partial<Record<NodeKind, TargetRule>> = {
  trigger: (target) => target !== "trigger",
};

export function validTargets<T extends { readonly kind: string }>(
  source: NodeKind,
  kinds: readonly T[],
): readonly T[] {
  const rule = TARGET_RULES[source];
  return rule ? kinds.filter((entry) => rule(entry.kind)) : kinds;
}
