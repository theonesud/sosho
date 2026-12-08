import dagre from "@dagrejs/dagre";
import type { Point, Rect } from "../../../shell/canvas/scene";
import type { PortedNode, PortedWorkflow } from "../model/ports";
import type { Wire } from "../model/schema/workflow";
import { type Route, type Routes, routeKey, shiftRoute, viaPoints } from "./routes";
import { inputRows, outputRows, type Row, wiredPaths } from "./rows";
import { subKey } from "./subs";

export const NODE_WIDTH = 264;
export const HEADER_HEIGHT = 48;
export const STRIP_HEIGHT = 34;
export const PILL_GAP = 8;
export const STRIP_PAD = 16;
export const PILL_PAD = 28;
export const MIN_PILL_WIDTH = 72;
export const BODY_PAD = 8;
const CHAR_WIDTH = 8.4;
const EXPAND_CHROME = 18;
const MESSAGE_WIDTH = 288;
const MESSAGE_HEIGHT = 124;
export const FRAME_GAP = 16;
export const ROOT_MARGIN = 56;
export const NODE_BORDER_Y = 2;
export const FRAME_BORDER_Y = 4;
const MAX_DEPTH = 8;
const NO_PATHS: ReadonlySet<string> = new Set();

export interface PortSlot {
  readonly width: number;
  readonly center: number;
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
  readonly version: number | null;
  readonly expanded: boolean;
  readonly problem: FrameProblem | null;
}

export interface NodeLayout {
  readonly path: string;
  readonly depth: number;
  readonly rect: Rect;
  readonly inputs: readonly Row[];
  readonly outputs: readonly Row[];
  readonly inputSlots: readonly PortSlot[];
  readonly outputSlots: readonly PortSlot[];
  readonly inHeight: number;
  readonly outHeight: number;
  readonly lead: number;
  readonly stacked: boolean;
  readonly frame: FrameInfo | null;
}

export interface Scope {
  readonly prefix: string;
  readonly workflow: PortedWorkflow;
}

export interface Placement {
  readonly path: string;
  readonly node: PortedNode;
  readonly scope: number;
  readonly depth: number;
}

export interface GraphLayout {
  readonly nodes: ReadonlyMap<string, NodeLayout>;
  readonly order: readonly Placement[];
  readonly scopes: readonly Scope[];
  readonly routes: Routes;
  readonly width: number;
  readonly height: number;
}

export type OpenPaths = ReadonlyMap<string, ReadonlySet<string>>;

export interface FrameContext {
  readonly resolve: (workflowId: string, version: number | null) => PortedWorkflow | undefined;
  readonly collapsed: ReadonlySet<string>;
  readonly failures?: ReadonlyMap<string, string>;
}

export interface LayoutOptions {
  readonly shape?: (path: string, node: PortedNode) => NodeShape;
  readonly frames?: FrameContext;
}

function pillWidth(row: Row): number {
  const extra = row.expandable && !row.forced ? EXPAND_CHROME : 0;
  return Math.max(MIN_PILL_WIDTH, Math.ceil(row.name.length * CHAR_WIDTH + PILL_PAD + extra));
}

function stripWidth(rows: readonly Row[]): number {
  if (rows.length === 0) return 0;
  const pills = rows.reduce((sum, row) => sum + pillWidth(row), 0);
  return STRIP_PAD * 2 + pills + PILL_GAP * (rows.length - 1);
}

function layoutSlots(rows: readonly Row[], nodeWidth: number): readonly PortSlot[] {
  if (rows.length === 0) return [];
  const widths = rows.map(pillWidth);
  const total = widths.reduce((sum, w) => sum + w, 0) + PILL_GAP * (rows.length - 1);
  let x = (nodeWidth - total) / 2;
  return widths.map((width) => {
    const center = x + width / 2;
    x += width + PILL_GAP;
    return { width, center };
  });
}

function shapeExtra(shape: NodeShape | undefined): number {
  if (!shape) return 0;
  let total = shape.lead;
  for (const extra of shape.outputExtra.values()) total += extra;
  return total > 0 ? BODY_PAD * 2 + total : 0;
}

interface Entry {
  readonly placement: Placement;
  readonly layout: NodeLayout;
}

interface Block {
  readonly width: number;
  readonly height: number;
  readonly entries: readonly Entry[];
  readonly routes: readonly (readonly [string, Route])[];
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
  readonly workflow: PortedWorkflow;
  readonly path: string;
  readonly depth: number;
  readonly trail: readonly string[];
}

interface Target {
  readonly info: FrameInfo;
  readonly ref: string;
  readonly workflow: PortedWorkflow | null;
}

function problemOf(kind: FrameProblem["kind"], ref: string, detail: string): FrameProblem {
  if (kind === "cycle") {
    return {
      kind,
      title: "This workflow contains itself",
      reason: `${ref} is already open in a frame above, so its inner nodes are not drawn again. ${detail}`,
    };
  }
  return {
    kind,
    title: "This workflow version could not be loaded",
    reason: `${ref}: ${detail}`,
  };
}

function frameTarget(node: PortedNode, where: Where, ctx: Context): Target | null {
  const frames = ctx.options.frames;
  if (!frames || node.type !== "workflow" || where.depth >= MAX_DEPTH) return null;
  const { workflow_id: workflowId, version } = node.settings;
  const ref = subKey(workflowId, version);
  const found = frames.resolve(workflowId, version);
  const expanded = !frames.collapsed.has(where.path);
  const make = (problem: FrameProblem | null, workflow: PortedWorkflow | null): Target => ({
    info: {
      workflowId,
      version,
      expanded: expanded || problem !== null,
      problem,
    },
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

function sizeNode(node: PortedNode, where: Where, ctx: Context): Sized {
  const { workflow, path, depth } = where;
  const inputs = inputRows(node);
  const forced = wiredPaths(node.id, workflow.wires);
  const outputs = outputRows(node, ctx.open.get(path) ?? NO_PATHS, forced);
  const shape = ctx.options.shape?.(path, node);
  const lead = shape?.lead ?? 0;
  const inHeight = inputs.length > 0 ? STRIP_HEIGHT : 0;
  const outHeight = outputs.length > 0 ? STRIP_HEIGHT : 0;
  const target = frameTarget(node, where, ctx);
  const frame = target?.info ?? null;
  const baseWidth = Math.max(NODE_WIDTH, stripWidth(inputs), stripWidth(outputs));
  if (target?.info.expanded) {
    const trail = [...where.trail, target.ref];
    const block: Block = target.workflow
      ? placeScope(target.workflow, `${path}/`, depth + 1, trail, ctx)
      : {
          width: MESSAGE_WIDTH,
          height: MESSAGE_HEIGHT,
          entries: [],
          routes: [],
        };
    const width = Math.max(baseWidth, block.width + 2 * FRAME_GAP);
    const height =
      inHeight +
      HEADER_HEIGHT +
      lead +
      FRAME_GAP +
      block.height +
      FRAME_GAP +
      outHeight +
      FRAME_BORDER_Y;
    const dx = (width - block.width) / 2;
    const dy = FRAME_BORDER_Y / 2 + inHeight + HEADER_HEIGHT + lead + FRAME_GAP;
    return {
      width,
      height,
      layout: {
        path,
        depth,
        inputs,
        outputs,
        inputSlots: layoutSlots(inputs, width),
        outputSlots: layoutSlots(outputs, width),
        inHeight,
        outHeight,
        lead,
        stacked: shape !== undefined,
        frame,
      },
      inner: { block, dx, dy },
    };
  }
  const height = inHeight + HEADER_HEIGHT + shapeExtra(shape) + outHeight + NODE_BORDER_Y;
  return {
    width: baseWidth,
    height,
    layout: {
      path,
      depth,
      inputs,
      outputs,
      inputSlots: layoutSlots(inputs, baseWidth),
      outputSlots: layoutSlots(outputs, baseWidth),
      inHeight,
      outHeight,
      lead,
      stacked: shape !== undefined,
      frame,
    },
    inner: null,
  };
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
    rankdir: "TB",
    nodesep: 44,
    ranksep: root ? 96 : 80,
    marginx: root ? ROOT_MARGIN : 24,
    marginy: root ? ROOT_MARGIN : 24,
  });
  graph.setDefaultEdgeLabel(() => ({}));
  return graph;
}

function chainStartAndEnd(
  workflow: PortedWorkflow,
  sized: ReadonlyMap<string, Sized>,
  graph: ReturnType<typeof newGraph>,
): void {
  const start = workflow.nodes.find((node) => node.type === "start");
  const end = workflow.nodes.find((node) => node.type === "end");
  const hasIn = new Set<string>();
  const hasOut = new Set<string>();
  for (const wire of workflow.wires) {
    if (!sized.has(wire.from_node) || !sized.has(wire.to_node)) continue;
    if (wire.from_node === wire.to_node) continue;
    hasOut.add(wire.from_node);
    hasIn.add(wire.to_node);
  }
  for (const node of workflow.nodes) {
    if (!sized.has(node.id)) continue;
    if (start && node.id !== start.id && node.type !== "start" && !hasIn.has(node.id)) {
      if (!graph.hasEdge(start.id, node.id)) graph.setEdge(start.id, node.id);
    }
    if (end && node.id !== end.id && node.type !== "end" && !hasOut.has(node.id)) {
      if (!graph.hasEdge(node.id, end.id)) graph.setEdge(node.id, end.id);
    }
  }
}

function placeScope(
  workflow: PortedWorkflow,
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
  chainStartAndEnd(workflow, sized, graph);
  dagre.layout(graph);
  const entries: Entry[] = [];
  const routes: (readonly [string, Route])[] = [];
  const rects = new Map<string, Rect>();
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
    rects.set(node.id, rect);
    entries.push({
      placement: { path, node, scope, depth },
      layout: { ...found.layout, rect },
    });
    for (const entry of found.inner?.block.entries ?? []) {
      entries.push(
        shifted(entry, rect.x + (found.inner?.dx ?? 0), rect.y + (found.inner?.dy ?? 0)),
      );
    }
    for (const [key, route] of found.inner?.block.routes ?? []) {
      routes.push([
        key,
        shiftRoute(route, rect.x + (found.inner?.dx ?? 0), rect.y + (found.inner?.dy ?? 0)),
      ]);
    }
  }
  for (const wire of workflow.wires) {
    const fromRect = rects.get(wire.from_node);
    const toRect = rects.get(wire.to_node);
    if (!fromRect || !toRect || wire.from_node === wire.to_node) continue;
    const points = graph.edge(wire.from_node, wire.to_node)?.points;
    if (!points || points.length <= 3) continue;
    routes.push([
      routeKey(`${prefix}${wire.from_node}`, `${prefix}${wire.to_node}`),
      {
        points: points.map((p: Point) => ({ x: p.x, y: p.y })),
        fromRect,
        toRect,
      },
    ]);
  }
  const size = graph.graph();
  return { width: size.width ?? 0, height: size.height ?? 0, entries, routes };
}

export function layoutGraph(
  workflow: PortedWorkflow,
  open: OpenPaths,
  options: LayoutOptions = {},
): GraphLayout {
  const ctx: Context = { open, options, scopes: [] };
  const block = placeScope(workflow, "", 0, [], ctx);
  return {
    nodes: new Map(block.entries.map((entry) => [entry.placement.path, entry.layout])),
    order: block.entries.map((entry) => entry.placement),
    scopes: ctx.scopes,
    routes: new Map(block.routes),
    width: block.width,
    height: block.height,
  };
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
  const slots = side === "in" ? node.inputSlots : node.outputSlots;
  const slot = slots[index];
  if (!slot) return null;
  return {
    x: node.rect.x + slot.center,
    y: side === "in" ? node.rect.y : node.rect.y + node.rect.height,
  };
}

export interface WireEnds {
  readonly from: Point;
  readonly to: Point;
  readonly via: readonly Point[];
  readonly blend: number;
  readonly fromBox: Rect;
  readonly toBox: Rect;
  readonly dangling: boolean;
}

function headerPoint(node: NodeLayout, side: "in" | "out"): Point {
  return {
    x: node.rect.x + node.rect.width / 2,
    y: side === "in" ? node.rect.y : node.rect.y + node.rect.height,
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
  const from = fromDot ?? headerPoint(source, "out");
  const to = toDot ?? headerPoint(target, "in");
  const routed = viaPoints(layout.routes, fromId, toId, source.rect, target.rect, from, to);
  return {
    from,
    to,
    via: routed.via,
    blend: routed.blend,
    fromBox: source.rect,
    toBox: target.rect,
    dangling: fromDot === null || toDot === null,
  };
}

export function wiredKeys(scopes: readonly Scope[]): ReadonlySet<string> {
  return new Set(
    scopes.flatMap((scope) =>
      scope.workflow.wires.flatMap((wire) => [
        `in:${scope.prefix}${wire.to_node}:${wire.to_port}`,
        `out:${scope.prefix}${wire.from_node}:${wire.from_port}`,
      ]),
    ),
  );
}

export type { Point, Rect };
