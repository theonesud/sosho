import dagre from "@dagrejs/dagre";
import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode } from "./types";

const NODE_WIDTH = 264;
const NODE_HEIGHT = 112;
const MARGIN = 64;
const ZONE_GAP_X = 140;
const ZONE_GAP_Y = 96;

export type RawNode = Omit<AtlasGraphNode, "rect">;

function anchorBottom(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
}

function anchorTop(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y };
}

function runDagre(
  rawNodes: readonly RawNode[],
  rawEdges: readonly AtlasGraphEdge[],
): {
  readonly rects: Map<string, Rect>;
  readonly vias: Map<string, readonly Point[]>;
  readonly width: number;
  readonly height: number;
} {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: "TB",
    ranker: "network-simplex",
    nodesep: 52,
    ranksep: 88,
    edgesep: 24,
    marginx: MARGIN,
    marginy: MARGIN,
  });
  graph.setDefaultEdgeLabel(() => ({}));

  for (const node of rawNodes) {
    graph.setNode(node.id, { width: NODE_WIDTH, height: NODE_HEIGHT });
  }
  const nodeIds = new Set(rawNodes.map((n) => n.id));
  const validEdges = rawEdges.filter(
    (edge) => edge.from !== edge.to && nodeIds.has(edge.from) && nodeIds.has(edge.to),
  );
  for (const edge of validEdges) {
    graph.setEdge(edge.from, edge.to);
  }
  dagre.layout(graph);

  const rects = new Map<string, Rect>();
  let maxX = MARGIN * 2 + NODE_WIDTH;
  let maxY = MARGIN * 2 + NODE_HEIGHT;

  for (const raw of rawNodes) {
    const pos = graph.node(raw.id);
    const rect: Rect = {
      x: Math.round(pos.x - NODE_WIDTH / 2),
      y: Math.round(pos.y - NODE_HEIGHT / 2),
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    };
    rects.set(raw.id, rect);
    maxX = Math.max(maxX, rect.x + rect.width + MARGIN);
    maxY = Math.max(maxY, rect.y + rect.height + MARGIN);
  }

  const vias = new Map<string, readonly Point[]>();
  for (const edge of validEdges) {
    const routed = graph.edge(edge.from, edge.to);
    if (routed && Array.isArray(routed.points) && routed.points.length > 2) {
      vias.set(
        edge.id,
        routed.points.slice(1, -1).map((p: Point) => ({ x: Math.round(p.x), y: Math.round(p.y) })),
      );
    }
  }
  return { rects, vias, width: maxX, height: maxY };
}

function finalize(
  rawNodes: readonly RawNode[],
  rawEdges: readonly AtlasGraphEdge[],
  rects: ReadonlyMap<string, Rect>,
  vias: ReadonlyMap<string, readonly Point[]>,
): AtlasGraph {
  const sceneNodes = new Map<string, SceneNode>();
  const nodes: AtlasGraphNode[] = [];
  let maxX = MARGIN * 2 + NODE_WIDTH;
  let maxY = MARGIN * 2 + NODE_HEIGHT;

  for (const raw of rawNodes) {
    const rect = rects.get(raw.id);
    if (!rect) continue;
    sceneNodes.set(raw.id, { id: raw.id, rect, boxable: true });
    nodes.push({ ...raw, rect });
    maxX = Math.max(maxX, rect.x + rect.width + MARGIN);
    maxY = Math.max(maxY, rect.y + rect.height + MARGIN);
  }

  const validEdges: AtlasGraphEdge[] = [];
  const sceneEdges: SceneEdge[] = [];
  const markedEdges = new Set<string>();
  for (const edge of rawEdges) {
    if (edge.from === edge.to) continue;
    const fromBox = rects.get(edge.from);
    const toBox = rects.get(edge.to);
    if (!fromBox || !toBox) continue;
    validEdges.push(edge);
    if (edge.severity !== "ok") markedEdges.add(edge.id);
    const via = vias.get(edge.id) ?? [];
    sceneEdges.push({
      id: edge.id,
      from: anchorBottom(fromBox),
      to: anchorTop(toBox),
      via,
      blend: via.length > 0 ? 1 : 0,
      fromBox,
      toBox,
      selectable: true,
      inner: false,
      dangling: false,
    });
  }

  const scene: Scene = {
    nodes: sceneNodes,
    edges: sceneEdges,
    anchors: [],
    bounds: { x: 0, y: 0, width: maxX, height: maxY },
  };
  return { scene, nodes, edges: validEdges, markedEdges };
}

export function layoutGraph(
  rawNodes: readonly RawNode[],
  rawEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
  const { rects, vias } = runDagre(rawNodes, rawEdges);
  return finalize(rawNodes, rawEdges, rects, vias);
}

export function layoutClusteredGraph(
  rawNodes: readonly RawNode[],
  rawEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
  const frontend = rawNodes.filter((n) => n.id.startsWith("frontend"));
  const backend = rawNodes.filter((n) => n.id.startsWith("backend"));
  const other = rawNodes.filter((n) => !n.id.startsWith("frontend") && !n.id.startsWith("backend"));

  const rects = new Map<string, Rect>();
  const vias = new Map<string, readonly Point[]>();

  const feLayout = frontend.length > 0 ? runDagre(frontend, rawEdges) : null;
  const beLayout = backend.length > 0 ? runDagre(backend, rawEdges) : null;

  const feWidth = feLayout ? feLayout.width - MARGIN : 0;
  const beOffsetX = feLayout ? feWidth + ZONE_GAP_X : 0;
  let mainBottom = MARGIN;

  if (feLayout) {
    for (const [id, rect] of feLayout.rects) {
      rects.set(id, rect);
      mainBottom = Math.max(mainBottom, rect.y + rect.height);
    }
    for (const [id, pts] of feLayout.vias) vias.set(id, pts);
  }
  if (beLayout) {
    for (const [id, rect] of beLayout.rects) {
      const shifted = { ...rect, x: rect.x + beOffsetX };
      rects.set(id, shifted);
      mainBottom = Math.max(mainBottom, shifted.y + shifted.height);
    }
    for (const [id, pts] of beLayout.vias) {
      vias.set(
        id,
        pts.map((p) => ({ x: p.x + beOffsetX, y: p.y })),
      );
    }
  }

  if (other.length > 0) {
    const startY = mainBottom + ZONE_GAP_Y;
    for (let i = 0; i < other.length; i += 1) {
      const node = other[i];
      if (!node) continue;
      rects.set(node.id, {
        x: MARGIN + i * (NODE_WIDTH + 40),
        y: startY,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      });
    }
  }

  return finalize(rawNodes, rawEdges, rects, vias);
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

  const edges = graph.scene.edges.map((edge) => {
    const data = graph.edges.find((item) => item.id === edge.id);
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
