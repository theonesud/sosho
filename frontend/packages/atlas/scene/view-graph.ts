import { isTestUnit } from "../model/labels";
import { layoutTreeGraph, type RawNode } from "./dagre";
import { matchingNodeIds } from "./layout";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasGroupBy,
  AtlasIssueKey,
  AtlasNodeKind,
  AtlasSeverity,
  AtlasViewFilter,
} from "./types";

const ROOT_ID = "root:sosho";

export const DEFAULT_VISIBLE_KINDS: ReadonlySet<AtlasNodeKind> = new Set(["folder", "file"]);

export interface ViewGraphResult {
  readonly graph: AtlasGraph;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly childKindCounts: ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>>;
}

export function isTestNode(node: AtlasGraphNode): boolean {
  if (node.unit && (isTestUnit(node.unit) || node.unit.endsWith(":tests"))) return true;
  const target = node.filePath ?? node.id;
  return /(\.test\.|\.spec\.|\/tests\/|:tests$|test_[^/]+\.py$)/.test(target);
}

export function featureBucketOf(node: AtlasGraphNode): string {
  const raw = node.unit ?? node.filePath ?? node.id;
  const pkgMatch = /^(?:frontend|backend)\/(?:packages|routes|database)\/([^/:]+)/.exec(raw);
  if (pkgMatch?.[1]) return pkgMatch[1];
  const parts = raw
    .replace(/:tests$/, "")
    .split("/")
    .filter(Boolean);
  if (parts.length >= 2 && (parts[0] === "frontend" || parts[0] === "backend")) {
    return parts[1] ?? raw;
  }
  return parts[0] ?? "root";
}

function emptyCounts(): Record<AtlasNodeKind, number> {
  return { folder: 0, file: 0, class: 0, function: 0, variable: 0 };
}

function computeChildKindCounts(
  baseGraph: AtlasGraph,
  byId: ReadonlyMap<string, AtlasGraphNode>,
): ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>> {
  const counts = new Map<string, Record<AtlasNodeKind, number>>();
  for (const node of baseGraph.nodes) {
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

function isNodeVisible(
  node: AtlasGraphNode,
  byId: ReadonlyMap<string, AtlasGraphNode>,
  filter: AtlasViewFilter,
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

function toRawNode(node: AtlasGraphNode, parentId: string | null): RawNode {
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
  };
}

function nearestVisibleAncestor(
  node: AtlasGraphNode,
  byId: ReadonlyMap<string, AtlasGraphNode>,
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
  node: AtlasGraphNode,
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
  visibleNodes: readonly AtlasGraphNode[],
  byId: ReadonlyMap<string, AtlasGraphNode>,
): { readonly rawNodes: RawNode[]; readonly treeEdges: AtlasGraphEdge[] } {
  const visibleIds = new Set(visibleNodes.map((n) => n.id));
  const rawNodes: RawNode[] = [];
  const treeEdges: AtlasGraphEdge[] = [];
  for (const node of visibleNodes) {
    const parentId = node.id === ROOT_ID ? null : nearestVisibleAncestor(node, byId, visibleIds);
    rawNodes.push(toRawNode(node, parentId));
    if (parentId) {
      treeEdges.push({
        id: `tree:${parentId}->${node.id}`,
        kind: "tree",
        from: parentId,
        to: node.id,
        label: "",
        severity: "ok",
        detail: `${parentId} / ${node.id}`,
      });
    }
  }
  return { rawNodes, treeEdges };
}

function worstSeverity(a: AtlasSeverity, b: AtlasSeverity): AtlasSeverity {
  if (a === "danger" || b === "danger") return "danger";
  if (a === "warning" || b === "warning") return "warning";
  return "ok";
}

function buildDynamicGrouped(
  visibleNodes: readonly AtlasGraphNode[],
  byId: ReadonlyMap<string, AtlasGraphNode>,
  groupBy: Exclude<AtlasGroupBy, "folders">,
): { readonly rawNodes: RawNode[]; readonly treeEdges: AtlasGraphEdge[] } {
  const rootNode = byId.get(ROOT_ID);
  const nonFolders = visibleNodes.filter((n) => n.kind !== "folder");
  const visibleNonFolderIds = new Set(nonFolders.map((n) => n.id));
  const groupStats = new Map<
    string,
    { readonly title: string; count: number; severity: AtlasSeverity }
  >();
  const rawNodes: RawNode[] = rootNode ? [toRawNode(rootNode, null)] : [];
  const treeEdges: AtlasGraphEdge[] = [];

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
    treeEdges.push({
      id: `tree:${parentId}->${node.id}`,
      kind: "tree",
      from: parentId,
      to: node.id,
      label: "",
      severity: "ok",
      detail: `${parentId} / ${node.id}`,
    });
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
    treeEdges.push({
      id: `tree:${ROOT_ID}->${id}`,
      kind: "tree",
      from: ROOT_ID,
      to: id,
      label: "",
      severity: "ok",
      detail: `${ROOT_ID} / ${id}`,
    });
  }
  return { rawNodes, treeEdges };
}

function resolveVisibleEndpoint(
  id: string,
  byId: ReadonlyMap<string, AtlasGraphNode>,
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
  byId: ReadonlyMap<string, AtlasGraphNode>,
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

export function buildViewGraph(baseGraph: AtlasGraph, filter: AtlasViewFilter): ViewGraphResult {
  const byId = new Map(baseGraph.nodes.map((n) => [n.id, n]));
  const childKindCounts = computeChildKindCounts(baseGraph, byId);
  const matched = matchingNodeIds(baseGraph, filter.activeIssues, filter.query);
  const visibleNodes = baseGraph.nodes.filter((node) => isNodeVisible(node, byId, filter, matched));

  const { rawNodes, treeEdges } =
    filter.groupBy === "folders"
      ? buildFolderGrouped(visibleNodes, byId)
      : buildDynamicGrouped(visibleNodes, byId, filter.groupBy);

  const rawIds = new Set(rawNodes.map((n) => n.id));
  const depEdges = remapDepEdges(baseGraph.depEdges, byId, rawIds);
  const graph = layoutTreeGraph(rawNodes, treeEdges, depEdges);
  return {
    graph,
    highlightedNodes: filter.focusMode ? null : matched,
    childKindCounts,
  };
}
