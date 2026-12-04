import dagre from "@dagrejs/dagre";
import type { Wire, Workflow } from "../api/schema";
import { inputRows, outputRows, type Row, wiredPaths } from "./rows";

export const NODE_WIDTH = 248;
export const HEADER_HEIGHT = 40;
export const ROW_HEIGHT = 26;
export const BODY_PAD = 8;

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface NodeLayout {
  readonly rect: Rect;
  readonly inputs: readonly Row[];
  readonly outputs: readonly Row[];
}

export interface GraphLayout {
  readonly nodes: ReadonlyMap<string, NodeLayout>;
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type OpenPaths = ReadonlyMap<string, ReadonlySet<string>>;

function nodeHeight(rows: number): number {
  return HEADER_HEIGHT + BODY_PAD * 2 + Math.max(rows, 1) * ROW_HEIGHT;
}

export function layoutGraph(workflow: Workflow, open: OpenPaths): GraphLayout {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", nodesep: 32, ranksep: 120, marginx: 48, marginy: 48 });
  graph.setDefaultEdgeLabel(() => ({}));
  const rows = new Map<string, { inputs: readonly Row[]; outputs: readonly Row[] }>();
  for (const node of workflow.nodes) {
    const inputs = inputRows(node);
    const forced = wiredPaths(node.id, workflow.wires);
    const outputs = outputRows(node, open.get(node.id) ?? new Set<string>(), forced);
    rows.set(node.id, { inputs, outputs });
    const height = nodeHeight(Math.max(inputs.length, outputs.length));
    graph.setNode(node.id, { width: NODE_WIDTH, height });
  }
  const ids = new Set(workflow.nodes.map((node) => node.id));
  for (const wire of workflow.wires) {
    if (ids.has(wire.from_node) && ids.has(wire.to_node) && wire.from_node !== wire.to_node) {
      graph.setEdge(wire.from_node, wire.to_node);
    }
  }
  dagre.layout(graph);
  const nodes = new Map<string, NodeLayout>();
  for (const node of workflow.nodes) {
    const placed = graph.node(node.id);
    const found = rows.get(node.id);
    if (!found) continue;
    nodes.set(node.id, {
      rect: {
        x: placed.x - placed.width / 2,
        y: placed.y - placed.height / 2,
        width: placed.width,
        height: placed.height,
      },
      ...found,
    });
  }
  const size = graph.graph();
  return { nodes, width: size.width ?? 0, height: size.height ?? 0 };
}

function rowY(layout: NodeLayout, index: number): number {
  return layout.rect.y + HEADER_HEIGHT + BODY_PAD + index * ROW_HEIGHT + ROW_HEIGHT / 2;
}

export function dotPoint(
  layout: GraphLayout,
  nodeId: string,
  side: "in" | "out",
  path: string,
): Point | null {
  const node = layout.nodes.get(nodeId);
  if (!node) return null;
  const rows = side === "in" ? node.inputs : node.outputs;
  const index = rows.findIndex((row) => row.path === path);
  if (index < 0) return null;
  const x = side === "in" ? node.rect.x : node.rect.x + node.rect.width;
  return { x, y: rowY(node, index) };
}

export interface WireEnds {
  readonly from: Point;
  readonly to: Point;
  readonly dangling: boolean;
}

function headerPoint(node: NodeLayout, side: "in" | "out"): Point {
  return {
    x: side === "in" ? node.rect.x : node.rect.x + node.rect.width,
    y: node.rect.y + HEADER_HEIGHT / 2,
  };
}

export function wireEnds(layout: GraphLayout, wire: Wire): WireEnds | null {
  const source = layout.nodes.get(wire.from_node);
  const target = layout.nodes.get(wire.to_node);
  if (!source || !target) return null;
  const fromDot = dotPoint(layout, wire.from_node, "out", wire.from_port);
  const toDot = dotPoint(layout, wire.to_node, "in", wire.to_port);
  return {
    from: fromDot ?? headerPoint(source, "out"),
    to: toDot ?? headerPoint(target, "in"),
    dangling: fromDot === null || toDot === null,
  };
}

export function wirePath(from: Point, to: Point): string {
  const reach = Math.max(48, Math.abs(to.x - from.x) / 2);
  return `M ${from.x} ${from.y} C ${from.x + reach} ${from.y}, ${to.x - reach} ${to.y}, ${to.x} ${to.y}`;
}
