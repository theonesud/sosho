import type { Point, Rect } from "../../../shell/canvas/scene";
import { type CurvePoints, type edgeCurve, evalBezier } from "../scene/hit-index";
import type { AtlasGraphEdge, AtlasGraphNode, AtlasHull, AtlasNodeKind } from "../scene/types";
import { stampConnectionGlow, wireIssueRgb } from "./atlas-issue-stamps";
import {
  appendSmoothContainer,
  type CellJiggle,
  type MembraneBreath,
  seedFromId,
  zoomAlpha,
} from "./atlas-membrane-motion";

export interface HullEntry {
  readonly hull: AtlasHull;
  readonly jiggle: CellJiggle | undefined;
  readonly breath: MembraneBreath | undefined;
  readonly isSelected: boolean;
  readonly isSoft: boolean;
  readonly isActive: boolean;
  readonly zoomFade: number;
  readonly depth: number;
}

export interface SymbolDrawEntry {
  readonly node: AtlasGraphNode;
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly jiggle: CellJiggle | undefined;
  readonly isSelected: boolean;
  readonly isSoft: boolean;
  readonly isActive: boolean;
  readonly fade: number;
}

const NEUTRAL_SYMBOL_FILL = "#0a1d28";

export function drawBatchedSymbols(
  ctx: CanvasRenderingContext2D,
  entries: readonly SymbolDrawEntry[],
  viewK: number,
  invK: number,
): void {
  if (entries.length === 0) return;
  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (const e of entries) {
    const cx = e.cx + (e.jiggle ? e.jiggle.dx : 0);
    const cy = e.cy + (e.jiggle ? e.jiggle.dy : 0);
    const rx = e.jiggle ? Math.max(1, e.r * e.jiggle.sx) : e.r;
    const ry = e.jiggle ? Math.max(1, e.r * e.jiggle.sy) : e.r;
    ctx.moveTo(cx + rx, cy);
    if (e.jiggle) ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    else ctx.arc(cx, cy, rx, 0, Math.PI * 2);
  }
  ctx.fillStyle = NEUTRAL_SYMBOL_FILL;
  ctx.fill();
  ctx.strokeStyle = "rgba(148, 232, 246, 0.54)";
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.globalAlpha = 0.23;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctx.lineWidth = Math.max(0.8, 0.95 * invK);
  ctx.beginPath();
  for (const e of entries) {
    if (e.node.kind !== "type" || e.r * viewK < 4.5) continue;
    const ox = e.cx + (e.jiggle ? e.jiggle.dx + e.jiggle.nucleusLagX * 0.5 : 0);
    const oy = e.cy + (e.jiggle ? e.jiggle.dy + e.jiggle.nucleusLagY * 0.5 : 0);
    const ir = Math.max(1.5, e.r * 0.55);
    ctx.moveTo(ox + ir, oy);
    ctx.arc(ox, oy, ir, 0, Math.PI * 2);
  }
  ctx.stroke();

  ctx.globalAlpha = 0.2;
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.beginPath();
  for (const e of entries) {
    if (e.node.kind !== "function" || e.r * viewK < 4.5) continue;
    const ox = e.cx + (e.jiggle ? e.jiggle.dx + e.jiggle.nucleusLagX * 0.5 : 0);
    const oy = e.cy + (e.jiggle ? e.jiggle.dy + e.jiggle.nucleusLagY * 0.5 : 0);
    const ir = Math.max(1.2, e.r * 0.34);
    ctx.moveTo(ox + ir, oy);
    ctx.arc(ox, oy, ir, 0, Math.PI * 2);
  }
  ctx.fill();
}

export function drawHullBatch(
  ctx: CanvasRenderingContext2D,
  entries: readonly HullEntry[],
  fillStyle: string,
  strokeStyle: string,
  lineWidth: number,
  bilayerStyle?: string,
  bilayerWidth?: number,
): void {
  if (entries.length === 0) return;
  ctx.beginPath();
  for (const e of entries) {
    appendSmoothContainer(ctx, e.hull.points, e.hull.center, e.jiggle, e.breath);
  }
  ctx.fillStyle = fillStyle;
  ctx.fill();
  if (bilayerStyle && bilayerWidth) {
    ctx.strokeStyle = bilayerStyle;
    ctx.lineWidth = bilayerWidth;
    ctx.stroke();
  }
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function drawBatchedNuclei(
  ctx: CanvasRenderingContext2D,
  filesNormal: readonly HullEntry[],
  viewK: number,
): void {
  const nucleusAlpha = 1 - zoomAlpha(viewK, 0.55, 0.85);
  if (nucleusAlpha <= 0.02 || filesNormal.length === 0) return;
  ctx.globalAlpha = nucleusAlpha;
  ctx.fillStyle = "rgba(175, 242, 252, 0.56)";
  ctx.beginPath();
  for (const e of filesNormal) {
    const minSpan = Math.min(e.hull.bounds.width, e.hull.bounds.height);
    const seed = seedFromId(e.hull.id);
    const off = minSpan * 0.1;
    const r = Math.min(4.2, Math.max(2.0, e.hull.bounds.width * 0.075));
    const nx =
      e.hull.center.x +
      Math.cos(seed) * off +
      (e.jiggle ? e.jiggle.dx * 1.4 + e.jiggle.nucleusLagX : 0);
    const ny =
      e.hull.center.y +
      Math.sin(seed) * off +
      (e.jiggle ? e.jiggle.dy * 1.4 + e.jiggle.nucleusLagY : 0);
    ctx.moveTo(nx + r, ny);
    ctx.arc(nx, ny, r, 0, Math.PI * 2);
  }
  ctx.fill();
  ctx.fillStyle = "rgba(150, 235, 248, 0.28)";
  ctx.beginPath();
  for (const e of filesNormal) {
    const minSpan = Math.min(e.hull.bounds.width, e.hull.bounds.height);
    if (minSpan * viewK < 26) continue;
    const seed = seedFromId(e.hull.id);
    const dx = e.jiggle ? e.jiggle.dx * 0.8 : 0;
    const dy = e.jiggle ? e.jiggle.dy * 0.8 : 0;
    for (const ang of [seed + 2.1, seed - 2.3]) {
      const gx = e.hull.center.x + Math.cos(ang) * minSpan * 0.22 + dx;
      const gy = e.hull.center.y + Math.sin(ang) * minSpan * 0.22 + dy;
      ctx.moveTo(gx + 1.25, gy);
      ctx.arc(gx, gy, 1.25, 0, Math.PI * 2);
    }
  }
  ctx.fill();
}

export function flexEdgeCurve(
  curve: CurvePoints,
  fromJiggle?: CellJiggle,
  toJiggle?: CellJiggle,
): CurvePoints {
  if (!fromJiggle && !toJiggle) return curve;
  const fdx = fromJiggle ? fromJiggle.dx : 0;
  const fdy = fromJiggle ? fromJiggle.dy : 0;
  const tdx = toJiggle ? toJiggle.dx : 0;
  const tdy = toJiggle ? toJiggle.dy : 0;
  return {
    from: { x: curve.from.x + fdx, y: curve.from.y + fdy },
    cp1: { x: curve.cp1.x + fdx * 0.6 + tdx * 0.4, y: curve.cp1.y + fdy * 0.6 + tdy * 0.4 },
    cp2: { x: curve.cp2.x + fdx * 0.4 + tdx * 0.6, y: curve.cp2.y + fdy * 0.4 + tdy * 0.6 },
    to: { x: curve.to.x + tdx, y: curve.to.y + tdy },
  };
}

export function drawArrowhead(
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

function traceBezierPoints(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  tStart: number,
  tEnd: number,
  steps = 16,
): void {
  const first = evalBezier(curve, tStart);
  ctx.beginPath();
  ctx.moveTo(first.x, first.y);
  for (let i = 1; i <= steps; i += 1) {
    const pt = evalBezier(curve, tStart + ((tEnd - tStart) * i) / steps);
    ctx.lineTo(pt.x, pt.y);
  }
}
function strokeCurrentGlow(
  ctx: CanvasRenderingContext2D,
  hex: string,
  rgb: string,
  lineWidth: number,
): void {
  const prevAlpha = ctx.globalAlpha;
  const prevOp = ctx.globalCompositeOperation;
  ctx.globalCompositeOperation = "screen";
  ctx.strokeStyle = `rgba(${rgb}, 1)`;
  ctx.globalAlpha = prevAlpha * 0.16;
  ctx.lineWidth = lineWidth * 4.4;
  ctx.stroke();
  ctx.globalAlpha = prevAlpha * 0.34;
  ctx.lineWidth = lineWidth * 2.2;
  ctx.stroke();
  ctx.globalCompositeOperation = prevOp;
  ctx.globalAlpha = prevAlpha * 0.9;
  ctx.strokeStyle = hex;
  ctx.lineWidth = lineWidth * 0.95;
  ctx.stroke();
  ctx.globalAlpha = prevAlpha;
}

function strokeFilament(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  hex: string,
  rgb: string,
  lineWidth: number,
): void {
  ctx.beginPath();
  ctx.moveTo(curve.from.x, curve.from.y);
  ctx.bezierCurveTo(curve.cp1.x, curve.cp1.y, curve.cp2.x, curve.cp2.y, curve.to.x, curve.to.y);
  strokeCurrentGlow(ctx, hex, rgb, lineWidth);
}

function drawApiDriftEdge(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
): string {
  const palette = wireIssueRgb("api_drift");
  ctx.save();
  ctx.setLineDash([5 * edgeInvK, 3 * edgeInvK]);
  traceBezierPoints(ctx, curve, 0, 0.48);
  strokeCurrentGlow(ctx, "#4be3ff", "75, 227, 255", lineWidth);
  traceBezierPoints(ctx, curve, 0.52, 1);
  strokeCurrentGlow(ctx, palette.hex, palette.rgb, lineWidth);
  ctx.restore();

  const mid = evalBezier(curve, 0.5);
  const s = 4.0 * edgeInvK;
  ctx.save();
  ctx.fillStyle = palette.hex;
  ctx.strokeStyle = "rgba(215, 248, 255, 0.85)";
  ctx.lineWidth = 1.15 * edgeInvK;
  ctx.beginPath();
  ctx.moveTo(mid.x, mid.y - s);
  ctx.lineTo(mid.x + s, mid.y);
  ctx.lineTo(mid.x, mid.y + s);
  ctx.lineTo(mid.x - s, mid.y);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();
  ctx.restore();

  if (pulsePhase > 0) {
    const t = pulsePhase % 1;
    const p1 = evalBezier(curve, t * 0.48);
    const p2 = evalBezier(curve, 1 - t * 0.48);
    stampConnectionGlow(ctx, "75, 227, 255", p1.x, p1.y, 10 * edgeInvK, 0.78);
    stampConnectionGlow(ctx, palette.rgb, p2.x, p2.y, 10 * edgeInvK, 0.78);
    ctx.fillStyle = "#4be3ff";
    ctx.beginPath();
    ctx.arc(p1.x, p1.y, 2.7 * edgeInvK, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.hex;
    ctx.beginPath();
    ctx.arc(p2.x, p2.y, 2.7 * edgeInvK, 0, Math.PI * 2);
    ctx.fill();
  }
  return palette.hex;
}

function drawViolationEdge(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
): string {
  const palette = wireIssueRgb("violation");
  const prevAlpha = ctx.globalAlpha;
  strokeFilament(ctx, curve, palette.hex, palette.rgb, lineWidth);

  const prev = evalBezier(curve, 0.88);
  const tip = evalBezier(curve, 0.94);
  ctx.fillStyle = palette.hex;
  drawArrowhead(ctx, tip, Math.atan2(tip.y - prev.y, tip.x - prev.x), 8 * edgeInvK);
  if (pulsePhase > 0) {
    const t = (pulsePhase * 1.5) % 1;
    const head = evalBezier(curve, t);
    stampConnectionGlow(ctx, palette.rgb, head.x, head.y, 10 * edgeInvK, 0.78);
    for (let k = 2; k >= 0; k -= 1) {
      const pt = evalBezier(curve, Math.max(0, t - k * 0.035));
      ctx.globalAlpha = prevAlpha * (k === 0 ? 0.95 : 0.45 - k * 0.14);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, (2.8 - k * 0.6) * edgeInvK, 0, Math.PI * 2);
      ctx.fillStyle = k === 0 ? "#ffffff" : palette.hex;
      ctx.fill();
    }
    ctx.globalAlpha = prevAlpha;
  }
  return palette.hex;
}

function drawCycleEdge(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
): string {
  const palette = wireIssueRgb("cycle");
  strokeFilament(ctx, curve, palette.hex, palette.rgb, lineWidth);
  const prev = evalBezier(curve, 0.88);
  const tip = evalBezier(curve, 0.94);
  ctx.fillStyle = palette.hex;
  drawArrowhead(ctx, tip, Math.atan2(tip.y - prev.y, tip.x - prev.x), 8 * edgeInvK);
  if (pulsePhase > 0) {
    for (const offset of [0, 0.33, 0.66]) {
      const pt = evalBezier(curve, (pulsePhase + offset) % 1);
      stampConnectionGlow(ctx, palette.rgb, pt.x, pt.y, 10 * edgeInvK, 0.78);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.5 * edgeInvK, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    }
  }
  return palette.hex;
}

function drawDuplicateEdge(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
): string {
  const palette = wireIssueRgb("duplicate");
  const dx = curve.to.x - curve.from.x;
  const dy = curve.to.y - curve.from.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * 2.8 * edgeInvK;
  const ny = (dx / len) * 2.8 * edgeInvK;
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    ctx.moveTo(curve.from.x + nx * sign, curve.from.y + ny * sign);
    ctx.bezierCurveTo(
      curve.cp1.x + nx * sign,
      curve.cp1.y + ny * sign,
      curve.cp2.x + nx * sign,
      curve.cp2.y + ny * sign,
      curve.to.x + nx * sign,
      curve.to.y + ny * sign,
    );
    strokeCurrentGlow(ctx, palette.hex, palette.rgb, lineWidth * 0.85);
  }
  if (pulsePhase > 0) {
    const t = pulsePhase % 1;
    for (const pos of [0.5 - t * 0.48, 0.5 + t * 0.48]) {
      const pt = evalBezier(curve, pos);
      stampConnectionGlow(ctx, palette.rgb, pt.x, pt.y, 10 * edgeInvK, 0.78);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.5 * edgeInvK, 0, Math.PI * 2);
      ctx.fillStyle = palette.hex;
      ctx.fill();
    }
  }
  return palette.hex;
}

export function drawEdgeVisual(
  ctx: CanvasRenderingContext2D,
  edge: AtlasGraphEdge,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
  _active: boolean,
  _stateColor: string,
): string {
  if (edge.kind === "api_drift")
    return drawApiDriftEdge(ctx, curve, lineWidth, edgeInvK, pulsePhase);
  if (edge.kind === "violation")
    return drawViolationEdge(ctx, curve, lineWidth, edgeInvK, pulsePhase);
  if (edge.kind === "cycle") return drawCycleEdge(ctx, curve, lineWidth, edgeInvK, pulsePhase);
  if (edge.kind === "duplicate")
    return drawDuplicateEdge(ctx, curve, lineWidth, edgeInvK, pulsePhase);

  const palette = wireIssueRgb("hidden_coupling");
  ctx.save();
  ctx.setLineDash([3 * edgeInvK, 4 * edgeInvK]);
  strokeFilament(ctx, curve, palette.hex, palette.rgb, lineWidth * 0.9);
  ctx.restore();
  if (pulsePhase > 0) {
    const t = (pulsePhase * 0.85) % 1;
    for (const pos of [0.5 - t * 0.46, 0.5 + t * 0.46]) {
      const pt = evalBezier(curve, pos);
      stampConnectionGlow(ctx, palette.rgb, pt.x, pt.y, 10 * edgeInvK, 0.78);
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 2.3 * edgeInvK, 0, Math.PI * 2);
      ctx.fillStyle = palette.hex;
      ctx.fill();
    }
  }
  return palette.hex;
}
export function drawEdgeRoleTag(
  ctx: CanvasRenderingContext2D,
  pt: Point,
  text: string,
  color: string,
  bg: string,
  invK: number,
): void {
  ctx.save();
  ctx.translate(pt.x, pt.y);
  ctx.scale(invK, invK);
  ctx.font = "600 10px Inter, sans-serif";
  const tw = ctx.measureText(text).width + 10;
  ctx.fillStyle = bg;
  ctx.beginPath();
  ctx.roundRect(-tw / 2, -18, tw, 16, 4);
  ctx.fill();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(text, 0, -10);
  ctx.restore();
}

export function drawFileNucleus(
  ctx: CanvasRenderingContext2D,
  center: Point,
  boundsWidth: number,
  color: string,
  jiggle: CellJiggle | undefined,
  alpha: number,
): void {
  if (alpha <= 0.02) return;
  const r = Math.min(4.2, Math.max(2.0, boundsWidth * 0.075));
  const nx = center.x + (jiggle ? jiggle.dx * 1.4 + jiggle.nucleusLagX : 0);
  const ny = center.y + (jiggle ? jiggle.dy * 1.4 + jiggle.nucleusLagY : 0);
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha;
  ctx.beginPath();
  ctx.arc(nx, ny, r, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = prevAlpha;
}

export function drawSymbolDetail(
  ctx: CanvasRenderingContext2D,
  kind: AtlasNodeKind,
  cx: number,
  cy: number,
  r: number,
  strokeColor: string,
  invK: number,
  viewK: number,
  jiggle: CellJiggle | undefined,
): void {
  if (r * viewK < 4.5 || kind === "variable") return;
  const ox = cx + (jiggle ? jiggle.dx + jiggle.nucleusLagX * 0.5 : 0);
  const oy = cy + (jiggle ? jiggle.dy + jiggle.nucleusLagY * 0.5 : 0);
  const prevAlpha = ctx.globalAlpha;
  if (kind === "type") {
    ctx.globalAlpha = prevAlpha * 0.55;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(0.8, 0.95 * invK);
    ctx.beginPath();
    ctx.arc(ox, oy, Math.max(1.5, r * 0.55), 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === "function") {
    ctx.globalAlpha = prevAlpha * 0.48;
    ctx.fillStyle = strokeColor;
    ctx.beginPath();
    ctx.arc(ox, oy, Math.max(1.2, r * 0.34), 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = prevAlpha;
}

export function drawSymbolShape(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  r: number,
  jiggle?: { readonly dx: number; readonly dy: number; readonly sx: number; readonly sy: number },
): void {
  ctx.beginPath();
  if (jiggle) {
    ctx.ellipse(
      cx + jiggle.dx,
      cy + jiggle.dy,
      Math.max(1, r * jiggle.sx),
      Math.max(1, r * jiggle.sy),
      0,
      0,
      Math.PI * 2,
    );
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  }
}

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

export class LabelPlacer {
  private readonly placed: {
    readonly x: number;
    readonly y: number;
    readonly w: number;
    readonly h: number;
  }[] = [];

  constructor(
    private readonly width = Number.POSITIVE_INFINITY,
    private readonly height = Number.POSITIVE_INFINITY,
    private readonly obstacles: readonly Rect[] = [],
  ) {}

  fits(x: number, y: number, w: number, h: number): boolean {
    if (x < 4 || y < 4 || x + w > this.width - 4 || y + h > this.height - 4) return false;
    return !this.obstacles.some(
      (o) => x < o.x + o.width && x + w > o.x && y < o.y + o.height && y + h > o.y,
    );
  }

  tryPlace(x: number, y: number, w: number, h: number, pad = 4, force = false): boolean {
    if (!this.fits(x, y, w, h)) return false;
    if (!force) {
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
    }
    this.placed.push({ x, y, w, h });
    return true;
  }
}

export function drawBatchedLod(
  ctx: CanvasRenderingContext2D,
  lodFolders: readonly AtlasHull[],
  lodFiles: readonly AtlasHull[],
  viewK: number,
): void {
  if (lodFolders.length > 0) {
    ctx.globalAlpha = 0.55;
    ctx.strokeStyle = "rgba(115, 215, 232, 0.28)";
    ctx.lineWidth = 1 / Math.max(0.15, viewK);
    ctx.beginPath();
    for (const h of lodFolders) {
      const cx = h.bounds.x + h.bounds.width * 0.5;
      const cy = h.bounds.y + h.bounds.height * 0.5;
      const r = Math.max(1.5, Math.min(h.bounds.width, h.bounds.height) * 0.44);
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
  if (lodFiles.length > 0) {
    ctx.globalAlpha = 0.55;
    ctx.fillStyle = "rgba(120, 215, 232, 0.34)";
    ctx.beginPath();
    for (const h of lodFiles) {
      const cx = h.bounds.x + h.bounds.width * 0.5;
      const cy = h.bounds.y + h.bounds.height * 0.5;
      const r = Math.max(1.5, Math.min(h.bounds.width, h.bounds.height) * 0.44);
      ctx.moveTo(cx + r, cy);
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}

export function drawHullLod(
  ctx: CanvasRenderingContext2D,
  bounds: Rect,
  isFolder: boolean,
  isActive: boolean,
  isSoft: boolean,
  screenSize: number,
  viewK: number,
): void {
  if (!isFolder && screenSize < 2.5 && !isSoft) return;
  ctx.globalAlpha = isActive ? (isSoft ? 0.9 : 0.55) : 0.18;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const r = Math.max(1.5, Math.min(bounds.width, bounds.height) * 0.44);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (isFolder) {
    ctx.strokeStyle = "rgba(115, 215, 232, 0.28)";
    ctx.lineWidth = 1 / Math.max(0.15, viewK);
    ctx.stroke();
    return;
  }
  ctx.fillStyle = "rgba(120, 215, 232, 0.34)";
  ctx.fill();
}
