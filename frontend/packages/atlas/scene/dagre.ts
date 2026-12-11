import dagre from "@dagrejs/dagre";
import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode } from "./types";

const NODE_WIDTH = 248;
const NODE_HEIGHT = 96;
const MARGIN = 64;

export type RawNode = Omit<AtlasGraphNode, "rect">;

function anchorBottom(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
}

function anchorTop(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y };
}

export function layoutGraph(
  rawNodes: readonly RawNode[],
  rawEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "TB", nodesep: 36, ranksep: 64, marginx: MARGIN, marginy: MARGIN });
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
  const sceneNodes = new Map<string, SceneNode>();
  const nodes: AtlasGraphNode[] = [];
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
    sceneNodes.set(raw.id, { id: raw.id, rect, boxable: true });
    nodes.push({ ...raw, rect });
    maxX = Math.max(maxX, rect.x + rect.width + MARGIN);
    maxY = Math.max(maxY, rect.y + rect.height + MARGIN);
  }

  const sceneEdges: SceneEdge[] = [];
  const markedEdges = new Set<string>();
  for (const edge of validEdges) {
    const fromBox = rects.get(edge.from);
    const toBox = rects.get(edge.to);
    if (!fromBox || !toBox) continue;
    if (edge.severity !== "ok") markedEdges.add(edge.id);
    sceneEdges.push({
      id: edge.id,
      from: anchorBottom(fromBox),
      to: anchorTop(toBox),
      via: [],
      blend: 0,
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
