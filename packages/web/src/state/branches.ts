import { actionsOf, fixedDefault } from "../actions";
import type { Edge, Node, WorkflowDraft } from "../api/schema";
import { humanAction } from "../api/schema";
import { connectEdge, edgesOf, reaches } from "./graph";

function branchNames(node: Node): readonly string[] {
  if (node.kind === "router") return node.branches.map((entry) => entry.name);
  if (node.kind === "human") return actionsOf(node.actions);
  return [];
}

export const HANDLE_HEIGHT = 24;
export const HANDLE_GAP = 4;
export const HANDLE_WIDTH = 80;
const HANDLE_PAD = 8;

export function outputNames(node: Node): readonly string[] {
  return [...new Set(branchNames(node).filter((name) => name !== ""))];
}

export function outputOffset(node: Node, when?: string | null): number {
  const names = outputNames(node);
  const at = when ? names.indexOf(when) : -1;
  return at < 0 ? 0 : (at - (names.length - 1) / 2) * (HANDLE_HEIGHT + HANDLE_GAP);
}

export function handlesHeight(count: number): number {
  return count === 0 ? 0 : count * HANDLE_HEIGHT + (count - 1) * HANDLE_GAP;
}

export function minNodeHeight(node: Node): number {
  const count = outputNames(node).length;
  return count === 0 ? 0 : handlesHeight(count) + 2 * HANDLE_PAD;
}

export function outputReach(node: Node): number {
  return outputNames(node).length === 0 ? 0 : HANDLE_WIDTH;
}

const hasBranches = (node: Node): boolean => node.kind === "router" || node.kind === "human";

export function edgeProblem(workflow: WorkflowDraft, edge: Edge): string | null {
  const source = workflow.nodes.find((node) => node.id === edge.source);
  if (source === undefined || !hasBranches(source) || !edge.when) return null;
  return branchNames(source).includes(edge.when)
    ? null
    : `The ${source.kind === "router" ? "branch" : "action"} "${edge.when}" no longer exists.`;
}

export function linkRefusal(
  workflow: WorkflowDraft,
  source: string,
  target: string,
  when?: string,
): string | null {
  const from = workflow.nodes.find((node) => node.id === source);
  const to = workflow.nodes.find((node) => node.id === target);
  if (from === undefined || to === undefined) return "This node no longer exists.";
  if (connectEdge(workflow, source, target, when) !== null) return null;
  if (to.kind === "trigger") return "A trigger cannot be a target.";
  if (from.kind === "trigger" && to.kind === "join") return "A trigger cannot feed a Join.";
  if (edgesOf(workflow).some((e) => e.source === source && e.target === target)) {
    return "These nodes are already linked.";
  }
  if (when && !hasBranches(from)) return "Only a Router or Human node has branches.";
  const forward = edgesOf(workflow).filter((e) => e.loop !== true);
  if (reaches(forward, target, source)) return "This link would make a cycle.";
  return "Add a Join to merge inputs.";
}

function renames(before: readonly string[], after: readonly string[]): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  if (before.length !== after.length) return out;
  before.forEach((name, at) => {
    const next = after[at];
    const unique = before.indexOf(name) === before.lastIndexOf(name);
    if (name !== "" && next !== undefined && next !== "" && next !== name && unique)
      out.set(name, next);
  });
  return out;
}

function orphanNames(workflow: WorkflowDraft, node: Node, kept: readonly string[]): string[] {
  const used = edgesOf(workflow).flatMap((e) => (e.source === node.id && e.when ? [e.when] : []));
  if (node.kind === "router" && node.default) used.push(node.default);
  return [...new Set(used)].filter((name) => !kept.includes(name));
}

function blankRename(
  workflow: WorkflowDraft,
  before: Node,
  after: readonly string[],
): ReadonlyMap<string, string> {
  const old = branchNames(before);
  const blank = old.indexOf("");
  const next = after[blank];
  if (blank < 0 || old.lastIndexOf("") !== blank || next === undefined || next === "") {
    return new Map();
  }
  const orphans = orphanNames(workflow, before, old);
  const [only] = orphans;
  return orphans.length === 1 && only !== undefined ? new Map([[only, next]]) : new Map();
}

function withEdges(workflow: WorkflowDraft, nodeId: string, map: ReadonlyMap<string, string>) {
  if (map.size === 0) return workflow;
  const edges = edgesOf(workflow).map((edge) => {
    const next = edge.source === nodeId && edge.when ? map.get(edge.when) : undefined;
    return next === undefined ? edge : { ...edge, when: next };
  });
  return { ...workflow, edges };
}

function fixNode(workflow: WorkflowDraft, node: Node, fix: Node): WorkflowDraft {
  if (fix === node) return workflow;
  return { ...workflow, nodes: workflow.nodes.map((n) => (n.id === node.id ? fix : n)) };
}

function fixDefault(node: Node, map: ReadonlyMap<string, string>): Node {
  if (node.kind === "router" && node.default) {
    const names = branchNames(node);
    const renamed = map.get(node.default) ?? node.default;
    if (names.includes(renamed) || names.includes("")) {
      return renamed === node.default ? node : { ...node, default: renamed };
    }
    const { default: _gone, ...rest } = node;
    return rest;
  }
  if (node.kind === "human" && node.default_action) {
    const fixed = humanAction.safeParse(fixedDefault(node.actions, node.default_action));
    return fixed.success ? { ...node, default_action: fixed.data } : node;
  }
  return node;
}

export function syncBranches(workflow: WorkflowDraft, before: Node, after: Node): WorkflowDraft {
  if (!hasBranches(after) || before.kind !== after.kind) return workflow;
  const names = branchNames(after);
  const direct = renames(branchNames(before), names);
  const map = direct.size > 0 ? direct : blankRename(workflow, before, names);
  const moved = withEdges(workflow, after.id, map);
  return fixNode(moved, after, fixDefault(after, map));
}

export function upstreamNodes(workflow: WorkflowDraft, id: string): readonly Node[] {
  const seen = new Set<string>();
  const queue = [id];
  for (let at = queue.pop(); at !== undefined; at = queue.pop()) {
    for (const edge of edgesOf(workflow)) {
      if (edge.target !== at || edge.loop === true || seen.has(edge.source)) continue;
      seen.add(edge.source);
      queue.push(edge.source);
    }
  }
  return workflow.nodes.filter((node) => seen.has(node.id));
}

export function edgeLabelled(edge: Edge, source: Node | undefined): boolean {
  if (edge.loop === true) return true;
  if (!edge.when) return false;
  if (source === undefined || !hasBranches(source)) return true;
  return !branchNames(source).includes(edge.when);
}
