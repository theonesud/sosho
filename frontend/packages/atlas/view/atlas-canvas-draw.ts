import type { View } from "../../../shell/canvas/camera";
import type { Point, Rect } from "../../../shell/canvas/scene";
import {
  edgeCurve,
  evalBezier,
  type GraphRenderIndex,
  isSymbolVisibleAtScale,
  scaleForZoom,
} from "../scene/hit-index";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasSeverity,
  AtlasZoomScale,
} from "../scene/types";

export { scaleForZoom };

export interface CanvasPalette {
  readonly canvasBg: string;
  readonly surface1: string;
  readonly surface2: string;
  readonly line2: string;
  readonly text1: string;
  readonly text2: string;
  readonly text3: string;
  readonly statusRunning: string;
  readonly statusWaiting: string;
  readonly statusFailed: string;
}

export interface DrawState {
  readonly graph: AtlasGraph;
  readonly index: GraphRenderIndex;
  readonly view: View;
  readonly width: number;
  readonly height: number;
  readonly palette: CanvasPalette;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly directMatchedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly hoveredNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly hoveredEdgeId: string | null;
  readonly visibleEdges: readonly AtlasGraphEdge[];
}

const NEUTRAL_STROKE = "oklch(0.72 0.01 260)";
const NEUTRAL_FILL = "oklch(0.30 0.01 260)";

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
    statusRunning: cssVar(styles, "--status-running", "#5eb8ff"),
    statusWaiting: cssVar(styles, "--status-waiting", "#e5b84b"),
    statusFailed: cssVar(styles, "--status-failed", "#f06a5a"),
  };
}

function healthColor(severity: AtlasSeverity, palette: CanvasPalette, fallback: string): string {
  if (severity === "danger") return palette.statusFailed;
  if (severity === "warning") return palette.statusWaiting;
  return fallback;
}

function focusGlowColor(severity: AtlasSeverity, palette: CanvasPalette): string {
  if (severity === "danger") return palette.statusFailed;
  if (severity === "warning") return palette.statusWaiting;
  return "#ffffff";
}

function strokeWithGlow(
  ctx: CanvasRenderingContext2D,
  severity: AtlasSeverity,
  palette: CanvasPalette,
  isSelected: boolean,
  isSoft: boolean,
): void {
  if (isSelected) {
    ctx.shadowColor = focusGlowColor(severity, palette);
    ctx.shadowBlur = 18;
  } else if (isSoft) {
    ctx.shadowColor = focusGlowColor(severity, palette);
    ctx.shadowBlur = 10;
  }
  ctx.stroke();
  if (isSelected || isSoft) {
    ctx.shadowBlur = 0;
    ctx.shadowColor = "transparent";
  }
}
interface WorldViewport {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function worldViewport(view: View, width: number, height: number, pad: number): WorldViewport {
  return {
    minX: -view.x / view.k - pad,
    minY: -view.y / view.k - pad,
    maxX: (width - view.x) / view.k + pad,
    maxY: (height - view.y) / view.k + pad,
  };
}

function rectInViewport(rect: Rect, vp: WorldViewport): boolean {
  return (
    rect.x + rect.width >= vp.minX &&
    rect.x <= vp.maxX &&
    rect.y + rect.height >= vp.minY &&
    rect.y <= vp.maxY
  );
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
  readonly alpha: number;
} {
  const { palette } = state;
  const width = 1.4 + Math.min(1.8, Math.log2(edge.count ?? 1) * 0.5);
  const color = edge.severity === "danger" ? palette.statusFailed : palette.statusWaiting;
  return { color, width, alpha: edge.severity === "danger" ? 0.92 : 0.88 };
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

function addAncestors(id: string, index: GraphRenderIndex, active: Set<string>): void {
  let cur = index.nodeById.get(id)?.parentId ?? null;
  while (cur) {
    active.add(cur);
    cur = index.nodeById.get(cur)?.parentId ?? null;
  }
}

function computeSpotlightSet(state: DrawState): ReadonlySet<string> | null {
  const { selectedNodeId, selectedEdgeId, highlightedNodes, visibleEdges, graph, index } = state;
  if (!selectedNodeId && !selectedEdgeId && highlightedNodes === null) return null;

  const active = new Set<string>();
  if (highlightedNodes) {
    for (const id of highlightedNodes) active.add(id);
  }
  if (selectedEdgeId) {
    const edge =
      visibleEdges.find((e) => e.id === selectedEdgeId) ??
      graph.depEdges.find((e) => e.id === selectedEdgeId);
    if (edge) {
      active.add(edge.from);
      active.add(edge.to);
      addAncestors(edge.from, index, active);
      addAncestors(edge.to, index, active);
    }
  }
  if (selectedNodeId) {
    active.add(selectedNodeId);
    addAncestors(selectedNodeId, index, active);
    for (const neighbor of index.neighborsById.get(selectedNodeId) ?? []) {
      active.add(neighbor);
      addAncestors(neighbor, index, active);
    }
    const hull = index.hullById.get(selectedNodeId);
    if (hull) {
      for (const m of hull.memberIds) active.add(m);
    }
    for (const edge of visibleEdges) {
      active.add(edge.from);
      active.add(edge.to);
      addAncestors(edge.from, index, active);
      addAncestors(edge.to, index, active);
    }
  }
  return active;
}

function drawFolderHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  state: DrawState,
): void {
  const depth = hull.depth ?? 1;
  const invK = 1 / Math.max(0.15, state.view.k);
  const sev = state.index.nodeById.get(hull.id)?.severity ?? hull.severity;
  const baseAlpha = depth === 0 ? 0.24 : depth === 1 ? 0.32 : depth === 2 ? 0.4 : 0.48;
  ctx.fillStyle = `oklch(0.24 0.008 260 / ${baseAlpha})`;
  ctx.fill();
  const baseStroke =
    depth === 0
      ? "oklch(1 0 0 / 0.30)"
      : depth === 1
        ? "oklch(1 0 0 / 0.24)"
        : "oklch(1 0 0 / 0.18)";
  ctx.strokeStyle =
    isSelected || isSoft
      ? focusGlowColor(sev, state.palette)
      : healthColor(sev, state.palette, baseStroke);
  ctx.lineWidth =
    (isSelected ? 2.6 : isSoft ? 2.0 : depth === 0 ? 1.4 : depth === 1 ? 1.2 : 1.0) * invK;
  strokeWithGlow(ctx, sev, state.palette, isSelected, isSoft);
}

function drawSymbolContainerHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  state: DrawState,
): void {
  const invK = 1 / Math.max(0.25, state.view.k);
  const sev = state.index.nodeById.get(hull.id)?.severity ?? "ok";
  ctx.fillStyle = "oklch(0.32 0.01 260 / 0.65)";
  ctx.fill();
  ctx.strokeStyle =
    isSelected || isSoft
      ? focusGlowColor(sev, state.palette)
      : healthColor(sev, state.palette, "oklch(1 0 0 / 0.28)");
  ctx.lineWidth = (isSelected ? 2.6 : isSoft ? 2.0 : 1.1) * invK;
  strokeWithGlow(ctx, sev, state.palette, isSelected, isSoft);
}

function drawFileHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  scale: AtlasZoomScale,
  state: DrawState,
): void {
  const invK = 1 / Math.max(0.15, state.view.k);
  const fileSev = state.index.nodeById.get(hull.id)?.severity ?? "ok";
  const calm = scale === "overview" && !isSelected && !isSoft && fileSev === "ok";
  ctx.fillStyle = calm ? "oklch(0.28 0.009 260 / 0.55)" : "oklch(0.30 0.009 260 / 0.72)";
  ctx.fill();
  const baseStroke = calm ? "oklch(1 0 0 / 0.22)" : "oklch(1 0 0 / 0.30)";
  ctx.strokeStyle =
    isSelected || isSoft
      ? focusGlowColor(fileSev, state.palette)
      : healthColor(fileSev, state.palette, baseStroke);
  const weight = isSelected
    ? 2.6
    : isSoft
      ? 2.0
      : fileSev === "danger"
        ? 1.35
        : fileSev === "warning"
          ? 1.25
          : 1.0;
  ctx.lineWidth = weight * invK;
  strokeWithGlow(ctx, fileSev, state.palette, isSelected, isSoft);
}

function drawHulls(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
): void {
  const { graph, index, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;

  for (const hull of graph.hulls) {
    if (!rectInViewport(hull.bounds, vp)) continue;
    const isFolder = hull.kind === "folder";
    const isSymbolContainer = hull.kind === "type" || hull.kind === "function";
    if (isSymbolContainer) {
      if (scale === "overview") continue;
      const hullNode = index.nodeById.get(hull.id);
      if (hullNode && !isSymbolVisibleAtScale(hullNode, index, scale)) continue;
    }

    const isActive =
      spotlight === null || spotlight.has(hull.id) || hull.memberIds.some((m) => spotlight.has(m));
    const isSelected = hull.id === selectedNodeId;
    const isSoft = hull.id === hoveredNodeId || (directMatchedNodes?.has(hull.id) ?? false);

    ctx.globalAlpha = isActive ? 1 : 0.28;
    traceSmoothHull(ctx, hull.points);

    if (isFolder) drawFolderHull(ctx, hull, isSelected, isSoft, state);
    else if (isSymbolContainer) drawSymbolContainerHull(ctx, hull, isSelected, isSoft, state);
    else drawFileHull(ctx, hull, isSelected, isSoft, scale, state);
  }
  ctx.globalAlpha = 1;
}
function drawDepEdges(ctx: CanvasRenderingContext2D, state: DrawState, vp: WorldViewport): void {
  const { index, visibleEdges, selectedEdgeId, hoveredEdgeId, palette, view } = state;
  if (visibleEdges.length === 0) return;
  const edgeInvK = 1 / Math.max(0.25, view.k);

  for (const edge of visibleEdges) {
    const fromNode = index.nodeById.get(edge.from);
    const toNode = index.nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;
    const minX = Math.min(fromNode.rect.x, toNode.rect.x) - 100;
    const maxX =
      Math.max(fromNode.rect.x + fromNode.rect.width, toNode.rect.x + toNode.rect.width) + 100;
    const minY = Math.min(fromNode.rect.y, toNode.rect.y) - 100;
    const maxY =
      Math.max(fromNode.rect.y + fromNode.rect.height, toNode.rect.y + toNode.rect.height) + 100;
    if (maxX < vp.minX || minX > vp.maxX || maxY < vp.minY || minY > vp.maxY) continue;

    const curve = index.curveByEdgeId.get(edge.id) ?? edgeCurve(fromNode.rect, toNode.rect);
    const style = wireStroke(edge, state);
    const isSelected = edge.id === selectedEdgeId;
    const isHovered = edge.id === hoveredEdgeId;
    const active = isSelected || isHovered;

    ctx.globalAlpha = active ? 1 : style.alpha;
    ctx.strokeStyle = style.color;
    ctx.fillStyle = style.color;
    ctx.lineWidth =
      (isSelected ? style.width + 1.2 : isHovered ? style.width + 0.6 : style.width) * edgeInvK;
    ctx.beginPath();
    ctx.moveTo(curve.from.x, curve.from.y);
    ctx.bezierCurveTo(curve.cp1.x, curve.cp1.y, curve.cp2.x, curve.cp2.y, curve.to.x, curve.to.y);
    strokeWithGlow(ctx, edge.severity, palette, isSelected, isHovered);

    const prev = evalBezier(curve, 0.88);
    const tip = evalBezier(curve, 0.94);
    const angle = Math.atan2(tip.y - prev.y, tip.x - prev.x);
    drawArrowhead(ctx, tip, angle, 7.5 * edgeInvK);

    if (active && edge.label) {
      const mid = evalBezier(curve, 0.5);
      ctx.font = "500 10px JetBrains Mono, monospace";
      const tw = ctx.measureText(edge.label).width + 10;
      ctx.fillStyle = palette.surface1;
      ctx.beginPath();
      ctx.roundRect(mid.x - tw / 2, mid.y - 9, tw, 18, 4);
      ctx.fill();
      ctx.strokeStyle = style.color;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = palette.text1;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(edge.label, mid.x, mid.y);
    }
  }
  ctx.globalAlpha = 1;
}

function drawSymbolShape(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
}

function drawSymbols(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
): void {
  if (scale === "overview") return;
  const { index, palette, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;

  for (const node of index.symbolNodes) {
    if (!isSymbolVisibleAtScale(node, index, scale)) continue;
    if (!rectInViewport(node.rect, vp)) continue;
    const cx = node.rect.x + node.rect.width / 2;
    const cy = node.rect.y + node.rect.height / 2;
    const r = node.radius ?? 8;
    const isSelected = node.id === selectedNodeId;
    const isSoft = node.id === hoveredNodeId || (directMatchedNodes?.has(node.id) ?? false);
    const isActive = spotlight === null || spotlight.has(node.id);

    ctx.globalAlpha = isActive ? 1 : 0.28;

    drawSymbolShape(ctx, cx, cy, r);
    ctx.fillStyle = NEUTRAL_FILL;
    ctx.fill();

    ctx.strokeStyle =
      isSelected || isSoft
        ? focusGlowColor(node.severity, palette)
        : healthColor(node.severity, palette, NEUTRAL_STROKE);
    ctx.lineWidth = isSelected ? 2.6 : isSoft ? 2.0 : 1.4;
    strokeWithGlow(ctx, node.severity, palette, isSelected, isSoft);
  }
  ctx.globalAlpha = 1;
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

export interface PlacedFolderLabel {
  readonly id: string;
  readonly rect: Rect;
  readonly bounds: Rect;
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
): Rect | null {
  ctx.font = font;
  const display = fitText(ctx, text, widthLimit);
  if (!display) return null;
  const tw = ctx.measureText(display).width;
  const w = tw + 10;
  const h = 18;
  const rx = align === "center" ? sx - w / 2 : sx;
  const ry = sy - h / 2;
  if (!placer.tryPlace(rx, ry, w, h)) return null;

  ctx.fillStyle = "oklch(0.145 0.006 260 / 0.86)";
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, h, 4);
  ctx.fill();
  ctx.fillStyle = color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(display, rx + 5, sy);
  return { x: rx, y: ry, width: w, height: h };
}

function inScreenViewport(sx: number, sy: number, width: number, height: number): boolean {
  return sx >= -80 && sx <= width + 80 && sy >= -40 && sy <= height + 40;
}

function drawFolderLabels(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): PlacedFolderLabel[] {
  const { index, view, width, height, palette, selectedNodeId, hoveredNodeId } = state;
  const maxDepth = scale === "overview" ? 1 : scale === "mid" ? 3 : 99;
  const placedLabels: PlacedFolderLabel[] = [];
  for (const hull of index.folderHulls) {
    const depth = hull.depth ?? 1;
    const isFocused = hull.id === selectedNodeId || hull.id === hoveredNodeId;
    if (depth > maxDepth && !isFocused) continue;
    const isActive =
      spotlight === null || spotlight.has(hull.id) || hull.memberIds.some((m) => spotlight.has(m));
    const faintDim = !isActive && !isFocused && depth === 1;
    if (!isActive && !isFocused && !faintDim) continue;
    const sx = view.x + (scale === "overview" ? hull.center.x : hull.bounds.x + 8) * view.k;
    const sy = view.y + hull.bounds.y * view.k - 10;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    const font =
      depth === 0
        ? "700 14px Inter, sans-serif"
        : depth === 1
          ? "600 13px Inter, sans-serif"
          : "600 11px Inter, sans-serif";
    if (faintDim) ctx.globalAlpha = 0.35;
    const rect = drawLabelPill(
      ctx,
      placer,
      hull.title,
      sx,
      sy,
      font,
      palette.text1,
      scale === "overview" ? "center" : "left",
      220,
    );
    if (faintDim) ctx.globalAlpha = 1;
    if (rect) placedLabels.push({ id: hull.id, rect, bounds: hull.bounds });
  }
  return placedLabels;
}

function drawFileLabels(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
): void {
  const { index, view, width, height, palette, selectedNodeId, hoveredNodeId } = state;
  const visibleFiles: { hull: (typeof index.fileHulls)[number]; sx: number; sy: number }[] = [];
  for (const hull of index.fileHulls) {
    const isFocused = hull.id === selectedNodeId || hull.id === hoveredNodeId;
    const isActive =
      spotlight === null || spotlight.has(hull.id) || hull.memberIds.some((m) => spotlight.has(m));
    if (!isActive && !isFocused) continue;
    const sx = view.x + hull.center.x * view.k;
    const sy = view.y + hull.bounds.y * view.k - 8;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    visibleFiles.push({ hull, sx, sy });
  }
  visibleFiles.sort((a, b) => {
    const af = a.hull.id === selectedNodeId || a.hull.id === hoveredNodeId ? 1 : 0;
    const bf = b.hull.id === selectedNodeId || b.hull.id === hoveredNodeId ? 1 : 0;
    if (af !== bf) return bf - af;
    const as = a.hull.severity === "danger" ? 2 : a.hull.severity === "warning" ? 1 : 0;
    const bs = b.hull.severity === "danger" ? 2 : b.hull.severity === "warning" ? 1 : 0;
    if (as !== bs) return bs - as;
    return b.hull.bounds.width * b.hull.bounds.height - a.hull.bounds.width * a.hull.bounds.height;
  });
  for (const { hull, sx, sy } of visibleFiles) {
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

function drawSymbolLabels(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): void {
  if (scale === "overview") return;
  const { index, view, width, height, palette, selectedNodeId, hoveredNodeId, directMatchedNodes } =
    state;
  const visibleSymbols: { node: AtlasGraphNode; sx: number; sy: number; isFocused: boolean }[] = [];
  for (const hull of index.symbolContainerHulls) {
    const hullNode = index.nodeById.get(hull.id);
    if (hullNode && !isSymbolVisibleAtScale(hullNode, index, scale)) continue;
    const isFocused = hull.id === selectedNodeId || hull.id === hoveredNodeId;
    const isDirect = directMatchedNodes?.has(hull.id) ?? false;
    if (!isFocused && !isDirect) continue;
    const sx = view.x + hull.center.x * view.k;
    const sy = view.y + hull.bounds.y * view.k - 8;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    drawLabelPill(
      ctx,
      placer,
      hull.title,
      sx,
      sy,
      `${isFocused ? 600 : 500} 11px Inter, sans-serif`,
      isFocused ? palette.text1 : palette.text2,
      "center",
      160,
    );
  }
  for (const node of index.symbolNodes) {
    if (!isSymbolVisibleAtScale(node, index, scale)) continue;
    const isFocused = node.id === selectedNodeId || node.id === hoveredNodeId;
    const isDirect = directMatchedNodes?.has(node.id) ?? false;
    if (!isFocused && !isDirect) continue;
    const sx = view.x + (node.rect.x + node.rect.width / 2) * view.k;
    const sy = view.y + (node.rect.y + node.rect.height / 2 + (node.radius ?? 8)) * view.k + 11;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    visibleSymbols.push({ node, sx, sy, isFocused });
  }
  visibleSymbols.sort((a, b) => {
    if (a.isFocused !== b.isFocused) return a.isFocused ? -1 : 1;
    const aa = spotlight?.has(a.node.id) ? 1 : 0;
    const ba = spotlight?.has(b.node.id) ? 1 : 0;
    if (aa !== ba) return ba - aa;
    return (b.node.fanIn ?? 0) - (a.node.fanIn ?? 0);
  });
  for (const { node, sx, sy, isFocused } of visibleSymbols) {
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

function drawScreenLabels(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): readonly PlacedFolderLabel[] {
  const placer = new LabelPlacer();
  const folderLabels = drawFolderLabels(ctx, placer, state, spotlight, scale);
  if (scale !== "overview") {
    drawFileLabels(ctx, placer, state, spotlight);
  }
  drawSymbolLabels(ctx, placer, state, spotlight, scale);
  return folderLabels;
}

export function drawAtlasScene(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
): readonly PlacedFolderLabel[] {
  const { view, width, height, palette } = state;
  const scale = scaleForZoom(view.k);
  const spotlight = computeSpotlightSet(state);
  const vp = worldViewport(view, width, height, 60 / Math.max(0.1, view.k));

  ctx.save();
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, width, height);

  ctx.translate(view.x, view.y);
  ctx.scale(view.k, view.k);

  drawHulls(ctx, state, spotlight, scale, vp);
  drawDepEdges(ctx, state, vp);
  drawSymbols(ctx, state, spotlight, scale, vp);
  ctx.restore();

  return drawScreenLabels(ctx, state, spotlight, scale);
}
