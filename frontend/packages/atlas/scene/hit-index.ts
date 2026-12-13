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
  readonly symbolNodes: readonly AtlasGraphNode[];
  readonly neighborsById: ReadonlyMap<string, readonly string[]>;
  readonly symbolGrid: ReadonlyMap<string, readonly AtlasGraphNode[]>;
  readonly fileHullGrid: ReadonlyMap<string, readonly AtlasHull[]>;
}

export type HitTarget =
  | { readonly kind: "node"; readonly node: AtlasGraphNode }
  | { readonly kind: "edge"; readonly edge: AtlasGraphEdge }
  | null;

export function scaleForZoom(k: number): AtlasZoomScale {
  if (k < 0.45) return "overview";
  if (k < 1.0) return "files";
  return "symbols";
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
  const nodeById = new Map<string, AtlasGraphNode>();
  const symbolNodes: AtlasGraphNode[] = [];
  const symbolGrid = new Map<string, AtlasGraphNode[]>();
  for (const node of graph.nodes) {
    nodeById.set(node.id, node);
    if (node.kind !== "folder" && node.kind !== "file") {
      symbolNodes.push(node);
      insertRectCells(symbolGrid, node.rect, SYMBOL_CELL, node);
    }
  }

  const hullById = new Map<string, AtlasHull>();
  const folderHulls: AtlasHull[] = [];
  const fileHulls: AtlasHull[] = [];
  const fileHullGrid = new Map<string, AtlasHull[]>();
  for (const hull of graph.hulls) {
    hullById.set(hull.id, hull);
    if (hull.kind === "folder") {
      folderHulls.push(hull);
    } else {
      fileHulls.push(hull);
      insertRectCells(fileHullGrid, hull.bounds, HULL_CELL, hull);
    }
  }
  folderHulls.sort((a, b) => {
    const da = a.depth ?? 0;
    const db = b.depth ?? 0;
    if (da !== db) return da - db;
    return b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height;
  });
  fileHulls.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);

  return {
    nodeById,
    hullById,
    folderHulls,
    fileHulls,
    symbolNodes,
    neighborsById: buildNeighborMap(graph.depEdges),
    symbolGrid,
    fileHullGrid,
  };
}

export function hitTestSymbol(
  index: GraphRenderIndex,
  point: Point,
  zoom: number,
): AtlasGraphNode | null {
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

export function hitTestHullIndexed(index: GraphRenderIndex, point: Point): AtlasHull | null {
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
    if (hull && pointInRect(point, hull.bounds) && pointInPolygon(point, hull.points)) {
      return hull;
    }
  }
  return null;
}

export function hitTestEdgeIndexed(
  graph: AtlasGraph,
  index: GraphRenderIndex,
  visibleEdgeIds: ReadonlySet<string>,
  point: Point,
  zoom: number,
): AtlasGraphEdge | null {
  if (visibleEdgeIds.size === 0) return null;
  const tolerance = Math.min(12, 6 / Math.max(0.2, zoom));
  const tolSq = tolerance * tolerance;
  const pad = 90 + tolerance;
  for (const edge of graph.depEdges) {
    if (!visibleEdgeIds.has(edge.id)) continue;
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
    const curve = edgeCurve(fromNode.rect, toNode.rect);
    for (let step = 0; step <= 16; step += 1) {
      const sample = evalBezier(curve, step / 16);
      const dx = sample.x - point.x;
      const dy = sample.y - point.y;
      if (dx * dx + dy * dy <= tolSq) return edge;
    }
  }
  return null;
}

export function hitTestScene(
  graph: AtlasGraph,
  index: GraphRenderIndex,
  visibleEdgeIds: ReadonlySet<string>,
  point: Point,
  zoom: number,
): HitTarget {
  if (scaleForZoom(zoom) !== "overview") {
    const hitSym = hitTestSymbol(index, point, zoom);
    if (hitSym) return { kind: "node", node: hitSym };
  }
  if (visibleEdgeIds.size > 0) {
    const hitEdge = hitTestEdgeIndexed(graph, index, visibleEdgeIds, point, zoom);
    if (hitEdge) return { kind: "edge", edge: hitEdge };
  }
  const hitHull = hitTestHullIndexed(index, point);
  if (hitHull) {
    const hullNode = index.nodeById.get(hitHull.id);
    if (hullNode) return { kind: "node", node: hullNode };
  }
  return null;
}
