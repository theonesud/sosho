import type { Point, Rect } from "../../../shell/canvas/scene";
import { type edgeCurve, evalBezier } from "../scene/hit-index";
import type { AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";

export type CellVisualKind =
  | "public_secret"
  | "god_modules"
  | "unused_code"
  | "hotspots"
  | "orphan_endpoint"
  | "broken_call"
  | "duplicates"
  | "technical";

const OUTDATED_KEYS: readonly AtlasIssueKey[] = ["config_drift", "doc_drift", "env_drift"];

export function primaryCellVisual(
  node: AtlasGraphNode | undefined,
  activeIssues: ReadonlySet<AtlasIssueKey> | undefined,
  _showTechnical: boolean | undefined,
): CellVisualKind | null {
  if (!node) return null;
  const issues = node.issues;
  if (activeIssues && activeIssues.size > 0 && !activeIssues.has("all_issues")) {
    if (
      (activeIssues.has("public_secret") && issues.has("public_secret")) ||
      (activeIssues.has("security_issues") && issues.has("security_issues")) ||
      (activeIssues.has("prod_errors") && issues.has("prod_errors"))
    ) {
      return "public_secret";
    }
    if (activeIssues.has("broken_call") && issues.has("broken_call")) return "broken_call";
    if (activeIssues.has("god_modules") && (node.isGod || issues.has("god_modules"))) {
      return "god_modules";
    }
    if (activeIssues.has("unused_code") && (node.isDead || issues.has("unused_code"))) {
      return "unused_code";
    }
    if (
      (activeIssues.has("hotspots") && issues.has("hotspots")) ||
      (activeIssues.has("complexity") && issues.has("complexity")) ||
      (activeIssues.has("untested") && issues.has("untested")) ||
      (activeIssues.has("perf_issues") && issues.has("perf_issues")) ||
      (activeIssues.has("a11y_issues") && issues.has("a11y_issues"))
    ) {
      return "hotspots";
    }
    if (activeIssues.has("orphan_endpoint") && issues.has("orphan_endpoint")) {
      return "orphan_endpoint";
    }
    if (activeIssues.has("duplicates") && issues.has("duplicates")) return "duplicates";
    for (const key of OUTDATED_KEYS) {
      if (activeIssues.has(key) && issues.has(key)) return "technical";
    }
    return null;
  }
  if (issues.has("public_secret") || issues.has("prod_errors") || issues.has("security_issues")) {
    return "public_secret";
  }
  if (issues.has("broken_call")) return "broken_call";
  if (node.isGod || issues.has("god_modules")) return "god_modules";
  if (node.isDead || issues.has("unused_code")) return "unused_code";
  if (
    issues.has("hotspots") ||
    issues.has("complexity") ||
    issues.has("untested") ||
    issues.has("perf_issues") ||
    issues.has("a11y_issues")
  ) {
    return "hotspots";
  }
  if (issues.has("orphan_endpoint")) return "orphan_endpoint";
  for (const key of OUTDATED_KEYS) {
    if (issues.has(key)) return "technical";
  }
  return null;
}

export function hotspotHeatColor(score: number): string {
  const t = Math.min(1, Math.max(0, score / 80));
  const r = Math.round(229 + (255 - 229) * t);
  const g = Math.round(184 + (107 - 184) * t);
  const b = Math.round(75 + (61 - 75) * t);
  return `rgb(${r}, ${g}, ${b})`;
}

export function drawDiagonalHatch(ctx: CanvasRenderingContext2D, bounds: Rect, invK: number): void {
  ctx.save();
  ctx.clip();
  const step = 7 * invK;
  const span = bounds.width + bounds.height;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
  ctx.lineWidth = 1 * invK;
  ctx.beginPath();
  for (let d = -bounds.height; d < span; d += step) {
    ctx.moveTo(bounds.x + d, bounds.y);
    ctx.lineTo(bounds.x + d - bounds.height, bounds.y + bounds.height);
  }
  ctx.stroke();
  ctx.restore();
}
export function drawOrphanSocket(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  invK: number,
  pulsePhase: number,
  bg: string,
): void {
  const alpha = 0.45 + 0.55 * (0.5 + 0.5 * Math.sin(pulsePhase * 2.4));
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.strokeStyle = "#9b87f5";
  ctx.lineWidth = 1.6 * invK;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 9 * invK, y - 5 * invK);
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(x + 12 * invK, y - 6.5 * invK, 3.2 * invK, 0, Math.PI * 2);
  ctx.fillStyle = bg;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

export function drawBrokenCallStub(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  invK: number,
  pulsePhase: number,
): void {
  ctx.save();
  ctx.strokeStyle = "#f06a5a";
  ctx.lineWidth = 1.8 * invK;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + 12 * invK, y - 6 * invK);
  ctx.stroke();
  const ex = x + 15 * invK;
  const ey = y - 7.5 * invK;
  const s = 3 * invK;
  ctx.beginPath();
  ctx.moveTo(ex - s, ey - s);
  ctx.lineTo(ex + s, ey + s);
  ctx.moveTo(ex - s, ey + s);
  ctx.lineTo(ex + s, ey - s);
  ctx.stroke();
  if (pulsePhase > 0) {
    const t = (pulsePhase * 1.4) % 1;
    ctx.beginPath();
    ctx.arc(x + 12 * invK * t, y - 6 * invK * t, 2.2 * invK, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }
  ctx.restore();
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
export interface FileVisualStyle {
  readonly visual: CellVisualKind | null;
  readonly score: number;
  readonly invK: number;
  readonly pulse: number;
  readonly isSelected: boolean;
  readonly isSoft: boolean;
  readonly defaultStroke: string;
  readonly defaultWidth: number;
  readonly focusStroke: string;
  readonly defaultFill: string;
  readonly canvasBg: string;
}

export function paintFileCellVisual(
  ctx: CanvasRenderingContext2D,
  bounds: Rect,
  center: Point,
  traceRipple: () => void,
  style: FileVisualStyle,
  strokeFn: (stroke: string, lw: number) => void,
): void {
  const { visual, invK, pulse, isSelected } = style;
  if (visual === "unused_code") {
    ctx.fillStyle = "#0d0e11";
    ctx.fill();
    drawDiagonalHatch(ctx, bounds, invK);
    traceRipple();
    ctx.save();
    ctx.setLineDash([4 * invK, 3 * invK]);
    strokeFn(isSelected ? style.focusStroke : "#555b66", (isSelected ? 2.2 : 1.3) * invK);
    ctx.restore();
    return;
  }

  ctx.fillStyle = visual === "god_modules" ? "rgba(255, 90, 54, 0.24)" : style.defaultFill;
  ctx.fill();

  if (visual === "hotspots") {
    const heat = hotspotHeatColor(style.score);
    const t = Math.min(1, Math.max(0, style.score / 80));
    ctx.save();
    ctx.globalAlpha *= 0.14 + 0.1 * Math.sin(pulse * (2 + t * 2.5));
    ctx.strokeStyle = heat;
    ctx.lineWidth = (4.5 + t * 3) * invK;
    ctx.stroke();
    ctx.restore();
    strokeFn(isSelected ? style.focusStroke : heat, (isSelected ? 2.2 : 1.5) * invK);
  } else if (visual === "god_modules") {
    ctx.save();
    ctx.globalAlpha *= 0.28 + 0.14 * Math.sin(pulse * 2.2);
    ctx.strokeStyle = "#ff5a36";
    ctx.lineWidth = 4.6 * invK;
    ctx.stroke();
    ctx.restore();
    strokeFn("#ff5a36", (isSelected ? 2.6 : 2.1) * invK);
  } else if (visual === "public_secret") {
    ctx.save();
    ctx.setLineDash([2 * invK, 4 * invK]);
    ctx.strokeStyle = "#ff2e88";
    ctx.lineWidth = 3.2 * invK;
    ctx.stroke();
    ctx.restore();
    strokeFn("#ff2e88", (isSelected ? 2.4 : 1.8) * invK);
    if (pulse > 0) {
      const ripple = 1 + (pulse % 1) * 0.22;
      ctx.save();
      ctx.globalAlpha *= (1 - (pulse % 1)) * 0.65;
      ctx.translate(center.x, center.y);
      ctx.scale(ripple, ripple);
      ctx.translate(-center.x, -center.y);
      traceRipple();
      ctx.strokeStyle = "#ff2e88";
      ctx.lineWidth = 1.6 * invK;
      ctx.stroke();
      ctx.restore();
    }
  } else if (visual === "technical") {
    ctx.save();
    ctx.setLineDash([2 * invK, 3 * invK]);
    strokeFn("rgba(196, 201, 212, 0.45)", 1.1 * invK);
    ctx.restore();
  } else {
    const stroke =
      visual === "duplicates"
        ? "#2dd4bf"
        : visual === "orphan_endpoint"
          ? "#9b87f5"
          : style.defaultStroke;
    strokeFn(stroke, style.defaultWidth);
  }

  if (visual === "orphan_endpoint") {
    drawOrphanSocket(
      ctx,
      bounds.x + bounds.width * 0.92,
      bounds.y + bounds.height * 0.25,
      invK,
      pulse,
      style.canvasBg,
    );
  } else if (visual === "broken_call") {
    drawBrokenCallStub(
      ctx,
      bounds.x + bounds.width * 0.92,
      bounds.y + bounds.height * 0.35,
      invK,
      pulse,
    );
  }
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
