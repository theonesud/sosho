import dagre from "@dagrejs/dagre";
import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode } from "./types";

const NODE_WIDTH = 176;
const NODE_HEIGHT = 76;
const MARGIN = 64;
const TREE_H_GAP = 18;
const TREE_V_GAP = 128;
const GRID_H_GAP = 16;
const GRID_V_GAP = 20;
const LEAF_WRAP_MIN = 4;

export type RawNode = Omit<AtlasGraphNode, "rect">;

function anchorBottom(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height };
}

function anchorTop(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y };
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
    sceneEdges.push(toSceneEdge(edge, fromBox, toBox, vias.get(edge.id) ?? []));
  }

  const scene: Scene = {
    nodes: sceneNodes,
    edges: sceneEdges,
    anchors: [],
    bounds: { x: 0, y: 0, width: maxX, height: maxY },
  };
  return { scene, nodes, edges: validTree, depEdges: validDeps, markedEdges };
}

export function layoutGraph(
  rawNodes: readonly RawNode[],
  depEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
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
  const validEdges = depEdges.filter(
    (edge) => edge.from !== edge.to && nodeIds.has(edge.from) && nodeIds.has(edge.to),
  );
  for (const edge of validEdges) {
    graph.setEdge(edge.from, edge.to);
  }
  dagre.layout(graph);

  const rects = new Map<string, Rect>();
  for (const raw of rawNodes) {
    const pos = graph.node(raw.id);
    rects.set(raw.id, {
      x: Math.round(pos.x - NODE_WIDTH / 2),
      y: Math.round(pos.y - NODE_HEIGHT / 2),
      width: NODE_WIDTH,
      height: NODE_HEIGHT,
    });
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
  return finalize(rawNodes, [], validEdges, rects, vias);
}

export function layoutTreeGraph(
  rawNodes: readonly RawNode[],
  treeEdges: readonly AtlasGraphEdge[],
  depEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
  const children = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const edge of treeEdges) {
    const list = children.get(edge.from) ?? [];
    list.push(edge.to);
    children.set(edge.from, list);
    hasParent.add(edge.to);
  }

  const leafCols = (leafCount: number): number => (leafCount >= 9 ? 3 : 2);

  const splitKids = (id: string) => {
    const kids = children.get(id) ?? [];
    const branches: string[] = [];
    const leaves: string[] = [];
    for (const kid of kids) {
      if ((children.get(kid)?.length ?? 0) > 0) branches.push(kid);
      else leaves.push(kid);
    }
    return { kids, branches, leaves };
  };

  const widths = new Map<string, number>();
  const measure = (id: string): number => {
    const { kids, branches, leaves } = splitKids(id);
    if (kids.length === 0) {
      widths.set(id, NODE_WIDTH);
      return NODE_WIDTH;
    }
    if (leaves.length < LEAF_WRAP_MIN) {
      let total = 0;
      for (let i = 0; i < kids.length; i += 1) {
        const kid = kids[i];
        if (!kid) continue;
        if (i > 0) total += TREE_H_GAP;
        total += measure(kid);
      }
      const span = Math.max(NODE_WIDTH, total);
      widths.set(id, span);
      return span;
    }
    let total = 0;
    for (let i = 0; i < branches.length; i += 1) {
      const branch = branches[i];
      if (!branch) continue;
      if (i > 0) total += TREE_H_GAP;
      total += measure(branch);
    }
    const cols = leafCols(leaves.length);
    const gridW = cols * NODE_WIDTH + (cols - 1) * GRID_H_GAP;
    if (branches.length > 0) total += TREE_H_GAP;
    total += gridW;
    const span = Math.max(NODE_WIDTH, total);
    widths.set(id, span);
    return span;
  };

  const roots = rawNodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id);
  const rects = new Map<string, Rect>();

  const place = (id: string, left: number, depth: number): void => {
    const span = widths.get(id) ?? NODE_WIDTH;
    const x = Math.round(left + (span - NODE_WIDTH) / 2);
    const y = MARGIN + depth * (NODE_HEIGHT + TREE_V_GAP);
    rects.set(id, { x, y, width: NODE_WIDTH, height: NODE_HEIGHT });
    const { kids, branches, leaves } = splitKids(id);
    if (leaves.length < LEAF_WRAP_MIN) {
      let cursor = left;
      for (const kid of kids) {
        const kidSpan = widths.get(kid) ?? NODE_WIDTH;
        place(kid, cursor, depth + 1);
        cursor += kidSpan + TREE_H_GAP;
      }
      return;
    }
    let cursor = left;
    for (const branch of branches) {
      const branchSpan = widths.get(branch) ?? NODE_WIDTH;
      place(branch, cursor, depth + 1);
      cursor += branchSpan + TREE_H_GAP;
    }
    const cols = leafCols(leaves.length);
    const gridStartY = MARGIN + (depth + 1) * (NODE_HEIGHT + TREE_V_GAP);
    for (let i = 0; i < leaves.length; i += 1) {
      const leaf = leaves[i];
      if (!leaf) continue;
      const col = i % cols;
      const row = Math.floor(i / cols);
      rects.set(leaf, {
        x: Math.round(cursor + col * (NODE_WIDTH + GRID_H_GAP)),
        y: Math.round(gridStartY + row * (NODE_HEIGHT + GRID_V_GAP)),
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      });
    }
  };

  let cursorX = MARGIN;
  for (const root of roots) {
    const span = measure(root);
    place(root, cursorX, 0);
    cursorX += span + TREE_H_GAP * 2;
  }

  return finalize(rawNodes, treeEdges, depEdges, rects, new Map());
}

export function visibleEdgesFor(
  graph: AtlasGraph,
  options: {
    readonly selectedNodeId: string | null;
    readonly blastEdgeIds: ReadonlySet<string> | null;
    readonly showAllWires: boolean;
  },
): { readonly scene: Scene; readonly markedEdges: ReadonlySet<string> } {
  const { selectedNodeId, blastEdgeIds, showAllWires } = options;
  const visibleIds = new Set<string>(graph.edges.map((e) => e.id));
  for (const edge of graph.depEdges) {
    if (
      showAllWires ||
      edge.severity === "danger" ||
      (selectedNodeId !== null && (edge.from === selectedNodeId || edge.to === selectedNodeId)) ||
      (blastEdgeIds?.has(edge.id) ?? false)
    ) {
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
