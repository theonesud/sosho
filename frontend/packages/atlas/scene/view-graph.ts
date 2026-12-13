import type { Scene, SceneEdge } from "../../../shell/canvas/scene";
import { isTestUnit } from "../model/labels";
import type { GraphRenderIndex } from "./hit-index";
import { hasRealIssue, type RawAtlasData, ROOT_ID } from "./layout";
import { layoutPhysicsGraph, type RawNode } from "./physics";
import type { AtlasEdgeLayer, AtlasGraph, AtlasGraphEdge, AtlasIssueKey } from "./types";

export interface IssueMatchResult {
  readonly matched: ReadonlySet<string>;
  readonly direct: ReadonlySet<string>;
}

export function isTestNode(node: RawNode): boolean {
  if (node.unit && (isTestUnit(node.unit) || node.unit.endsWith(":tests"))) return true;
  const target = node.filePath ?? node.id;
  return /(\.test\.|\.spec\.|\/tests\/|:tests$|test_[^/]+\.py$)/.test(target);
}

function addDescendantSymbols(
  startId: string,
  childrenByParent: ReadonlyMap<string, readonly string[]>,
  matched: Set<string>,
): void {
  const stack = [...(childrenByParent.get(startId) ?? [])];
  while (stack.length > 0) {
    const cid = stack.pop();
    if (!cid || matched.has(cid)) continue;
    matched.add(cid);
    for (const grand of childrenByParent.get(cid) ?? []) {
      stack.push(grand);
    }
  }
}

export function matchingRawNodeIds(
  rawNodes: readonly RawNode[],
  activeIssues: ReadonlySet<AtlasIssueKey>,
  query: string,
): IssueMatchResult | null {
  const needle = query.trim().toLowerCase();
  const hasFilter = activeIssues.size > 0;
  if (!hasFilter && !needle) return null;

  const byId = new Map(rawNodes.map((n) => [n.id, n]));
  const childrenByParent = new Map<string, string[]>();
  for (const node of rawNodes) {
    if (node.kind === "folder" || !node.parentId) continue;
    const list = childrenByParent.get(node.parentId);
    if (list) list.push(node.id);
    else childrenByParent.set(node.parentId, [node.id]);
  }

  const matched = new Set<string>();
  const direct = new Set<string>();

  for (const node of rawNodes) {
    const queryOk =
      !needle ||
      node.title.toLowerCase().includes(needle) ||
      node.id.toLowerCase().includes(needle) ||
      (node.filePath?.toLowerCase().includes(needle) ?? false);
    if (!queryOk) continue;

    let issueOk = !hasFilter;
    if (hasFilter) {
      if (activeIssues.has("all_issues") && hasRealIssue(node.issues)) issueOk = true;
      for (const key of activeIssues) {
        if (key !== "all_issues" && node.issues.has(key)) {
          issueOk = true;
          break;
        }
      }
    }
    if (!issueOk) continue;

    direct.add(node.id);
    if (node.kind !== "folder") {
      addDescendantSymbols(node.id, childrenByParent, matched);
    }

    let current: string | null = node.id;
    while (current && !matched.has(current)) {
      matched.add(current);
      current = byId.get(current)?.parentId ?? null;
    }
  }
  return { matched, direct };
}

function toRawNode(node: RawNode, parentId: string | null): RawNode {
  return {
    id: node.id,
    kind: node.kind,
    subtype: node.subtype,
    title: node.title,
    subtitle: node.subtitle,
    severity: node.severity,
    badges: node.badges,
    parentId,
    issues: node.issues,
    apiTone: node.apiTone,
    hotspotScore: node.hotspotScore,
    isDead: node.isDead,
    isGod: node.isGod,
    ...(node.lang ? { lang: node.lang } : {}),
    ...(node.unit ? { unit: node.unit } : {}),
    ...(node.filePath ? { filePath: node.filePath } : {}),
    ...(node.line !== undefined ? { line: node.line } : {}),
    ...(node.endLine !== undefined ? { endLine: node.endLine } : {}),
    ...(node.fanIn !== undefined ? { fanIn: node.fanIn } : {}),
    ...(node.fanOut !== undefined ? { fanOut: node.fanOut } : {}),
    ...(node.loc !== undefined ? { loc: node.loc } : {}),
    ...(node.symbolId ? { symbolId: node.symbolId } : {}),
  };
}

function nearestVisibleAncestor(
  node: RawNode,
  byId: ReadonlyMap<string, RawNode>,
  visibleIds: ReadonlySet<string>,
): string | null {
  let cur = node.parentId;
  while (cur) {
    if (visibleIds.has(cur)) return cur;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return visibleIds.has(ROOT_ID) && node.id !== ROOT_ID ? ROOT_ID : null;
}

function resolveVisibleEndpoint(
  id: string,
  byId: ReadonlyMap<string, RawNode>,
  visibleIds: ReadonlySet<string>,
): string | null {
  if (visibleIds.has(id)) return id;
  let cur = byId.get(id)?.parentId ?? null;
  while (cur) {
    if (visibleIds.has(cur) && cur !== ROOT_ID) return cur;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return null;
}

function remapDepEdges(
  depEdges: readonly AtlasGraphEdge[],
  byId: ReadonlyMap<string, RawNode>,
  visibleIds: ReadonlySet<string>,
): AtlasGraphEdge[] {
  const result: AtlasGraphEdge[] = [];
  const seen = new Set<string>();
  for (const edge of depEdges) {
    const from = resolveVisibleEndpoint(edge.from, byId, visibleIds);
    const to = resolveVisibleEndpoint(edge.to, byId, visibleIds);
    if (!from || !to || from === to) continue;
    const dedupeKey = `${edge.kind}:${from}->${to}:${edge.label}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push(from === edge.from && to === edge.to ? edge : { ...edge, from, to });
  }
  return result;
}

export function buildViewGraphFromRaw(
  raw: RawAtlasData,
  filter: { readonly hideTests: boolean },
): AtlasGraph {
  const byId = new Map(raw.rawNodes.map((n) => [n.id, n]));
  const visibleNodes = filter.hideTests
    ? raw.rawNodes.filter((node) => node.id === ROOT_ID || !isTestNode(node))
    : raw.rawNodes;
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const rawNodes = visibleNodes.map((node) =>
    toRawNode(node, node.id === ROOT_ID ? null : nearestVisibleAncestor(node, byId, visibleIds)),
  );
  const depEdges = remapDepEdges(raw.depEdges, byId, visibleIds);
  return layoutPhysicsGraph(rawNodes, depEdges);
}

function isIssueEdgeVisible(
  edge: AtlasGraphEdge,
  activeIssues: ReadonlySet<AtlasIssueKey>,
): boolean {
  if (activeIssues.has("all_issues")) return edge.severity !== "ok";
  if (edge.kind === "api") {
    return (
      activeIssues.has("api_contracts") ||
      (edge.severity !== "ok" && activeIssues.has("type_drift"))
    );
  }
  if (edge.kind === "violation") return activeIssues.has("arch_violations");
  if (edge.kind === "cycle") return activeIssues.has("cycles");
  if (edge.kind === "duplicate") return activeIssues.has("duplicates");
  return false;
}

export function visibleEdgesFor(
  graph: AtlasGraph,
  options: {
    readonly index?: GraphRenderIndex;
    readonly selectedNodeId: string | null;
    readonly hoveredNodeId?: string | null;
    readonly blastEdgeIds: ReadonlySet<string> | null;
    readonly activeIssues: ReadonlySet<AtlasIssueKey>;
    readonly edgeLayer?: AtlasEdgeLayer;
  },
): { readonly scene: Scene; readonly markedEdges: ReadonlySet<string> } {
  const {
    index,
    selectedNodeId,
    hoveredNodeId = null,
    blastEdgeIds,
    activeIssues,
    edgeLayer = "focus",
  } = options;
  const visibleIds = new Set<string>();
  const focusId = selectedNodeId ?? hoveredNodeId;

  if (edgeLayer !== "focus" || activeIssues.size > 0) {
    for (const edge of graph.depEdges) {
      if (edgeLayer === "all") {
        visibleIds.add(edge.id);
        continue;
      }
      if (edgeLayer === "api" && edge.kind === "api") {
        visibleIds.add(edge.id);
        continue;
      }
      if (
        edgeLayer === "issues" &&
        (edge.severity !== "ok" ||
          edge.kind === "violation" ||
          edge.kind === "cycle" ||
          edge.kind === "duplicate")
      ) {
        visibleIds.add(edge.id);
        continue;
      }
      if (activeIssues.size > 0 && isIssueEdgeVisible(edge, activeIssues)) {
        visibleIds.add(edge.id);
      }
    }
  }

  if (focusId) {
    if (index) {
      const incident =
        index.edgesByContainerId.get(focusId) ?? index.edgesByNodeId.get(focusId) ?? [];
      for (const edge of incident) visibleIds.add(edge.id);
    } else {
      for (const edge of graph.depEdges) {
        if (edge.from === focusId || edge.to === focusId) visibleIds.add(edge.id);
      }
    }
  }

  if (blastEdgeIds) {
    for (const id of blastEdgeIds) visibleIds.add(id);
  }

  const sceneEdges: SceneEdge[] = graph.scene.edges.filter((e) => visibleIds.has(e.id));
  const markedEdges = new Set<string>();
  if (blastEdgeIds) {
    for (const id of blastEdgeIds) {
      if (visibleIds.has(id)) markedEdges.add(id);
    }
  }
  return {
    scene: { ...graph.scene, edges: sceneEdges },
    markedEdges,
  };
}
