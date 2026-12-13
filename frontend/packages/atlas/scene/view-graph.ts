import type { Point, Rect, Scene, SceneEdge } from "../../../shell/canvas/scene";
import { isTestUnit } from "../model/labels";
import { matchingNodeIds, type RawAtlasData, ROOT_ID } from "./layout";
import { layoutPhysicsGraph, type RawNode } from "./physics";
import type {
  AtlasEdgeLayer,
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasGroupBy,
  AtlasIssueKey,
  AtlasNodeKind,
  AtlasSeverity,
  AtlasViewFilter,
} from "./types";

export const DEFAULT_VISIBLE_KINDS: ReadonlySet<AtlasNodeKind> = new Set([
  "folder",
  "file",
  "class",
  "function",
  "variable",
]);

export interface ViewGraphResult {
  readonly graph: AtlasGraph;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly childKindCounts: ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>>;
}

export function isTestNode(node: RawNode): boolean {
  if (node.unit && (isTestUnit(node.unit) || node.unit.endsWith(":tests"))) return true;
  const target = node.filePath ?? node.id;
  return /(\.test\.|\.spec\.|\/tests\/|:tests$|test_[^/]+\.py$)/.test(target);
}

export function featureBucketOf(node: RawNode): string {
  const raw = node.unit ?? node.filePath ?? node.id;
  const parts = raw
    .replace(/:tests$/, "")
    .split("/")
    .filter(Boolean);
  if (node.unit) return parts[parts.length - 1] ?? "root";
  if (parts.length >= 2) return parts[parts.length - 2] ?? "root";
  return parts[0] ?? "root";
}

function emptyCounts(): Record<AtlasNodeKind, number> {
  return { folder: 0, file: 0, class: 0, function: 0, variable: 0 };
}

function computeChildKindCounts(
  nodes: readonly RawNode[],
  byId: ReadonlyMap<string, RawNode>,
): ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>> {
  const counts = new Map<string, Record<AtlasNodeKind, number>>();
  for (const node of nodes) {
    let cur = node.parentId;
    while (cur) {
      const parent = byId.get(cur);
      if (!parent) break;
      if (parent.kind === "folder" || parent.kind === "file") {
        let entry = counts.get(cur);
        if (!entry) {
          entry = emptyCounts();
          counts.set(cur, entry);
        }
        entry[node.kind] += 1;
      }
      cur = parent.parentId;
    }
  }
  return counts;
}

export function computeChildKindCountsFromRaw(
  rawNodes: readonly RawNode[],
): ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>> {
  const byId = new Map(rawNodes.map((n) => [n.id, n]));
  return computeChildKindCounts(rawNodes, byId);
}

export function matchingRawNodeIds(
  rawNodes: readonly RawNode[],
  activeIssues: ReadonlySet<AtlasIssueKey>,
  query: string,
): ReadonlySet<string> | null {
  const needle = query.trim().toLowerCase();
  const hasFilter = activeIssues.size > 0;
  if (!hasFilter && !needle) return null;

  const byId = new Map(rawNodes.map((n) => [n.id, n]));
  const matched = new Set<string>();

  for (const node of rawNodes) {
    const queryOk =
      !needle ||
      node.title.toLowerCase().includes(needle) ||
      node.id.toLowerCase().includes(needle) ||
      (node.filePath?.toLowerCase().includes(needle) ?? false);
    if (!queryOk) continue;

    let issueOk = !hasFilter;
    if (hasFilter) {
      if (activeIssues.has("all_issues") && node.issues.size > 0) issueOk = true;
      for (const key of activeIssues) {
        if (key !== "all_issues" && node.issues.has(key)) {
          issueOk = true;
          break;
        }
      }
    }
    if (!issueOk) continue;

    let current: string | null = node.id;
    while (current && !matched.has(current)) {
      matched.add(current);
      current = byId.get(current)?.parentId ?? null;
    }
  }
  return matched;
}

function isNodeVisible(
  node: RawNode,
  byId: ReadonlyMap<string, RawNode>,
  filter: Pick<AtlasViewFilter, "hideTests" | "focusMode" | "localOverrides" | "visibleKinds">,
  matched: ReadonlySet<string> | null,
): boolean {
  if (node.id === ROOT_ID) return true;
  if (filter.hideTests && isTestNode(node)) return false;
  if (matched !== null) {
    if (filter.focusMode) return matched.has(node.id);
    if (matched.has(node.id)) return true;
  }
  let cur = node.parentId;
  while (cur) {
    const ov = filter.localOverrides.get(cur)?.[node.kind];
    if (ov !== undefined) return ov;
    cur = byId.get(cur)?.parentId ?? null;
  }
  return filter.visibleKinds.has(node.kind);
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

function groupSpecFor(
  node: RawNode,
  groupBy: AtlasGroupBy,
): { readonly id: string; readonly title: string } {
  if (groupBy === "feature") {
    const bucket = featureBucketOf(node);
    return { id: `group:feature:${bucket}`, title: bucket };
  }
  if (groupBy === "health") {
    const title =
      node.severity === "danger" ? "Errors" : node.severity === "warning" ? "Warnings" : "Clean";
    return { id: `group:health:${node.severity}`, title };
  }
  const lang = node.lang ?? "other";
  return { id: `group:lang:${lang}`, title: lang.toUpperCase() };
}

function buildFolderGrouped(
  visibleNodes: readonly RawNode[],
  byId: ReadonlyMap<string, RawNode>,
): RawNode[] {
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const rawNodes: RawNode[] = [];
  for (const node of visibleNodes) {
    const parentId = node.id === ROOT_ID ? null : nearestVisibleAncestor(node, byId, visibleIds);
    rawNodes.push(toRawNode(node, parentId));
  }
  return rawNodes;
}

function worstSeverity(a: AtlasSeverity, b: AtlasSeverity): AtlasSeverity {
  if (a === "danger" || b === "danger") return "danger";
  if (a === "warning" || b === "warning") return "warning";
  return "ok";
}

function buildDynamicGrouped(
  visibleNodes: readonly RawNode[],
  byId: ReadonlyMap<string, RawNode>,
  groupBy: Exclude<AtlasGroupBy, "folders">,
): RawNode[] {
  const rootNode = byId.get(ROOT_ID);
  const nonFolders = visibleNodes.filter((n) => n.kind !== "folder");
  const visibleNonFolderIds = new Set(nonFolders.map((n) => n.id));
  const groupStats = new Map<
    string,
    { readonly title: string; count: number; severity: AtlasSeverity }
  >();
  const rawNodes: RawNode[] = rootNode ? [toRawNode(rootNode, null)] : [];

  for (const node of nonFolders) {
    const ancestor = nearestVisibleAncestor(node, byId, visibleNonFolderIds);
    let parentId = ancestor;
    if (!parentId) {
      const spec = groupSpecFor(node, groupBy);
      parentId = spec.id;
      const stat = groupStats.get(spec.id) ?? { title: spec.title, count: 0, severity: "ok" };
      stat.count += 1;
      stat.severity = worstSeverity(stat.severity, node.severity);
      groupStats.set(spec.id, stat);
    }
    rawNodes.push(toRawNode(node, parentId));
  }

  for (const [id, stat] of [...groupStats.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    rawNodes.push({
      id,
      kind: "folder",
      subtype: null,
      title: stat.title,
      subtitle: `${stat.count} items`,
      severity: stat.severity,
      badges: [],
      parentId: ROOT_ID,
      issues: new Set<AtlasIssueKey>(),
      apiTone: null,
      hotspotScore: 0,
      isDead: false,
      isGod: false,
    });
  }
  return rawNodes;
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
  filter: Omit<AtlasViewFilter, "activeIssues" | "query"> & {
    readonly matched: ReadonlySet<string> | null;
  },
): AtlasGraph {
  const byId = new Map(raw.rawNodes.map((n) => [n.id, n]));
  const visibleNodes = raw.rawNodes.filter((node) =>
    isNodeVisible(node, byId, filter, filter.matched),
  );
  const rawNodes =
    filter.groupBy === "folders"
      ? buildFolderGrouped(visibleNodes, byId)
      : buildDynamicGrouped(visibleNodes, byId, filter.groupBy);
  const rawIds = new Set(rawNodes.map((n) => n.id));
  const depEdges = remapDepEdges(raw.depEdges, byId, rawIds);
  return layoutPhysicsGraph(rawNodes, depEdges);
}

export function buildViewGraph(baseGraph: AtlasGraph, filter: AtlasViewFilter): ViewGraphResult {
  const byId = new Map(baseGraph.nodes.map((n) => [n.id, n]));
  const childKindCounts = computeChildKindCounts(baseGraph.nodes, byId);
  const matched = matchingNodeIds(baseGraph, filter.activeIssues, filter.query);
  const graph = buildViewGraphFromRaw(
    { rawNodes: baseGraph.nodes, depEdges: baseGraph.depEdges },
    {
      visibleKinds: filter.visibleKinds,
      groupBy: filter.groupBy,
      hideTests: filter.hideTests,
      focusMode: filter.focusMode,
      localOverrides: filter.localOverrides,
      matched,
    },
  );
  return {
    graph,
    highlightedNodes: filter.focusMode ? null : matched,
    childKindCounts,
  };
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
    readonly selectedNodeId: string | null;
    readonly hoveredNodeId?: string | null;
    readonly blastEdgeIds: ReadonlySet<string> | null;
    readonly activeIssues: ReadonlySet<AtlasIssueKey>;
    readonly edgeLayer?: AtlasEdgeLayer;
  },
): { readonly scene: Scene; readonly markedEdges: ReadonlySet<string> } {
  const {
    selectedNodeId,
    hoveredNodeId = null,
    blastEdgeIds,
    activeIssues,
    edgeLayer = "focus",
  } = options;
  const visibleIds = new Set<string>();
  const focusId = selectedNodeId ?? hoveredNodeId;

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
    if (focusId && (edge.from === focusId || edge.to === focusId)) {
      visibleIds.add(edge.id);
      continue;
    }
    if (blastEdgeIds?.has(edge.id)) {
      visibleIds.add(edge.id);
      continue;
    }
    if (activeIssues.size > 0 && isIssueEdgeVisible(edge, activeIssues)) {
      visibleIds.add(edge.id);
    }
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

export function applyNodeOffsets(
  graph: AtlasGraph,
  offsets: ReadonlyMap<string, Point>,
): AtlasGraph {
  if (offsets.size === 0) return graph;
  const rects = new Map<string, Rect>();
  const nodes: AtlasGraphNode[] = [];
  for (const node of graph.nodes) {
    const delta = offsets.get(node.id);
    const rect = delta
      ? { ...node.rect, x: node.rect.x + delta.x, y: node.rect.y + delta.y }
      : node.rect;
    rects.set(node.id, rect);
    nodes.push({ ...node, rect });
  }
  const allMeta = new Map(graph.depEdges.map((e) => [e.id, e]));
  const edges = graph.scene.edges.map((edge) => {
    const data = allMeta.get(edge.id);
    if (!data) return edge;
    const fb = rects.get(data.from) ?? edge.fromBox;
    const tb = rects.get(data.to) ?? edge.toBox;
    return {
      ...edge,
      from: { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 },
      to: { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 },
      fromBox: fb,
      toBox: tb,
    };
  });
  return {
    ...graph,
    nodes,
    scene: { ...graph.scene, edges },
  };
}
