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

export interface NodeShape {
  readonly lead: number;
  readonly outputExtra: ReadonlyMap<string, number>;
}

export interface NodeLayout {
  readonly rect: Rect;
  readonly inputs: readonly Row[];
  readonly outputs: readonly Row[];
  readonly inputTops: readonly number[];
  readonly outputTops: readonly number[];
  readonly lead: number;
  readonly stacked: boolean;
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

function nodeHeight(content: number): number {
  return HEADER_HEIGHT + BODY_PAD * 2 + Math.max(content, ROW_HEIGHT);
}

interface Body {
  readonly inputTops: readonly number[];
  readonly outputTops: readonly number[];
  readonly content: number;
}

function sideBySide(inputs: readonly Row[], outputs: readonly Row[]): Body {
  const tops = (rows: readonly Row[]) => rows.map((_, at) => at * ROW_HEIGHT);
  return {
    inputTops: tops(inputs),
    outputTops: tops(outputs),
    content: Math.max(inputs.length, outputs.length) * ROW_HEIGHT,
  };
}

function stack(inputs: readonly Row[], outputs: readonly Row[], shape: NodeShape): Body {
  let top = shape.lead;
  const inputTops = inputs.map(() => {
    const at = top;
    top += ROW_HEIGHT;
    return at;
  });
  const outputTops = outputs.map((row) => {
    const at = top;
    top += ROW_HEIGHT + (shape.outputExtra.get(row.path) ?? 0);
    return at;
  });
  return { inputTops, outputTops, content: top };
}

export function layoutGraph(
  workflow: Workflow,
  open: OpenPaths,
  shapes?: ReadonlyMap<string, NodeShape>,
): GraphLayout {
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: "LR", nodesep: 32, ranksep: 120, marginx: 48, marginy: 48 });
  graph.setDefaultEdgeLabel(() => ({}));
  const rows = new Map<string, Omit<NodeLayout, "rect">>();
  for (const node of workflow.nodes) {
    const inputs = inputRows(node);
    const forced = wiredPaths(node.id, workflow.wires);
    const outputs = outputRows(node, open.get(node.id) ?? new Set<string>(), forced);
    const shape = shapes === undefined ? undefined : (shapes.get(node.id) ?? EMPTY_SHAPE);
    const body = shape ? stack(inputs, outputs, shape) : sideBySide(inputs, outputs);
    rows.set(node.id, {
      inputs,
      outputs,
      inputTops: body.inputTops,
      outputTops: body.outputTops,
      lead: shape?.lead ?? 0,
      stacked: shape !== undefined,
    });
    graph.setNode(node.id, { width: NODE_WIDTH, height: nodeHeight(body.content) });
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

const EMPTY_SHAPE: NodeShape = { lead: 0, outputExtra: new Map() };

function rowY(layout: NodeLayout, top: number): number {
  return layout.rect.y + HEADER_HEIGHT + BODY_PAD + top + ROW_HEIGHT / 2;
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
  const tops = side === "in" ? node.inputTops : node.outputTops;
  return { x, y: rowY(node, tops[index] ?? 0) };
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
