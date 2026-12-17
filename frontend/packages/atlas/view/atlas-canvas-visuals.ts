import type { Point, Rect } from "../../../shell/canvas/scene";
import { type edgeCurve, evalBezier } from "../scene/hit-index";
import type { AtlasGraphEdge, AtlasNodeKind } from "../scene/types";
import type { CellJiggle } from "./atlas-membrane-motion";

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
function drawApiDriftEdge(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
): string {
  ctx.save();
  ctx.lineWidth = lineWidth;
  ctx.setLineDash([5 * edgeInvK, 3 * edgeInvK]);
  ctx.strokeStyle = "#5eb8ff";
  traceBezierPoints(ctx, curve, 0, 0.48);
  ctx.stroke();
  ctx.strokeStyle = "#f06a5a";
  traceBezierPoints(ctx, curve, 0.52, 1);
  ctx.stroke();
  ctx.restore();
  const mid = evalBezier(curve, 0.5);
  const s = 4.2 * edgeInvK;
  ctx.save();
  ctx.fillStyle = "#f06a5a";
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 1.2 * edgeInvK;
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
    const p1 = evalBezier(curve, (pulsePhase % 1) * 0.46);
    const p2 = evalBezier(curve, 1 - (pulsePhase % 1) * 0.46);
    ctx.fillStyle = "#5eb8ff";
    ctx.beginPath();
    ctx.arc(p1.x, p1.y, 2.8 * edgeInvK, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = "#f06a5a";
    ctx.beginPath();
    ctx.arc(p2.x, p2.y, 2.8 * edgeInvK, 0, Math.PI * 2);
    ctx.fill();
  }
  return "#f06a5a";
}

function drawViolationEdge(
  ctx: CanvasRenderingContext2D,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
): string {
  const color = "#ff4757";
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  ctx.moveTo(curve.from.x, curve.from.y);
  ctx.lineTo(curve.to.x, curve.to.y);
  ctx.stroke();
  const b = {
    x: curve.from.x + (curve.to.x - curve.from.x) * 0.14,
    y: curve.from.y + (curve.to.y - curve.from.y) * 0.14,
  };
  const s = 3.8 * edgeInvK;
  ctx.beginPath();
  ctx.moveTo(b.x - s, b.y - s);
  ctx.lineTo(b.x + s, b.y + s);
  ctx.moveTo(b.x - s, b.y + s);
  ctx.lineTo(b.x + s, b.y - s);
  ctx.stroke();
  const angle = Math.atan2(curve.to.y - curve.from.y, curve.to.x - curve.from.x);
  drawArrowhead(
    ctx,
    {
      x: curve.from.x + (curve.to.x - curve.from.x) * 0.94,
      y: curve.from.y + (curve.to.y - curve.from.y) * 0.94,
    },
    angle,
    7.5 * edgeInvK,
  );
  if (pulsePhase > 0) {
    for (const offset of [0, 0.5]) {
      const t = (pulsePhase * 1.4 + offset) % 1;
      ctx.beginPath();
      ctx.arc(
        curve.from.x + (curve.to.x - curve.from.x) * t,
        curve.from.y + (curve.to.y - curve.from.y) * t,
        2.8 * edgeInvK,
        0,
        Math.PI * 2,
      );
      ctx.fillStyle = "#ffffff";
      ctx.fill();
    }
  }
  return color;
}
export function drawEdgeVisual(
  ctx: CanvasRenderingContext2D,
  edge: AtlasGraphEdge,
  curve: ReturnType<typeof edgeCurve>,
  lineWidth: number,
  edgeInvK: number,
  pulsePhase: number,
  _active: boolean,
  stateColor: string,
): string {
  if (edge.kind === "api_drift") {
    return drawApiDriftEdge(ctx, curve, lineWidth, edgeInvK, pulsePhase);
  }
  if (edge.kind === "violation") {
    return drawViolationEdge(ctx, curve, lineWidth, edgeInvK, pulsePhase);
  }
  if (edge.kind === "cycle") {
    const color = "#ff9f43";
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lineWidth;
    ctx.beginPath();
    ctx.moveTo(curve.from.x, curve.from.y);
    ctx.bezierCurveTo(curve.cp1.x, curve.cp1.y, curve.cp2.x, curve.cp2.y, curve.to.x, curve.to.y);
    ctx.stroke();
    const prev = evalBezier(curve, 0.88);
    const tip = evalBezier(curve, 0.94);
    drawArrowhead(ctx, tip, Math.atan2(tip.y - prev.y, tip.x - prev.x), 7.5 * edgeInvK);
    if (pulsePhase > 0) {
      for (const offset of [0, 0.33, 0.66]) {
        const pt = evalBezier(curve, (pulsePhase + offset) % 1);
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, 2.8 * edgeInvK, 0, Math.PI * 2);
        ctx.fillStyle = "#ffffff";
        ctx.fill();
      }
    }
    return color;
  }
  if (edge.kind === "duplicate") {
    const color = "#2dd4bf";
    const dx = curve.to.x - curve.from.x;
    const dy = curve.to.y - curve.from.y;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * 3 * edgeInvK;
    const ny = (dx / len) * 3 * edgeInvK;
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = lineWidth * 0.85;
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
      ctx.stroke();
    }
    return color;
  }

  ctx.save();
  ctx.strokeStyle = stateColor;
  ctx.fillStyle = stateColor;
  ctx.lineWidth = lineWidth;
  if (edge.kind === "hidden_coupling") ctx.setLineDash([3 * edgeInvK, 4 * edgeInvK]);
  ctx.beginPath();
  ctx.moveTo(curve.from.x, curve.from.y);
  ctx.bezierCurveTo(curve.cp1.x, curve.cp1.y, curve.cp2.x, curve.cp2.y, curve.to.x, curve.to.y);
  ctx.stroke();
  ctx.restore();
  const prev = evalBezier(curve, 0.88);
  const tip = evalBezier(curve, 0.94);
  drawArrowhead(ctx, tip, Math.atan2(tip.y - prev.y, tip.x - prev.x), 7.5 * edgeInvK);
  if (pulsePhase > 0) {
    const pulse = evalBezier(curve, pulsePhase % 1);
    ctx.beginPath();
    ctx.arc(pulse.x, pulse.y, 3.2 * edgeInvK, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
  return stateColor;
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
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1 / Math.max(0.15, viewK);
    ctx.stroke();
    return;
  }
  ctx.fillStyle = "rgba(255, 255, 255, 0.28)";
  ctx.fill();
}
