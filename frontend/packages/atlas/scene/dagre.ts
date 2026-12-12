import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasIssueKey,
  AtlasNodeKind,
} from "./types";

const NODE_DIMENSIONS: Readonly<
  Record<AtlasNodeKind, { readonly width: number; readonly height: number }>
> = {
  folder: { width: 184, height: 54 },
  file: { width: 160, height: 44 },
  class: { width: 136, height: 36 },
  function: { width: 124, height: 30 },
  variable: { width: 112, height: 26 },
};

const MARGIN = 64;
const TREE_H_GAP = 18;
const TREE_V_GAP = 56;
const GRID_H_GAP = 14;
const GRID_V_GAP = 16;
const ROW_V_GAP = 36;
const LEAF_WRAP_MIN = 4;

function rowMaxWidth(id: string, kind: AtlasNodeKind): number {
  if (id === "root:sosho") return 20000;
  if (kind === "folder") return 7200;
  return 2400;
}

export type RawNode = Omit<AtlasGraphNode, "rect">;

interface BoxSize {
  readonly width: number;
  readonly height: number;
}

interface SubtreeMeasure {
  readonly width: number;
  readonly height: number;
  readonly branchRows: readonly (readonly string[])[];
  readonly leaves: readonly string[];
  readonly leafCols: number;
}

function anchorBottom(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
}

function anchorTop(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y };
}

function nodeSize(kind: AtlasNodeKind): BoxSize {
  return NODE_DIMENSIONS[kind];
}

function toSceneEdge(
  edge: AtlasGraphEdge,
  fromBox: Rect,
  toBox: Rect,
  via: readonly Point[] = [],
): SceneEdge {
  return {
    id: edge.id,
    from: anchorBottom(fromBox),
    to: anchorTop(toBox),
    via,
    blend: via.length > 0 ? 1 : 0,
    fromBox,
    toBox,
    selectable: edge.kind !== "tree",
    inner: edge.kind === "tree",
    dangling: false,
  };
}

function finalize(
  rawNodes: readonly RawNode[],
  treeEdges: readonly AtlasGraphEdge[],
  depEdges: readonly AtlasGraphEdge[],
  rects: ReadonlyMap<string, Rect>,
): AtlasGraph {
  const sceneNodes = new Map<string, SceneNode>();
  const nodes: AtlasGraphNode[] = [];
  let maxX = MARGIN * 2 + NODE_DIMENSIONS.folder.width;
  let maxY = MARGIN * 2 + NODE_DIMENSIONS.folder.height;

  for (const raw of rawNodes) {
    const rect = rects.get(raw.id);
    if (!rect) continue;
    sceneNodes.set(raw.id, { id: raw.id, rect, boxable: true });
    nodes.push({ ...raw, rect });
    maxX = Math.max(maxX, rect.x + rect.width + MARGIN);
    maxY = Math.max(maxY, rect.y + rect.height + MARGIN);
  }

  const validTree: AtlasGraphEdge[] = [];
  const validDeps: AtlasGraphEdge[] = [];
  const sceneEdges: SceneEdge[] = [];
  const markedEdges = new Set<string>();

  for (const edge of treeEdges) {
    const fromBox = rects.get(edge.from);
    const toBox = rects.get(edge.to);
    if (!fromBox || !toBox || edge.from === edge.to) continue;
    validTree.push(edge);
    sceneEdges.push(toSceneEdge(edge, fromBox, toBox));
  }

  for (const edge of depEdges) {
    const fromBox = rects.get(edge.from);
    const toBox = rects.get(edge.to);
    if (!fromBox || !toBox || edge.from === edge.to) continue;
    validDeps.push(edge);
    if (edge.severity !== "ok") markedEdges.add(edge.id);
    sceneEdges.push(toSceneEdge(edge, fromBox, toBox));
  }

  const scene: Scene = {
    nodes: sceneNodes,
    edges: sceneEdges,
    anchors: [],
    bounds: { x: 0, y: 0, width: maxX, height: maxY },
  };
  return { scene, nodes, edges: validTree, depEdges: validDeps, markedEdges };
}

function packRows(
  items: readonly string[],
  measures: ReadonlyMap<string, SubtreeMeasure>,
  maxRowWidth: number,
): readonly (readonly string[])[] {
  const rows: string[][] = [];
  let current: string[] = [];
  let rowWidth = 0;

  for (const item of items) {
    const itemWidth = measures.get(item)?.width ?? NODE_DIMENSIONS.file.width;
    const gap = current.length > 0 ? TREE_H_GAP : 0;
    if (current.length > 0 && rowWidth + gap + itemWidth > maxRowWidth) {
      rows.push(current);
      current = [item];
      rowWidth = itemWidth;
    } else {
      current.push(item);
      rowWidth += gap + itemWidth;
    }
  }
  if (current.length > 0) rows.push(current);
  return rows;
}

function measureSubtree(
  id: string,
  nodeMap: ReadonlyMap<string, RawNode>,
  children: ReadonlyMap<string, readonly string[]>,
  measures: Map<string, SubtreeMeasure>,
): SubtreeMeasure {
  const cached = measures.get(id);
  if (cached) return cached;
  const self = nodeMap.get(id);
  const selfBox = nodeSize(self?.kind ?? "file");
  const kids = children.get(id) ?? [];

  if (kids.length === 0) {
    const leafMeasure: SubtreeMeasure = {
      width: selfBox.width,
      height: selfBox.height,
      branchRows: [],
      leaves: [],
      leafCols: 0,
    };
    measures.set(id, leafMeasure);
    return leafMeasure;
  }

  const branches: string[] = [];
  const leaves: string[] = [];
  for (const kid of kids) {
    if ((children.get(kid)?.length ?? 0) > 0) branches.push(kid);
    else leaves.push(kid);
  }

  const useLeafGrid = leaves.length >= LEAF_WRAP_MIN;
  const rowItems = useLeafGrid ? branches : kids;
  for (const item of rowItems) measureSubtree(item, nodeMap, children, measures);
  const branchRows = packRows(rowItems, measures, rowMaxWidth(id, self?.kind ?? "file"));

  let contentWidth = 0;
  let contentHeight = 0;
  for (let r = 0; r < branchRows.length; r += 1) {
    const row = branchRows[r] ?? [];
    let rw = 0;
    let rh = 0;
    for (let c = 0; c < row.length; c += 1) {
      const m = measures.get(row[c] ?? "");
      if (!m) continue;
      if (c > 0) rw += TREE_H_GAP;
      rw += m.width;
      rh = Math.max(rh, m.height);
    }
    contentWidth = Math.max(contentWidth, rw);
    if (r > 0) contentHeight += ROW_V_GAP;
    contentHeight += rh;
  }

  const leafCols = useLeafGrid ? Math.min(5, Math.max(2, Math.ceil(Math.sqrt(leaves.length)))) : 0;
  if (useLeafGrid && leaves.length > 0) {
    const leafKind = nodeMap.get(leaves[0] ?? "")?.kind ?? "function";
    const leafBox = nodeSize(leafKind);
    const gridW = leafCols * leafBox.width + (leafCols - 1) * GRID_H_GAP;
    const gridRows = Math.ceil(leaves.length / leafCols);
    const gridH = gridRows * leafBox.height + (gridRows - 1) * GRID_V_GAP;
    contentWidth = Math.max(contentWidth, gridW);
    if (branchRows.length > 0) contentHeight += ROW_V_GAP;
    contentHeight += gridH;
  }

  const total: SubtreeMeasure = {
    width: Math.max(selfBox.width, contentWidth),
    height: selfBox.height + TREE_V_GAP + contentHeight,
    branchRows,
    leaves: useLeafGrid ? leaves : [],
    leafCols,
  };
  measures.set(id, total);
  return total;
}

function placeSubtree(
  id: string,
  left: number,
  top: number,
  nodeMap: ReadonlyMap<string, RawNode>,
  measures: ReadonlyMap<string, SubtreeMeasure>,
  rects: Map<string, Rect>,
): void {
  const self = nodeMap.get(id);
  const selfBox = nodeSize(self?.kind ?? "file");
  const measure = measures.get(id);
  const span = measure?.width ?? selfBox.width;
  rects.set(id, {
    x: Math.round(left + (span - selfBox.width) / 2),
    y: Math.round(top),
    width: selfBox.width,
    height: selfBox.height,
  });
  if (!measure) return;

  let cursorY = top + selfBox.height + TREE_V_GAP;
  for (const row of measure.branchRows) {
    let rowW = 0;
    let rowH = 0;
    for (let i = 0; i < row.length; i += 1) {
      const m = measures.get(row[i] ?? "");
      if (!m) continue;
      if (i > 0) rowW += TREE_H_GAP;
      rowW += m.width;
      rowH = Math.max(rowH, m.height);
    }
    let cursorX = left + (span - rowW) / 2;
    for (const item of row) {
      const m = measures.get(item);
      if (!m) continue;
      placeSubtree(item, cursorX, cursorY, nodeMap, measures, rects);
      cursorX += m.width + TREE_H_GAP;
    }
    cursorY += rowH + ROW_V_GAP;
  }

  if (measure.leaves.length > 0 && measure.leafCols > 0) {
    const leafKind = nodeMap.get(measure.leaves[0] ?? "")?.kind ?? "function";
    const leafBox = nodeSize(leafKind);
    const cols = measure.leafCols;
    const gridW = cols * leafBox.width + (cols - 1) * GRID_H_GAP;
    const gridLeft = left + (span - gridW) / 2;
    for (let i = 0; i < measure.leaves.length; i += 1) {
      const leaf = measure.leaves[i];
      if (!leaf) continue;
      const box = nodeSize(nodeMap.get(leaf)?.kind ?? leafKind);
      const col = i % cols;
      const row = Math.floor(i / cols);
      rects.set(leaf, {
        x: Math.round(gridLeft + col * (leafBox.width + GRID_H_GAP)),
        y: Math.round(cursorY + row * (leafBox.height + GRID_V_GAP)),
        width: box.width,
        height: box.height,
      });
    }
  }
}

export function layoutTreeGraph(
  rawNodes: readonly RawNode[],
  treeEdges: readonly AtlasGraphEdge[],
  depEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
  const nodeMap = new Map<string, RawNode>();
  for (const raw of rawNodes) nodeMap.set(raw.id, raw);

  const children = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const edge of treeEdges) {
    const list = children.get(edge.from) ?? [];
    list.push(edge.to);
    children.set(edge.from, list);
    hasParent.add(edge.to);
  }

  const roots = rawNodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id);
  const measures = new Map<string, SubtreeMeasure>();
  for (const root of roots) measureSubtree(root, nodeMap, children, measures);

  const rects = new Map<string, Rect>();
  let cursorX = MARGIN;
  for (const root of roots) {
    const m = measures.get(root);
    placeSubtree(root, cursorX, MARGIN, nodeMap, measures, rects);
    cursorX += (m?.width ?? NODE_DIMENSIONS.folder.width) + TREE_H_GAP * 2;
  }

  return finalize(rawNodes, treeEdges, depEdges, rects);
}

function isScenarioEdgeVisible(
  edge: AtlasGraphEdge,
  selectedNodeId: string | null,
  blastEdgeIds: ReadonlySet<string> | null,
  activeIssues: ReadonlySet<AtlasIssueKey>,
): boolean {
  if (selectedNodeId !== null && (edge.from === selectedNodeId || edge.to === selectedNodeId)) {
    return true;
  }
  if (blastEdgeIds?.has(edge.id)) return true;
  if (edge.kind === "api") {
    return (
      activeIssues.has("api_contracts") ||
      activeIssues.has("type_drift") ||
      activeIssues.has("broken_call")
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
    readonly blastEdgeIds: ReadonlySet<string> | null;
    readonly activeIssues: ReadonlySet<AtlasIssueKey>;
  },
): { readonly scene: Scene; readonly markedEdges: ReadonlySet<string> } {
  const { selectedNodeId, blastEdgeIds, activeIssues } = options;
  const visibleIds = new Set<string>(graph.edges.map((e) => e.id));
  for (const edge of graph.depEdges) {
    if (isScenarioEdgeVisible(edge, selectedNodeId, blastEdgeIds, activeIssues)) {
      visibleIds.add(edge.id);
    }
  }
  const sceneEdges = graph.scene.edges.filter((e) => visibleIds.has(e.id));
  const markedEdges = new Set<string>();
  for (const id of graph.markedEdges) {
    if (visibleIds.has(id)) markedEdges.add(id);
  }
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
  const sceneNodes = new Map<string, SceneNode>();
  const nodes: AtlasGraphNode[] = [];
  let maxX = graph.scene.bounds.width;
  let maxY = graph.scene.bounds.height;

  for (const node of graph.nodes) {
    const delta = offsets.get(node.id);
    const rect = delta
      ? { ...node.rect, x: node.rect.x + delta.x, y: node.rect.y + delta.y }
      : node.rect;
    rects.set(node.id, rect);
    sceneNodes.set(node.id, { id: node.id, rect, boxable: true });
    nodes.push({ ...node, rect });
    maxX = Math.max(maxX, rect.x + rect.width + MARGIN);
    maxY = Math.max(maxY, rect.y + rect.height + MARGIN);
  }

  const allMeta = new Map<string, AtlasGraphEdge>();
  for (const e of graph.edges) allMeta.set(e.id, e);
  for (const e of graph.depEdges) allMeta.set(e.id, e);

  const edges = graph.scene.edges.map((edge) => {
    const data = allMeta.get(edge.id);
    if (!data) return edge;
    const fromBox = rects.get(data.from) ?? edge.fromBox;
    const toBox = rects.get(data.to) ?? edge.toBox;
    const moved = offsets.has(data.from) || offsets.has(data.to);
    return {
      ...edge,
      from: anchorBottom(fromBox),
      to: anchorTop(toBox),
      via: moved ? [] : edge.via,
      blend: moved ? 0 : edge.blend,
      fromBox,
      toBox,
    };
  });

  return {
    ...graph,
    nodes,
    scene: {
      ...graph.scene,
      nodes: sceneNodes,
      edges,
      bounds: { ...graph.scene.bounds, width: maxX, height: maxY },
    },
  };
}
