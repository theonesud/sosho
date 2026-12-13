import type { View } from "../../../shell/canvas/camera";
import type { Point, Rect } from "../../../shell/canvas/scene";
import type { BlastResult } from "../scene/blast";
import { pointInPolygon } from "../scene/hulls";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasHull,
  AtlasNodeKind,
  AtlasZoomScale,
} from "../scene/types";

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
  readonly view: View;
  readonly width: number;
  readonly height: number;
  readonly palette: CanvasPalette;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly hoveredNodeId: string | null;
  readonly traceLensId: string | null;
  readonly selectedEdgeId: string | null;
  readonly hoveredEdgeId: string | null;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly blast: BlastResult | null;
}

export function scaleForZoom(k: number): AtlasZoomScale {
  if (k < 0.45) return "overview";
  if (k < 1.0) return "files";
  return "symbols";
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
  class: "oklch(0.24 0.05 305)",
  function: "oklch(0.24 0.045 155)",
  variable: "oklch(0.25 0.045 75)",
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

function centerOf(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

function edgeCurve(fromRect: Rect, toRect: Rect): CurvePoints {
  const from = centerOf(fromRect);
  const to = centerOf(toRect);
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

function wireStroke(
  edge: AtlasGraphEdge,
  state: DrawState,
): {
  readonly color: string;
  readonly width: number;
  readonly dash: readonly number[];
} {
  const { palette, blast, selectedNodeId } = state;
  if (blast?.edgeIds.has(edge.id)) {
    const isUpstream = edge.to === selectedNodeId || blast.upstream.has(edge.from);
    return {
      color: isUpstream ? palette.statusRunning : palette.statusWaiting,
      width: 2.2,
      dash: [],
    };
  }
  if (edge.kind === "violation") {
    return { color: palette.statusFailed, width: 2, dash: [6, 4] };
  }
  if (edge.kind === "cycle") {
    return { color: palette.statusWaiting, width: 2.2, dash: [] };
  }
  if (edge.kind === "duplicate") {
    return { color: "oklch(0.76 0.14 305)", width: 1.6, dash: [3, 4] };
  }
  if (edge.kind === "api") {
    const color =
      edge.severity === "danger"
        ? palette.statusFailed
        : edge.severity === "warning"
          ? palette.statusWaiting
          : palette.statusRunning;
    return { color, width: 2.2, dash: [] };
  }
  return { color: palette.text2, width: 1.35, dash: [] };
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 8) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}...`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, end)}...`;
}
function traceSmoothHull(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  if (points.length < 3) return;
  const first = points[0];
  const last = points[points.length - 1];
  if (!first || !last) return;
  ctx.beginPath();
  ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  for (let i = 0; i < points.length; i += 1) {
    const curr = points[i];
    const next = points[(i + 1) % points.length];
    if (!curr || !next) continue;
    ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
  }
  ctx.closePath();
}

function computeSpotlightSet(state: DrawState): ReadonlySet<string> | null {
  const { traceLensId, selectedNodeId, hoveredNodeId, highlightedNodes, graph, visibleEdgeIds } =
    state;
  const focusId = traceLensId ?? selectedNodeId ?? hoveredNodeId;
  if (!focusId && highlightedNodes === null) return null;

  const active = new Set<string>();
  if (highlightedNodes) {
    for (const id of highlightedNodes) active.add(id);
  }
  if (focusId) {
    active.add(focusId);
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    let cur = byId.get(focusId)?.parentId ?? null;
    while (cur) {
      active.add(cur);
      cur = byId.get(cur)?.parentId ?? null;
    }
    for (const edge of graph.depEdges) {
      if (!visibleEdgeIds.has(edge.id) && edge.from !== focusId && edge.to !== focusId) continue;
      if (edge.from === focusId) active.add(edge.to);
      if (edge.to === focusId) active.add(edge.from);
    }
    for (const hull of graph.hulls) {
      if (hull.id === focusId) {
        for (const m of hull.memberIds) active.add(m);
      }
    }
  }
  return active;
}

function drawHulls(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): void {
  const { graph, palette, view, selectedNodeId, hoveredNodeId } = state;

  for (const hull of graph.hulls) {
    const isFolder = hull.kind === "folder";
    const isActive =
      spotlight === null || spotlight.has(hull.id) || hull.memberIds.some((m) => spotlight.has(m));
    const isFocused = hull.id === selectedNodeId || hull.id === hoveredNodeId;

    ctx.save();
    ctx.globalAlpha = isActive ? 1 : 0.15;
    traceSmoothHull(ctx, hull.points);

    if (isFolder) {
      ctx.fillStyle =
        hull.severity === "danger"
          ? "oklch(0.23 0.04 25 / 0.22)"
          : hull.severity === "warning"
            ? "oklch(0.23 0.035 80 / 0.2)"
            : "oklch(0.21 0.025 265 / 0.24)";
      ctx.fill();
      ctx.strokeStyle = isFocused
        ? palette.focusRing
        : hull.severity === "danger"
          ? "oklch(0.77 0.14 25 / 0.42)"
          : "oklch(1 0 0 / 0.12)";
      ctx.lineWidth = (isFocused ? 2 : 1) / Math.max(0.35, view.k);
      ctx.stroke();
    } else {
      const calm = scale === "overview" && !isFocused && hull.severity === "ok";
      ctx.fillStyle =
        hull.severity === "danger"
          ? "oklch(0.22 0.04 25 / 0.45)"
          : hull.severity === "warning"
            ? "oklch(0.22 0.035 80 / 0.4)"
            : calm
              ? "oklch(0.18 0.012 220 / 0.28)"
              : "oklch(0.18 0.012 220 / 0.56)";
      ctx.fill();
      if (!calm) {
        ctx.strokeStyle = isFocused
          ? palette.focusRing
          : hull.severity === "danger"
            ? palette.statusFailed
            : hull.severity === "warning"
              ? palette.statusWaiting
              : "oklch(1 0 0 / 0.14)";
        ctx.lineWidth = (isFocused ? 2 : 1) / Math.max(0.5, view.k);
        ctx.stroke();
      }
    }
    ctx.restore();
  }
}
function drawDepEdges(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  nodeById: ReadonlyMap<string, AtlasGraphNode>,
): void {
  const { graph, visibleEdgeIds, selectedEdgeId, hoveredEdgeId, palette } = state;
  if (visibleEdgeIds.size === 0) return;

  for (const edge of graph.depEdges) {
    if (!visibleEdgeIds.has(edge.id)) continue;
    const fromNode = nodeById.get(edge.from);
    const toNode = nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;

    const curve = edgeCurve(fromNode.rect, toNode.rect);
    const style = wireStroke(edge, state);
    const active = edge.id === selectedEdgeId || edge.id === hoveredEdgeId;

    ctx.save();
    ctx.globalAlpha = active ? 1 : 0.78;
    ctx.strokeStyle = active ? palette.focusRing : style.color;
    ctx.fillStyle = active ? palette.focusRing : style.color;
    ctx.lineWidth = active ? style.width + 1 : style.width;
    ctx.setLineDash([...style.dash]);
    ctx.beginPath();
    ctx.moveTo(curve.from.x, curve.from.y);
    ctx.bezierCurveTo(curve.cp1.x, curve.cp1.y, curve.cp2.x, curve.cp2.y, curve.to.x, curve.to.y);
    ctx.stroke();
    ctx.setLineDash([]);

    const prev = evalBezier(curve, 0.88);
    const tip = evalBezier(curve, 0.94);
    const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
    drawArrowhead(ctx, tip, angle, 7);

    if (active && edge.label) {
      const mid = evalBezier(curve, 0.5);
      ctx.font = "500 10px JetBrains Mono, monospace";
      const tw = ctx.measureText(edge.label).width + 10;
      ctx.fillStyle = palette.surface1;
      ctx.beginPath();
      ctx.roundRect(mid.x - tw / 2, mid.y - 9, tw, 18, 4);
      ctx.fill();
      ctx.strokeStyle = palette.focusRing;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = palette.text1;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(edge.label, mid.x, mid.y);
    }
    ctx.restore();
  }
}

function drawSymbolShape(
  ctx: CanvasRenderingContext2D,
  node: AtlasGraphNode,
  cx: number,
  cy: number,
  r: number,
): void {
  ctx.beginPath();
  if (node.kind === "class") {
    ctx.roundRect(cx - r, cy - r, r * 2, r * 2, 4);
  } else if (node.kind === "variable") {
    ctx.moveTo(cx, cy - r);
    ctx.lineTo(cx + r, cy);
    ctx.lineTo(cx, cy + r);
    ctx.lineTo(cx - r, cy);
    ctx.closePath();
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  }
}

function drawSymbols(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): void {
  const { graph, palette, selectedNodeId, hoveredNodeId, traceLensId } = state;

  for (const node of graph.nodes) {
    if (node.kind === "folder" || node.kind === "file") continue;
    const cx = node.rect.x + node.rect.width / 2;
    const cy = node.rect.y + node.rect.height / 2;
    const r = node.radius ?? 8;
    const isFocused =
      node.id === selectedNodeId || node.id === hoveredNodeId || node.id === traceLensId;
    const isActive = spotlight === null || spotlight.has(node.id);
    const calmDot = scale === "overview" && !isFocused && (spotlight === null || !isActive);

    ctx.save();
    ctx.globalAlpha = !isActive ? 0.15 : calmDot ? 0.62 : node.isDead ? 0.5 : 1;

    if (node.hotspotScore > 0 && isActive && !calmDot) {
      ctx.beginPath();
      ctx.arc(cx, cy, r + 5, 0, Math.PI * 2);
      ctx.fillStyle = "oklch(0.85 0.12 80 / 0.2)";
      ctx.fill();
    }

    drawSymbolShape(ctx, node, cx, cy, r);
    ctx.fillStyle = calmDot ? KIND_COLOR[node.kind] : KIND_FILL[node.kind];
    ctx.fill();

    if (!calmDot) {
      ctx.strokeStyle = isFocused
        ? palette.focusRing
        : node.severity === "danger"
          ? palette.statusFailed
          : node.severity === "warning"
            ? palette.statusWaiting
            : KIND_COLOR[node.kind];
      ctx.lineWidth = isFocused ? 2.4 : 1.4;
      if (node.isDead) ctx.setLineDash([3, 3]);
      ctx.stroke();
      ctx.setLineDash([]);
    }
    ctx.restore();
  }
}

interface LabelBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

class LabelPlacer {
  private readonly placed: LabelBox[] = [];

  tryPlace(x: number, y: number, w: number, h: number, pad = 4): boolean {
    for (const box of this.placed) {
      if (
        x - pad < box.x + box.w &&
        x + w + pad > box.x &&
        y - pad < box.y + box.h &&
        y + h + pad > box.y
      ) {
        return false;
      }
    }
    this.placed.push({ x, y, w, h });
    return true;
  }
}

function drawLabelPill(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  text: string,
  sx: number,
  sy: number,
  font: string,
  color: string,
  align: "center" | "left",
  widthLimit: number,
): void {
  ctx.font = font;
  const display = fitText(ctx, text, widthLimit);
  if (!display) return;
  const tw = ctx.measureText(display).width;
  const w = tw + 10;
  const h = 18;
  const rx = align === "center" ? sx - w / 2 : sx;
  const ry = sy - h / 2;
  if (!placer.tryPlace(rx, ry, w, h)) return;

  ctx.fillStyle = "oklch(0.145 0.006 260 / 0.86)";
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(display, rx + 5, sy);
}

function drawScreenLabels(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): void {
  const { graph, view, width, height, palette, selectedNodeId, hoveredNodeId, traceLensId } = state;
  const placer = new LabelPlacer();
  const toScreenX = (wx: number) => view.x + wx * view.k;
  const toScreenY = (wy: number) => view.y + wy * view.k;
  const inViewport = (sx: number, sy: number) =>
    sx >= -80 && sx <= width + 80 && sy >= -40 && sy <= height + 40;

  const folders = graph.hulls.filter((h) => h.kind === "folder");
  folders.sort((a, b) => b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height);
  for (const hull of folders) {
    const isActive =
      spotlight === null || spotlight.has(hull.id) || hull.memberIds.some((m) => spotlight.has(m));
    if (!isActive) continue;
    const sx = toScreenX(scale === "overview" ? hull.center.x : hull.bounds.x + 8);
    const sy = toScreenY(hull.bounds.y) - 10;
    if (!inViewport(sx, sy)) continue;
    drawLabelPill(
      ctx,
      placer,
      hull.title,
      sx,
      sy,
      scale === "overview" ? "600 13px Inter, sans-serif" : "600 12px Inter, sans-serif",
      palette.text1,
      scale === "overview" ? "center" : "left",
      220,
    );
  }

  if (scale !== "overview") {
    const files = graph.hulls.filter((h) => h.kind === "file");
    files.sort((a, b) => {
      const af = a.id === selectedNodeId || a.id === hoveredNodeId ? 1 : 0;
      const bf = b.id === selectedNodeId || b.id === hoveredNodeId ? 1 : 0;
      if (af !== bf) return bf - af;
      const as = a.severity === "danger" ? 2 : a.severity === "warning" ? 1 : 0;
      const bs = b.severity === "danger" ? 2 : b.severity === "warning" ? 1 : 0;
      if (as !== bs) return bs - as;
      return b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height;
    });
    for (const hull of files) {
      const isFocused = hull.id === selectedNodeId || hull.id === hoveredNodeId;
      const isActive =
        spotlight === null ||
        spotlight.has(hull.id) ||
        hull.memberIds.some((m) => spotlight.has(m));
      if (!isActive && !isFocused) continue;
      const sx = toScreenX(hull.center.x);
      const sy = toScreenY(hull.bounds.y) - 8;
      if (!inViewport(sx, sy)) continue;
      drawLabelPill(
        ctx,
        placer,
        hull.title,
        sx,
        sy,
        "500 11px Inter, sans-serif",
        hull.severity === "ok" ? palette.text2 : palette.text1,
        "center",
        180,
      );
    }
  }

  const symbols = graph.nodes.filter((n) => n.kind !== "folder" && n.kind !== "file");
  symbols.sort((a, b) => {
    const af = a.id === selectedNodeId || a.id === hoveredNodeId || a.id === traceLensId ? 1 : 0;
    const bf = b.id === selectedNodeId || b.id === hoveredNodeId || b.id === traceLensId ? 1 : 0;
    if (af !== bf) return bf - af;
    const aa = spotlight !== null && spotlight.has(a.id) ? 1 : 0;
    const ba = spotlight !== null && spotlight.has(b.id) ? 1 : 0;
    if (aa !== ba) return ba - aa;
    return (b.fanIn ?? 0) - (a.fanIn ?? 0);
  });

  for (const node of symbols) {
    const isFocused =
      node.id === selectedNodeId || node.id === hoveredNodeId || node.id === traceLensId;
    const isActive = spotlight === null || spotlight.has(node.id);
    const shouldShow =
      isFocused ||
      (scale === "symbols" && isActive) ||
      (spotlight !== null && isActive && view.k >= 0.5);
    if (!shouldShow) continue;
    const sx = toScreenX(node.rect.x + node.rect.width / 2);
    const sy = toScreenY(node.rect.y + node.rect.height / 2 + (node.radius ?? 8)) + 11;
    if (!inViewport(sx, sy)) continue;
    drawLabelPill(
      ctx,
      placer,
      node.title,
      sx,
      sy,
      `${isFocused ? 600 : 500} 11px Inter, sans-serif`,
      isFocused ? palette.text1 : palette.text2,
      "center",
      150,
    );
  }
}

export function drawAtlasScene(ctx: CanvasRenderingContext2D, state: DrawState): void {
  const { graph, view, width, height, palette } = state;
  const scale = scaleForZoom(view.k);
  const spotlight = computeSpotlightSet(state);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));

  ctx.save();
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, width, height);

  ctx.translate(view.x, view.y);
  ctx.scale(view.k, view.k);

  drawHulls(ctx, state, spotlight, scale);
  drawDepEdges(ctx, state, nodeById);
  drawSymbols(ctx, state, spotlight, scale);
  ctx.restore();

  drawScreenLabels(ctx, state, spotlight, scale);
}

export function hitTestNode(nodes: readonly AtlasGraphNode[], point: Point): AtlasGraphNode | null {
  for (let i = nodes.length - 1; i >= 0; i -= 1) {
    const node = nodes[i];
    if (!node || node.kind === "folder" || node.kind === "file") continue;
    const cx = node.rect.x + node.rect.width / 2;
    const cy = node.rect.y + node.rect.height / 2;
    const r = (node.radius ?? 8) + 5;
    if (Math.hypot(point.x - cx, point.y - cy) <= r) return node;
  }
  return null;
}

export function hitTestHull(hulls: readonly AtlasHull[], point: Point): AtlasHull | null {
  for (let i = hulls.length - 1; i >= 0; i -= 1) {
    const hull = hulls[i];
    if (hull && hull.kind === "file" && pointInPolygon(point, hull.points)) return hull;
  }
  for (let i = hulls.length - 1; i >= 0; i -= 1) {
    const hull = hulls[i];
    if (hull && hull.kind === "folder" && pointInPolygon(point, hull.points)) return hull;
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
