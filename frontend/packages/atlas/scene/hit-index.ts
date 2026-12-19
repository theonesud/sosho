import type { Point, Rect } from "../../../shell/canvas/scene";
import { pointInPolygon } from "./hulls";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasHull,
  AtlasZoomScale,
} from "./types";

const SYMBOL_CELL = 120;
const HULL_CELL = 240;

export interface CurvePoints {
  readonly from: Point;
  readonly cp1: Point;
  readonly cp2: Point;
  readonly to: Point;
}

export interface GraphRenderIndex {
  readonly nodeById: ReadonlyMap<string, AtlasGraphNode>;
  readonly hullById: ReadonlyMap<string, AtlasHull>;
  readonly folderHulls: readonly AtlasHull[];
  readonly fileHulls: readonly AtlasHull[];
  readonly symbolContainerHulls: readonly AtlasHull[];
  readonly symbolNodes: readonly AtlasGraphNode[];
  readonly neighborsById: ReadonlyMap<string, readonly string[]>;
  readonly edgesByNodeId: ReadonlyMap<string, readonly AtlasGraphEdge[]>;
  readonly edgesByContainerId: ReadonlyMap<string, readonly AtlasGraphEdge[]>;
  readonly memberSetByHullId: ReadonlyMap<string, ReadonlySet<string>>;
  readonly curveByEdgeId: ReadonlyMap<string, CurvePoints>;
  readonly symbolGrid: ReadonlyMap<string, readonly AtlasGraphNode[]>;
  readonly fileHullGrid: ReadonlyMap<string, readonly AtlasHull[]>;
}

export type HitTarget =
  | { readonly kind: "node"; readonly node: AtlasGraphNode }
  | { readonly kind: "edge"; readonly edge: AtlasGraphEdge }
  | null;

export function scaleForZoom(k: number): AtlasZoomScale {
  if (k < 0.45) return "overview";
  if (k < 0.85) return "mid";
  if (k < 1.35) return "close";
  return "deep";
}

export function isSymbolVisibleAtScale(
  node: AtlasGraphNode,
  index: GraphRenderIndex,
  scale: AtlasZoomScale,
): boolean {
  if (scale === "overview") return false;
  if (scale === "mid") {
    if (node.isLocal) return false;
    if (node.kind !== "type" && node.kind !== "function") return false;
    const parent = node.parentId ? index.nodeById.get(node.parentId) : undefined;
    return parent?.kind === "file";
  }
  if (scale === "close") return !node.isLocal;
  return true;
}

export function edgeCurve(fromRect: Rect, toRect: Rect): CurvePoints {
  const from = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height / 2 };
  const to = { x: toRect.x + toRect.width / 2, y: toRect.y + toRect.height / 2 };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const dist = Math.hypot(dx, dy) || 1;
  const bend = Math.min(90, dist * 0.22);
  const nx = -dy / dist;
  const ny = dx / dist;
  return {
    from,
    cp1: { x: from.x + dx * 0.33 + nx * bend, y: from.y + dy * 0.33 + ny * bend },
    cp2: { x: from.x + dx * 0.67 + nx * bend, y: from.y + dy * 0.67 + ny * bend },
    to,
  };
}

export function evalBezier(curve: CurvePoints, t: number): Point {
  const mt = 1 - t;
  const mt2 = mt * mt;
  const t2 = t * t;
  return {
    x:
      mt2 * mt * curve.from.x +
      3 * mt2 * t * curve.cp1.x +
      3 * mt * t2 * curve.cp2.x +
      t2 * t * curve.to.x,
    y:
      mt2 * mt * curve.from.y +
      3 * mt2 * t * curve.cp1.y +
      3 * mt * t2 * curve.cp2.y +
      t2 * t * curve.to.y,
  };
}

function pointInRect(pt: Point, rect: Rect): boolean {
  return (
    pt.x >= rect.x && pt.x <= rect.x + rect.width && pt.y >= rect.y && pt.y <= rect.y + rect.height
  );
}

function insertRectCells<T>(grid: Map<string, T[]>, rect: Rect, cellSize: number, item: T): void {
  const minX = Math.floor(rect.x / cellSize);
  const maxX = Math.floor((rect.x + rect.width) / cellSize);
  const minY = Math.floor(rect.y / cellSize);
  const maxY = Math.floor((rect.y + rect.height) / cellSize);
  for (let gx = minX; gx <= maxX; gx += 1) {
    for (let gy = minY; gy <= maxY; gy += 1) {
      const key = `${gx},${gy}`;
      const bucket = grid.get(key);
      if (bucket) bucket.push(item);
      else grid.set(key, [item]);
    }
  }
}

function buildNeighborMap(depEdges: readonly AtlasGraphEdge[]): Map<string, readonly string[]> {
  const adj = new Map<string, Set<string>>();
  for (const edge of depEdges) {
    let fromSet = adj.get(edge.from);
    if (!fromSet) {
      fromSet = new Set();
      adj.set(edge.from, fromSet);
    }
    fromSet.add(edge.to);
    let toSet = adj.get(edge.to);
    if (!toSet) {
      toSet = new Set();
      adj.set(edge.to, toSet);
    }
    toSet.add(edge.from);
  }
  const result = new Map<string, readonly string[]>();
  for (const [id, set] of adj) {
    result.set(id, [...set]);
  }
  return result;
}

export function buildGraphRenderIndex(graph: AtlasGraph): GraphRenderIndex {
  const hullById = new Map<string, AtlasHull>();
  const folderHulls: AtlasHull[] = [];
  const fileHulls: AtlasHull[] = [];
  const symbolContainerHulls: AtlasHull[] = [];
  const fileHullGrid = new Map<string, AtlasHull[]>();
  const memberSetByHullId = new Map<string, ReadonlySet<string>>();

  for (const hull of graph.hulls) {
    hullById.set(hull.id, hull);
    memberSetByHullId.set(hull.id, new Set([hull.id, ...hull.memberIds]));
    if (hull.kind === "folder") {
      folderHulls.push(hull);
    } else if (hull.kind === "file") {
      fileHulls.push(hull);
      insertRectCells(fileHullGrid, hull.bounds, HULL_CELL, hull);
    } else {
      symbolContainerHulls.push(hull);
    }
  }
  folderHulls.sort((a, b) => {
    const da = a.depth ?? 0;
    const db = b.depth ?? 0;
    if (da !== db) return da - db;
    return b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height;
  });
  fileHulls.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  symbolContainerHulls.sort(
    (a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height,
  );

  const nodeById = new Map<string, AtlasGraphNode>();
  const symbolNodes: AtlasGraphNode[] = [];
  const symbolGrid = new Map<string, AtlasGraphNode[]>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
    if (node.kind !== "folder" && node.kind !== "file" && !hullById.has(node.id)) {
      symbolNodes.push(node);
      insertRectCells(symbolGrid, node.rect, SYMBOL_CELL, node);
    }
  }

  const edgesByNodeId = new Map<string, AtlasGraphEdge[]>();
  const curveByEdgeId = new Map<string, CurvePoints>();
  for (const edge of graph.depEdges) {
    const fromList = edgesByNodeId.get(edge.from);
    if (fromList) fromList.push(edge);
    else edgesByNodeId.set(edge.from, [edge]);

    const toList = edgesByNodeId.get(edge.to);
    if (toList) toList.push(edge);
    else edgesByNodeId.set(edge.to, [edge]);

    const fn = nodeById.get(edge.from);
    const tn = nodeById.get(edge.to);
    if (fn && tn) {
      curveByEdgeId.set(edge.id, edgeCurve(fn.rect, tn.rect));
    }
  }

  const edgesByContainerId = new Map<string, AtlasGraphEdge[]>();
  for (const hull of graph.hulls) {
    const members = memberSetByHullId.get(hull.id);
    if (!members) continue;
    const seen = new Set<string>();
    const list: AtlasGraphEdge[] = [];
    for (const memberId of members) {
      for (const edge of edgesByNodeId.get(memberId) ?? []) {
        if (seen.has(edge.id)) continue;
        const fromIn = members.has(edge.from);
        const toIn = members.has(edge.to);
        if (fromIn === toIn) continue;
        seen.add(edge.id);
        list.push(edge);
      }
    }
    edgesByContainerId.set(hull.id, list);
  }

  return {
    nodeById,
    hullById,
    folderHulls,
    fileHulls,
    symbolContainerHulls,
    symbolNodes,
    neighborsById: buildNeighborMap(graph.depEdges),
    edgesByNodeId,
    edgesByContainerId,
    memberSetByHullId,
    curveByEdgeId,
    symbolGrid,
    fileHullGrid,
  };
}

export function refreshGraphRenderIndex(
  prev: GraphRenderIndex,
  graph: AtlasGraph,
  rebuildSpatial: boolean,
): GraphRenderIndex {
  const hullById = new Map<string, AtlasHull>();
  const folderHulls: AtlasHull[] = [];
  const fileHulls: AtlasHull[] = [];
  const symbolContainerHulls: AtlasHull[] = [];
  const fileHullGrid = rebuildSpatial ? new Map<string, AtlasHull[]>() : null;

  for (const hull of graph.hulls) {
    hullById.set(hull.id, hull);
    if (hull.kind === "folder") {
      folderHulls.push(hull);
    } else if (hull.kind === "file") {
      fileHulls.push(hull);
      if (fileHullGrid) insertRectCells(fileHullGrid, hull.bounds, HULL_CELL, hull);
    } else {
      symbolContainerHulls.push(hull);
    }
  }
  folderHulls.sort((a, b) => {
    const da = a.depth ?? 0;
    const db = b.depth ?? 0;
    if (da !== db) return da - db;
    return b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height;
  });
  fileHulls.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  symbolContainerHulls.sort(
    (a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height,
  );

  const nodeById = new Map<string, AtlasGraphNode>();
  const symbolNodes: AtlasGraphNode[] = [];
  const symbolGrid = rebuildSpatial ? new Map<string, AtlasGraphNode[]>() : null;
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
    if (node.kind !== "folder" && node.kind !== "file" && !hullById.has(node.id)) {
      symbolNodes.push(node);
      if (symbolGrid) insertRectCells(symbolGrid, node.rect, SYMBOL_CELL, node);
    }
  }

  const curveByEdgeId = new Map<string, CurvePoints>();
  for (const edge of graph.depEdges) {
    const fn = nodeById.get(edge.from);
    const tn = nodeById.get(edge.to);
    if (fn && tn) curveByEdgeId.set(edge.id, edgeCurve(fn.rect, tn.rect));
  }

  return {
    nodeById,
    hullById,
    folderHulls,
    fileHulls,
    symbolContainerHulls,
    symbolNodes,
    neighborsById: prev.neighborsById,
    edgesByNodeId: prev.edgesByNodeId,
    edgesByContainerId: prev.edgesByContainerId,
    memberSetByHullId: prev.memberSetByHullId,
    curveByEdgeId,
    symbolGrid: symbolGrid ?? prev.symbolGrid,
    fileHullGrid: fileHullGrid ?? prev.fileHullGrid,
  };
}

export function hitTestSymbol(
  index: GraphRenderIndex,
  point: Point,
  zoom: number,
): AtlasGraphNode | null {
  const scale = scaleForZoom(zoom);
  if (scale === "overview") return null;
  const cx = Math.floor(point.x / SYMBOL_CELL);
  const cy = Math.floor(point.y / SYMBOL_CELL);
  const margin = Math.min(6, 4 / Math.max(0.2, zoom));
  let best: AtlasGraphNode | null = null;
  let bestDistSq = Number.POSITIVE_INFINITY;
  for (let ox = -1; ox <= 1; ox += 1) {
    for (let oy = -1; oy <= 1; oy += 1) {
      const bucket = index.symbolGrid.get(`${cx + ox},${cy + oy}`);
      if (!bucket) continue;
      for (const node of bucket) {
        if (!isSymbolVisibleAtScale(node, index, scale)) continue;
        const nx = node.rect.x + node.rect.width / 2;
        const ny = node.rect.y + node.rect.height / 2;
        const dx = point.x - nx;
        const dy = point.y - ny;
        const distSq = dx * dx + dy * dy;
        const r = (node.radius ?? 8) + margin;
        if (distSq <= r * r && distSq < bestDistSq) {
          bestDistSq = distSq;
          best = node;
        }
      }
    }
  }
  return best;
}

export function hitTestHullIndexed(
  index: GraphRenderIndex,
  point: Point,
  zoom = 1,
): AtlasHull | null {
  const scale = scaleForZoom(zoom);
  if (scale !== "overview") {
    for (let i = index.symbolContainerHulls.length - 1; i >= 0; i -= 1) {
      const hull = index.symbolContainerHulls[i];
      if (!hull) continue;
      const hullNode = index.nodeById.get(hull.id);
      if (hullNode && !isSymbolVisibleAtScale(hullNode, index, scale)) continue;
      if (pointInRect(point, hull.bounds) && pointInPolygon(point, hull.points)) {
        return hull;
      }
    }
  }
  const cx = Math.floor(point.x / HULL_CELL);
  const cy = Math.floor(point.y / HULL_CELL);
  for (let ox = -1; ox <= 1; ox += 1) {
    for (let oy = -1; oy <= 1; oy += 1) {
      const bucket = index.fileHullGrid.get(`${cx + ox},${cy + oy}`);
      if (!bucket) continue;
      for (let i = bucket.length - 1; i >= 0; i -= 1) {
        const hull = bucket[i];
        if (hull && pointInRect(point, hull.bounds) && pointInPolygon(point, hull.points)) {
          return hull;
        }
      }
    }
  }
  for (let i = index.folderHulls.length - 1; i >= 0; i -= 1) {
    const hull = index.folderHulls[i];
    if (hull && (hull.depth ?? 1) === 0) continue;
    if (hull && pointInRect(point, hull.bounds) && pointInPolygon(point, hull.points)) {
      return hull;
    }
  }
  return null;
}

function distToSegmentSq(pt: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) {
    const ex = pt.x - a.x;
    const ey = pt.y - a.y;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  const px = pt.x - (a.x + dx * t);
  const py = pt.y - (a.y + dy * t);
  return px * px + py * py;
}

export function hitTestEdgeIndexed(
  index: GraphRenderIndex,
  visibleEdges: readonly AtlasGraphEdge[],
  point: Point,
  zoom: number,
): AtlasGraphEdge | null {
  if (visibleEdges.length === 0) return null;
  const tolerance = Math.max(8, 10 / Math.max(0.05, zoom));
  const tolSq = tolerance * tolerance;
  const pad = 90 + tolerance;
  let bestEdge: AtlasGraphEdge | null = null;
  let bestDistSq = tolSq;
  for (const edge of visibleEdges) {
    const fromNode = index.nodeById.get(edge.from);
    const toNode = index.nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;
    const minX = Math.min(fromNode.rect.x, toNode.rect.x) - pad;
    const maxX =
      Math.max(fromNode.rect.x + fromNode.rect.width, toNode.rect.x + toNode.rect.width) + pad;
    const minY = Math.min(fromNode.rect.y, toNode.rect.y) - pad;
    const maxY =
      Math.max(fromNode.rect.y + fromNode.rect.height, toNode.rect.y + toNode.rect.height) + pad;
    if (point.x < minX || point.x > maxX || point.y < minY || point.y > maxY) continue;
    const curve = index.curveByEdgeId.get(edge.id) ?? edgeCurve(fromNode.rect, toNode.rect);
    let prev = evalBezier(curve, 0);
    for (let step = 1; step <= 20; step += 1) {
      const sample = evalBezier(curve, step / 20);
      const dSq = distToSegmentSq(point, prev, sample);
      if (dSq <= bestDistSq) {
        bestDistSq = dSq;
        bestEdge = edge;
      }
      prev = sample;
    }
  }
  return bestEdge;
}

export function hitTestScene(
  _graph: AtlasGraph,
  index: GraphRenderIndex,
  visibleEdges: readonly AtlasGraphEdge[],
  point: Point,
  zoom: number,
): HitTarget {
  if (scaleForZoom(zoom) !== "overview") {
    const hitSym = hitTestSymbol(index, point, zoom);
    if (hitSym) return { kind: "node", node: hitSym };
  }
  if (visibleEdges.length > 0) {
    const hitEdge = hitTestEdgeIndexed(index, visibleEdges, point, zoom);
    if (hitEdge) return { kind: "edge", edge: hitEdge };
  }
  const hitHull = hitTestHullIndexed(index, point, zoom);
  if (hitHull) {
    const hullNode = index.nodeById.get(hitHull.id);
    if (hullNode) return { kind: "node", node: hullNode };
  }
  return null;
}
