import dagre from "@dagrejs/dagre";
import type { FlowNode, Wire, Workflow } from "../api/schema";
import { inputRows, outputRows, type Row, wiredPaths } from "./rows";

export const NODE_WIDTH = 248;
export const HEADER_HEIGHT = 40;
export const ROW_HEIGHT = 26;
export const BODY_PAD = 8;
export const MIN_PORT_COL = 96;
const CHAR_WIDTH = 7.4;
const PORT_CHROME = 44;
const EXPAND_CHROME = 22;
const MESSAGE_WIDTH = 288;
const MESSAGE_HEIGHT = 124;
export const FRAME_GAP = 12;
const MAX_DEPTH = 8;
const NO_PATHS: ReadonlySet<string> = new Set();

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

export interface FrameProblem {
  readonly kind: "load" | "cycle";
  readonly title: string;
  readonly reason: string;
}

export interface FrameInfo {
  readonly workflowId: string;
  readonly version: number;
  readonly expanded: boolean;
  readonly problem: FrameProblem | null;
  readonly inCol: number;
  readonly outCol: number;
}

export interface NodeLayout {
  readonly path: string;
  readonly depth: number;
  readonly rect: Rect;
  readonly inputs: readonly Row[];
  readonly outputs: readonly Row[];
  readonly inputTops: readonly number[];
  readonly outputTops: readonly number[];
  readonly lead: number;
  readonly stacked: boolean;
  readonly frame: FrameInfo | null;
}

export interface Scope {
  readonly prefix: string;
  readonly workflow: Workflow;
}

export interface Placement {
  readonly path: string;
  readonly node: FlowNode;
  readonly scope: number;
  readonly depth: number;
}

export interface GraphLayout {
  readonly nodes: ReadonlyMap<string, NodeLayout>;
  readonly order: readonly Placement[];
  readonly scopes: readonly Scope[];
  readonly width: number;
  readonly height: number;
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

export type OpenPaths = ReadonlyMap<string, ReadonlySet<string>>;

export interface FrameContext {
  readonly resolve: (workflowId: string, version: number) => Workflow | undefined;
  readonly collapsed: ReadonlySet<string>;
  readonly failures?: ReadonlyMap<string, string>;
}

export interface LayoutOptions {
  readonly shape?: (path: string, node: FlowNode) => NodeShape;
  readonly frames?: FrameContext;
}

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

interface Entry {
  readonly placement: Placement;
  readonly layout: NodeLayout;
}

interface Block {
  readonly width: number;
  readonly height: number;
  readonly entries: readonly Entry[];
}

interface Inner {
  readonly block: Block;
  readonly dx: number;
  readonly dy: number;
}

interface Sized {
  readonly width: number;
  readonly height: number;
  readonly layout: Omit<NodeLayout, "rect">;
  readonly inner: Inner | null;
}

interface Context {
  readonly open: OpenPaths;
  readonly options: LayoutOptions;
  readonly scopes: Scope[];
}

interface Where {
  readonly workflow: Workflow;
  readonly path: string;
  readonly depth: number;
  readonly trail: readonly string[];
}

interface Target {
  readonly info: FrameInfo;
  readonly ref: string;
  readonly workflow: Workflow | null;
}

function columnWidth(rows: readonly Row[]): number {
  const widest = rows.reduce((most, row) => {
    const extra = row.expandable ? EXPAND_CHROME : 0;
    const text = (row.name.length + row.label.length) * CHAR_WIDTH;
    return Math.max(most, text + PORT_CHROME + extra + row.depth * 12);
  }, 0);
  return Math.max(MIN_PORT_COL, Math.ceil(widest));
}

function problemOf(kind: FrameProblem["kind"], ref: string, detail: string): FrameProblem {
  if (kind === "cycle") {
    return {
      kind,
      title: "This workflow contains itself",
      reason: `${ref} is already open in a frame above, so its inner nodes are not drawn again. ${detail}`,
    };
  }
  return { kind, title: "This workflow version could not be loaded", reason: `${ref}: ${detail}` };
}

function frameTarget(
  node: FlowNode,
  where: Where,
  ctx: Context,
  cols: { readonly inCol: number; readonly outCol: number },
): Target | null {
  const frames = ctx.options.frames;
  if (!frames || node.type !== "workflow" || where.depth >= MAX_DEPTH) return null;
  const { workflow_id: workflowId, version } = node.settings;
  const ref = `${workflowId}@${version}`;
  const found = frames.resolve(workflowId, version);
  const expanded = !frames.collapsed.has(where.path);
  const make = (problem: FrameProblem | null, workflow: Workflow | null): Target => ({
    info: { workflowId, version, expanded: expanded || problem !== null, problem, ...cols },
    ref,
    workflow,
  });
  if (!found) {
    const failure = frames.failures?.get(ref);
    return failure === undefined ? null : make(problemOf("load", ref, failure), null);
  }
  if (where.trail.includes(ref)) return make(problemOf("cycle", ref, ""), null);
  return make(null, found);
}

function sizeFrame(base: Omit<NodeLayout, "rect" | "inputTops" | "outputTops">, block: Block) {
  const { inputs, outputs, lead } = base;
  const ports = Math.max(inputs.length, outputs.length) * ROW_HEIGHT;
  const at = (_: Row, index: number) => lead + index * ROW_HEIGHT;
  const cols = (base.frame?.inCol ?? MIN_PORT_COL) + (base.frame?.outCol ?? MIN_PORT_COL);
  return {
    width: Math.max(NODE_WIDTH, cols + 2 * FRAME_GAP + block.width),
    height: nodeHeight(lead + Math.max(ports, block.height)),
    inputTops: inputs.map(at),
    outputTops: outputs.map(at),
  };
}

function sizeNode(node: FlowNode, where: Where, ctx: Context): Sized {
  const { workflow, path, depth } = where;
  const inputs = inputRows(node);
  const forced = wiredPaths(node.id, workflow.wires);
  const outputs = outputRows(node, ctx.open.get(path) ?? NO_PATHS, forced);
  const shape = ctx.options.shape?.(path, node);
  const lead = shape?.lead ?? 0;
  const cols = { inCol: columnWidth(inputs), outCol: columnWidth(outputs) };
  const target = frameTarget(node, where, ctx, cols);
  const frame = target?.info ?? null;
  const base = { path, depth, inputs, outputs, lead, stacked: shape !== undefined, frame };
  if (target?.info.expanded) {
    const trail = [...where.trail, target.ref];
    const block: Block = target.workflow
      ? placeScope(target.workflow, `${path}/`, depth + 1, trail, ctx)
      : { width: MESSAGE_WIDTH, height: MESSAGE_HEIGHT, entries: [] };
    const { width, height, inputTops, outputTops } = sizeFrame(base, block);
    const dx = cols.inCol + FRAME_GAP;
    const dy = HEADER_HEIGHT + BODY_PAD + lead;
    return {
      width,
      height,
      layout: { ...base, inputTops, outputTops },
      inner: { block, dx, dy },
    };
  }
  const body = shape ? stack(inputs, outputs, shape) : sideBySide(inputs, outputs);
  const layout = { ...base, inputTops: body.inputTops, outputTops: body.outputTops };
  return { width: NODE_WIDTH, height: nodeHeight(body.content), layout, inner: null };
}

function shifted(entry: Entry, dx: number, dy: number): Entry {
  const { rect } = entry.layout;
  const moved = { ...rect, x: rect.x + dx, y: rect.y + dy };
  return { ...entry, layout: { ...entry.layout, rect: moved } };
}

function newGraph(depth: number) {
  const root = depth === 0;
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({
    rankdir: "LR",
    nodesep: 32,
    ranksep: root ? 120 : 110,
    marginx: root ? 48 : 20,
    marginy: root ? 48 : 20,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  return graph;
}

function placeScope(
  workflow: Workflow,
  prefix: string,
  depth: number,
  trail: readonly string[],
  ctx: Context,
): Block {
  const scope = ctx.scopes.push({ prefix, workflow }) - 1;
  const graph = newGraph(depth);
  const sized = new Map<string, Sized>();
  for (const node of workflow.nodes) {
    const where = { workflow, path: `${prefix}${node.id}`, depth, trail };
    const found = sizeNode(node, where, ctx);
    sized.set(node.id, found);
    graph.setNode(node.id, { width: found.width, height: found.height });
  }
  for (const wire of workflow.wires) {
    if (sized.has(wire.from_node) && sized.has(wire.to_node) && wire.from_node !== wire.to_node) {
      graph.setEdge(wire.from_node, wire.to_node);
    }
  }
  dagre.layout(graph);
  const entries: Entry[] = [];
  for (const node of workflow.nodes) {
    const found = sized.get(node.id);
    if (!found) continue;
    const placed = graph.node(node.id);
    const rect = {
      x: placed.x - placed.width / 2,
      y: placed.y - placed.height / 2,
      width: placed.width,
      height: placed.height,
    };
    const { path } = found.layout;
    entries.push({ placement: { path, node, scope, depth }, layout: { ...found.layout, rect } });
    for (const entry of found.inner?.block.entries ?? []) {
      entries.push(
        shifted(entry, rect.x + (found.inner?.dx ?? 0), rect.y + (found.inner?.dy ?? 0)),
      );
    }
  }
  const size = graph.graph();
  return { width: size.width ?? 0, height: size.height ?? 0, entries };
}

export function layoutGraph(
  workflow: Workflow,
  open: OpenPaths,
  options: LayoutOptions = {},
): GraphLayout {
  const ctx: Context = { open, options, scopes: [] };
  const block = placeScope(workflow, "", 0, [], ctx);
  return {
    nodes: new Map(block.entries.map((entry) => [entry.placement.path, entry.layout])),
    order: block.entries.map((entry) => entry.placement),
    scopes: ctx.scopes,
    width: block.width,
    height: block.height,
  };
}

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

export function wireEnds(layout: GraphLayout, wire: Wire, prefix = ""): WireEnds | null {
  const fromId = `${prefix}${wire.from_node}`;
  const toId = `${prefix}${wire.to_node}`;
  const source = layout.nodes.get(fromId);
  const target = layout.nodes.get(toId);
  if (!source || !target) return null;
  const fromDot = dotPoint(layout, fromId, "out", wire.from_port);
  const toDot = dotPoint(layout, toId, "in", wire.to_port);
  return {
    from: fromDot ?? headerPoint(source, "out"),
    to: toDot ?? headerPoint(target, "in"),
    dangling: fromDot === null || toDot === null,
  };
}

function wireReach(from: Point, to: Point): number {
  return Math.max(48, Math.abs(to.x - from.x) / 2);
}

export function wirePath(from: Point, to: Point): string {
  const reach = wireReach(from, to);
  return `M ${from.x} ${from.y} C ${from.x + reach} ${from.y}, ${to.x - reach} ${to.y}, ${to.x} ${to.y}`;
}

export function wirePoint(from: Point, to: Point, t: number): Point {
  const reach = wireReach(from, to);
  const u = 1 - t;
  const blend = (a: number, b: number, c: number, d: number) =>
    u * u * u * a + 3 * u * u * t * b + 3 * u * t * t * c + t * t * t * d;
  return {
    x: blend(from.x, from.x + reach, to.x - reach, to.x),
    y: blend(from.y, from.y, to.y, to.y),
  };
}

export function wiredKeys(layout: GraphLayout): ReadonlySet<string> {
  return new Set(
    layout.scopes.flatMap((scope) =>
      scope.workflow.wires.flatMap((wire) => [
        `in:${scope.prefix}${wire.to_node}:${wire.to_port}`,
        `out:${scope.prefix}${wire.from_node}:${wire.from_port}`,
      ]),
    ),
  );
}
