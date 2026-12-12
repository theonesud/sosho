import type { Point, Rect } from "../../../shell/canvas/scene";
import type { BlastResult } from "../scene/blast";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode, AtlasNodeKind } from "../scene/types";

export interface CameraView {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

export interface CanvasPalette {
  readonly canvasBg: string;
  readonly surface1: string;
  readonly surface2: string;
  readonly line2: string;
  readonly text1: string;
  readonly text2: string;
  readonly text3: string;
  readonly focusRing: string;
  readonly statusRunning: string;
  readonly statusWaiting: string;
  readonly statusFailed: string;
}

export interface DrawState {
  readonly graph: AtlasGraph;
  readonly view: CameraView;
  readonly width: number;
  readonly height: number;
  readonly palette: CanvasPalette;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly hoveredEdgeId: string | null;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly blast: BlastResult | null;
}

const KIND_COLOR: Readonly<Record<AtlasNodeKind, string>> = {
  folder: "oklch(0.74 0.14 265)",
  file: "oklch(0.78 0.12 205)",
  class: "oklch(0.76 0.14 305)",
  function: "oklch(0.80 0.13 155)",
  variable: "oklch(0.82 0.12 75)",
};

const KIND_FILL: Readonly<Record<AtlasNodeKind, string>> = {
  folder: "oklch(0.24 0.04 265)",
  file: "oklch(0.23 0.035 205)",
  class: "oklch(0.23 0.04 305)",
  function: "oklch(0.23 0.035 155)",
  variable: "oklch(0.24 0.035 75)",
};

function cssVar(styles: CSSStyleDeclaration, name: string, fallback: string): string {
  const val = styles.getPropertyValue(name).trim();
  return val || fallback;
}

export function readCanvasPalette(element: HTMLElement): CanvasPalette {
  const styles = getComputedStyle(element);
  return {
    canvasBg: cssVar(styles, "--canvas-bg", "#14161a"),
    surface1: cssVar(styles, "--surface-1", "#1c1f26"),
    surface2: cssVar(styles, "--surface-2", "#242832"),
    line2: cssVar(styles, "--line-2", "rgba(255,255,255,0.12)"),
    text1: cssVar(styles, "--text-1", "#f3f4f6"),
    text2: cssVar(styles, "--text-2", "#c4c9d4"),
    text3: cssVar(styles, "--text-3", "#8b93a6"),
    focusRing: cssVar(styles, "--focus-ring", "#7c9cff"),
    statusRunning: cssVar(styles, "--status-running", "#5eb8ff"),
    statusWaiting: cssVar(styles, "--status-waiting", "#e5b84b"),
    statusFailed: cssVar(styles, "--status-failed", "#f06a5a"),
  };
}

interface CurvePoints {
  readonly from: Point;
  readonly cp1: Point;
  readonly cp2: Point;
  readonly to: Point;
}

function edgeCurve(fromRect: Rect, toRect: Rect): CurvePoints {
  const from = { x: fromRect.x + fromRect.width / 2, y: fromRect.y + fromRect.height };
  const to = { x: toRect.x + toRect.width / 2, y: toRect.y };
  const dy = Math.max(48, Math.abs(to.y - from.y) * 0.45);
  return {
    from,
    cp1: { x: from.x, y: from.y + dy },
    cp2: { x: to.x, y: to.y - dy },
    to,
  };
}

function evalBezier(curve: CurvePoints, t: number): Point {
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

function drawArrowhead(
  ctx: CanvasRenderingContext2D,
  tip: Point,
  angle: number,
  size: number,
): void {
  ctx.beginPath();
  ctx.moveTo(tip.x, tip.y);
  ctx.lineTo(
    tip.x - size * Math.cos(angle - Math.PI / 6),
    tip.y - size * Math.sin(angle - Math.PI / 6),
  );
  ctx.lineTo(
    tip.x - size * Math.cos(angle + Math.PI / 6),
    tip.y - size * Math.sin(angle + Math.PI / 6),
  );
  ctx.closePath();
  ctx.fill();
}

function drawTreeEdges(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  nodeById: ReadonlyMap<string, AtlasGraphNode>,
): void {
  const { graph, palette, highlightedNodes } = state;
  ctx.lineWidth = 1;
  ctx.strokeStyle = palette.line2;
  ctx.setLineDash([]);
  for (const edge of graph.edges) {
    const fromNode = nodeById.get(edge.from);
    const toNode = nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;
    const bright =
      highlightedNodes === null ||
      (highlightedNodes.has(edge.from) && highlightedNodes.has(edge.to));
    ctx.globalAlpha = bright ? 1 : 0.15;
    const fx = fromNode.rect.x + fromNode.rect.width / 2;
    const fy = fromNode.rect.y + fromNode.rect.height;
    const tx = toNode.rect.x + toNode.rect.width / 2;
    const ty = toNode.rect.y;
    const midY = (fy + ty) / 2;
    ctx.beginPath();
    ctx.moveTo(fx, fy);
    ctx.lineTo(fx, midY);
    ctx.lineTo(tx, midY);
    ctx.lineTo(tx, ty);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function wireStroke(
  edge: AtlasGraphEdge,
  state: DrawState,
): {
  readonly color: string;
  readonly width: number;
  readonly dash: readonly number[];
  readonly endDots: boolean;
} {
  const { palette, blast, selectedNodeId } = state;
  if (blast?.edgeIds.has(edge.id)) {
    const isUpstream = edge.to === selectedNodeId || blast.upstream.has(edge.from);
    return {
      color: isUpstream ? palette.statusRunning : palette.statusWaiting,
      width: 2,
      dash: [],
      endDots: false,
    };
  }
  if (edge.kind === "violation" || edge.kind === "cycle") {
    return { color: palette.statusFailed, width: 2.5, dash: [], endDots: false };
  }
  if (edge.kind === "duplicate") {
    return { color: palette.statusWaiting, width: 1.5, dash: [2, 4], endDots: true };
  }
  if (edge.kind === "api") {
    const color =
      edge.severity === "danger"
        ? palette.statusFailed
        : edge.severity === "warning"
          ? palette.statusWaiting
          : palette.statusRunning;
    return { color, width: 2, dash: [6, 4], endDots: false };
  }
  return { color: palette.text2, width: 1.5, dash: [], endDots: false };
}

function drawWireLabel(
  ctx: CanvasRenderingContext2D,
  edge: AtlasGraphEdge,
  curve: CurvePoints,
  palette: CanvasPalette,
): void {
  if (!edge.label) return;
  const mid = evalBezier(curve, 0.5);
  ctx.font = "500 11px ui-monospace, monospace";
  const textWidth = ctx.measureText(edge.label).width;
  const padX = 6;
  const boxW = textWidth + padX * 2;
  const boxH = 20;
  ctx.fillStyle = palette.surface2;
  ctx.strokeStyle = palette.line2;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.roundRect(mid.x - boxW / 2, mid.y - boxH / 2, boxW, boxH, 4);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = palette.text1;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(edge.label, mid.x, mid.y);
}

function drawDepEdges(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  nodeById: ReadonlyMap<string, AtlasGraphNode>,
): void {
  const { graph, visibleEdgeIds, selectedEdgeId, hoveredEdgeId, palette } = state;
  for (const edge of graph.depEdges) {
    if (!visibleEdgeIds.has(edge.id)) continue;
    const fromNode = nodeById.get(edge.from);
    const toNode = nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;
    const curve = edgeCurve(fromNode.rect, toNode.rect);
    const style = wireStroke(edge, state);
    const active = selectedEdgeId === edge.id || hoveredEdgeId === edge.id;
    ctx.strokeStyle = active ? palette.focusRing : style.color;
    ctx.fillStyle = active ? palette.focusRing : style.color;
    ctx.lineWidth = active ? style.width + 1 : style.width;
    ctx.setLineDash([...style.dash]);
    ctx.beginPath();
    ctx.moveTo(curve.from.x, curve.from.y);
    ctx.bezierCurveTo(curve.cp1.x, curve.cp1.y, curve.cp2.x, curve.cp2.y, curve.to.x, curve.to.y);
    ctx.stroke();
    ctx.setLineDash([]);
    if (style.endDots) {
      ctx.beginPath();
      ctx.arc(curve.from.x, curve.from.y, 3.5, 0, Math.PI * 2);
      ctx.arc(curve.to.x, curve.to.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      const angle = Math.atan2(curve.to.y - curve.cp2.y, curve.to.x - curve.cp2.x);
      drawArrowhead(ctx, curve.to, angle, style.width > 2 ? 9 : 7);
    }
    if (active) drawWireLabel(ctx, edge, curve, palette);
  }
}

function traceNodeShape(ctx: CanvasRenderingContext2D, node: AtlasGraphNode): void {
  const { x, y, width: w, height: h } = node.rect;
  ctx.beginPath();
  if (node.kind === "folder") {
    const tabW = 38;
    const tabH = 7;
    ctx.moveTo(x + 6, y - tabH);
    ctx.lineTo(x + tabW, y - tabH);
    ctx.lineTo(x + tabW + 6, y);
    ctx.lineTo(x + w - 8, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + 8);
    ctx.lineTo(x + w, y + h - 8);
    ctx.quadraticCurveTo(x + w, y + h, x + w - 8, y + h);
    ctx.lineTo(x + 8, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - 8);
    ctx.lineTo(x, y);
    ctx.quadraticCurveTo(x, y - tabH, x + 6, y - tabH);
    ctx.closePath();
    return;
  }
  if (node.kind === "file") {
    const fold = 9;
    ctx.moveTo(x + 5, y);
    ctx.lineTo(x + w - fold, y);
    ctx.lineTo(x + w, y + fold);
    ctx.lineTo(x + w, y + h - 5);
    ctx.quadraticCurveTo(x + w, y + h, x + w - 5, y + h);
    ctx.lineTo(x + 5, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - 5);
    ctx.lineTo(x, y + 5);
    ctx.quadraticCurveTo(x, y, x + 5, y);
    ctx.closePath();
    return;
  }
  const radius = node.kind === "function" ? h / 2 : node.kind === "variable" ? 10 : 6;
  ctx.roundRect(x, y, w, h, radius);
}

function drawDeadHatch(ctx: CanvasRenderingContext2D, rect: Rect, color: string): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(rect.x, rect.y, rect.width, rect.height);
  ctx.clip();
  ctx.strokeStyle = color;
  ctx.globalAlpha *= 0.25;
  ctx.lineWidth = 1;
  for (let d = -rect.height; d < rect.width + rect.height; d += 8) {
    ctx.beginPath();
    ctx.moveTo(rect.x + d, rect.y);
    ctx.lineTo(rect.x + d - rect.height, rect.y + rect.height);
    ctx.stroke();
  }
  ctx.restore();
}

function nodeTag(node: AtlasGraphNode): string | null {
  if (node.apiTone !== null) return "API";
  if (node.subtype === "interface") return "I";
  if (node.subtype === "method") return "M";
  if (node.subtype === "doc") return "DOC";
  return null;
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}…`).width > maxWidth) end -= 1;
  return `${text.slice(0, end)}…`;
}

function drawNodeDecorations(
  ctx: CanvasRenderingContext2D,
  node: AtlasGraphNode,
  state: DrawState,
  accent: string,
): void {
  const { palette, selectedNodeId, blast } = state;
  const { x, y, width: w, height: h } = node.rect;
  if (node.kind === "class" && node.subtype !== "interface") {
    ctx.fillStyle = accent;
    ctx.fillRect(x, y + 3, 3, h - 6);
  }
  if (node.hotspotScore > 0) {
    const ratio = Math.min(1, Math.max(0.15, node.hotspotScore / 200));
    ctx.fillStyle = palette.statusWaiting;
    ctx.fillRect(x + 4, y + h - 3, (w - 8) * ratio, 2);
  }
  if (node.isGod) {
    ctx.strokeStyle = palette.statusFailed;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.strokeRect(x - 3, y - 3, w + 6, h + 6);
  }
  if (node.apiTone !== null) {
    ctx.strokeStyle =
      node.apiTone === "danger"
        ? palette.statusFailed
        : node.apiTone === "warning"
          ? palette.statusWaiting
          : palette.statusRunning;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.roundRect(x - 3, y - 3, w + 6, h + 6, node.kind === "function" ? h / 2 + 3 : 8);
    ctx.stroke();
  }
  const isSelected = selectedNodeId === node.id;
  const isUpstream = blast?.upstream.has(node.id) ?? false;
  const isDownstream = blast?.downstream.has(node.id) ?? false;
  if (isSelected || isUpstream || isDownstream) {
    ctx.strokeStyle = isSelected
      ? palette.focusRing
      : isUpstream
        ? palette.statusRunning
        : palette.statusWaiting;
    ctx.lineWidth = 2.5;
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.roundRect(x - 4, y - 4, w + 8, h + 8, node.kind === "function" ? h / 2 + 4 : 9);
    ctx.stroke();
  }
}

function drawNodeLabels(
  ctx: CanvasRenderingContext2D,
  node: AtlasGraphNode,
  palette: CanvasPalette,
  accent: string,
  k: number,
): void {
  const { x, y, width: w, height: h } = node.rect;
  if (k < 0.35) {
    if (node.severity !== "ok") {
      ctx.fillStyle = node.severity === "danger" ? palette.statusFailed : palette.statusWaiting;
      ctx.beginPath();
      ctx.arc(x + w - 8, y + 8, 4.5, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  const tag = nodeTag(node);
  let tagReserve = 0;
  if (tag) {
    ctx.font = "600 9px ui-monospace, monospace";
    const tw = ctx.measureText(tag).width + 8;
    tagReserve = tw + 6;
    ctx.fillStyle = palette.surface2;
    ctx.beginPath();
    ctx.roundRect(x + w - tw - 6, y + 6, tw, 15, 4);
    ctx.fill();
    ctx.fillStyle = node.apiTone !== null ? accent : palette.text2;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(tag, x + w - tw / 2 - 6, y + 13.5);
  }
  ctx.fillStyle = palette.text1;
  ctx.font = node.kind === "folder" ? "600 12px Inter, sans-serif" : "500 11px Inter, sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const showSub =
    k >= 0.65 && (node.kind === "folder" || node.kind === "file" || node.kind === "class");
  const titleY = showSub ? y + h * 0.36 : y + h / 2;
  ctx.fillText(fitText(ctx, node.title, w - 16 - tagReserve), x + 9, titleY);
  if (showSub) {
    ctx.fillStyle = palette.text3;
    ctx.font = "400 10px Inter, sans-serif";
    ctx.fillText(fitText(ctx, node.subtitle, w - 18), x + 9, y + h * 0.72);
  }
}

function isNodeDimmed(node: AtlasGraphNode, state: DrawState): boolean {
  const { highlightedNodes, blast, selectedNodeId } = state;
  if (highlightedNodes !== null && !highlightedNodes.has(node.id)) return true;
  if (
    blast &&
    selectedNodeId !== node.id &&
    !blast.upstream.has(node.id) &&
    !blast.downstream.has(node.id)
  ) {
    return true;
  }
  return false;
}

function drawSingleNode(
  ctx: CanvasRenderingContext2D,
  node: AtlasGraphNode,
  state: DrawState,
): void {
  const { palette, view } = state;
  const accent = KIND_COLOR[node.kind];
  const dimmed = isNodeDimmed(node, state);
  ctx.save();
  ctx.globalAlpha = dimmed ? 0.15 : node.isDead ? 0.55 : 1;

  traceNodeShape(ctx, node);
  ctx.fillStyle = node.subtype === "interface" ? palette.surface1 : KIND_FILL[node.kind];
  ctx.fill();

  if (node.isDead) drawDeadHatch(ctx, node.rect, accent);

  ctx.strokeStyle =
    node.severity === "danger"
      ? palette.statusFailed
      : node.severity === "warning"
        ? palette.statusWaiting
        : accent;
  ctx.lineWidth = node.severity === "ok" ? 1.25 : 1.75;
  ctx.setLineDash(node.subtype === "interface" || node.kind === "variable" ? [4, 3] : []);
  ctx.stroke();
  ctx.setLineDash([]);

  drawNodeDecorations(ctx, node, state, accent);
  drawNodeLabels(ctx, node, palette, accent, view.k);
  ctx.restore();
}

export function drawAtlasScene(ctx: CanvasRenderingContext2D, state: DrawState): void {
  const { graph, view, width, height, palette } = state;
  ctx.save();
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, width, height);

  ctx.translate(view.x, view.y);
  ctx.scale(view.k, view.k);

  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  drawTreeEdges(ctx, state, nodeById);
  drawDepEdges(ctx, state, nodeById);

  const minX = -view.x / view.k - 40;
  const maxX = (width - view.x) / view.k + 40;
  const minY = -view.y / view.k - 40;
  const maxY = (height - view.y) / view.k + 40;

  for (const node of graph.nodes) {
    const r = node.rect;
    if (r.x + r.width < minX || r.x > maxX || r.y + r.height < minY || r.y > maxY) continue;
    drawSingleNode(ctx, node, state);
  }
  ctx.restore();
}

export function hitTestNode(nodes: readonly AtlasGraphNode[], point: Point): AtlasGraphNode | null {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i];
    if (!node) continue;
    const r = node.rect;
    if (point.x >= r.x && point.x <= r.x + r.width && point.y >= r.y && point.y <= r.y + r.height) {
      return node;
    }
  }
  return null;
}

export function hitTestEdge(
  graph: AtlasGraph,
  visibleEdgeIds: ReadonlySet<string>,
  point: Point,
  tolerance: number,
): AtlasGraphEdge | null {
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const tolSq = tolerance * tolerance;
  for (const edge of graph.depEdges) {
    if (!visibleEdgeIds.has(edge.id)) continue;
    const fromNode = nodeById.get(edge.from);
    const toNode = nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;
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
