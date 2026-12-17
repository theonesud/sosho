import type { Point, Rect } from "../../../shell/canvas/scene";
import { type edgeCurve, evalBezier } from "../scene/hit-index";
import type {
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasIssueKey,
  AtlasNodeKind,
  AtlasSeverity,
} from "../scene/types";
import type { CellJiggle } from "./atlas-membrane-motion";

export type CellVisualKind =
  | "public_secret"
  | "broken_call"
  | "api_drift"
  | "arch_violation"
  | "god_modules"
  | "hotspots"
  | "complexity"
  | "perf"
  | "a11y"
  | "untested"
  | "duplicates"
  | "orphan_endpoint"
  | "unused_code"
  | "technical";

const OUTDATED_KEYS: readonly AtlasIssueKey[] = ["config_drift", "doc_drift", "env_drift"];

const VISUAL_STROKE_HEX: Readonly<Record<CellVisualKind, string>> = {
  public_secret: "#ff3b82",
  broken_call: "#f06a5a",
  api_drift: "#f06a5a",
  arch_violation: "#ff5757",
  god_modules: "#ff6b35",
  hotspots: "#f5b841",
  complexity: "#a78bfa",
  perf: "#fb923c",
  a11y: "#38bdf8",
  untested: "#eab308",
  duplicates: "#2dd4bf",
  orphan_endpoint: "#c084fc",
  unused_code: "#7c8598",
  technical: "#60a5fa",
};

const VISUAL_FILL_RGB: Readonly<Record<CellVisualKind, string>> = {
  public_secret: "255, 59, 130",
  broken_call: "240, 106, 90",
  api_drift: "240, 106, 90",
  arch_violation: "255, 87, 87",
  god_modules: "255, 107, 53",
  hotspots: "245, 184, 65",
  complexity: "167, 139, 250",
  perf: "251, 146, 60",
  a11y: "56, 189, 248",
  untested: "234, 179, 8",
  duplicates: "45, 212, 191",
  orphan_endpoint: "192, 132, 252",
  unused_code: "124, 133, 152",
  technical: "96, 165, 250",
};

export function visualStrokeColor(visual: CellVisualKind): string {
  return VISUAL_STROKE_HEX[visual];
}

export function visualFillColor(visual: CellVisualKind, alpha: number): string {
  return `rgba(${VISUAL_FILL_RGB[visual]}, ${alpha})`;
}

export function activeIssueAccent(
  activeIssues: ReadonlySet<AtlasIssueKey> | undefined,
): CellVisualKind | null {
  if (!activeIssues || activeIssues.size === 0 || activeIssues.has("all_issues")) return null;
  if (
    activeIssues.has("public_secret") ||
    activeIssues.has("security_issues") ||
    activeIssues.has("prod_errors")
  ) {
    return "public_secret";
  }
  if (activeIssues.has("broken_call")) return "broken_call";
  if (activeIssues.has("type_drift")) return "api_drift";
  if (activeIssues.has("arch_violations") || activeIssues.has("cycles")) return "arch_violation";
  if (activeIssues.has("god_modules")) return "god_modules";
  if (activeIssues.has("complexity")) return "complexity";
  if (activeIssues.has("hotspots")) return "hotspots";
  if (activeIssues.has("perf_issues")) return "perf";
  if (activeIssues.has("a11y_issues")) return "a11y";
  if (activeIssues.has("untested")) return "untested";
  if (activeIssues.has("duplicates")) return "duplicates";
  if (activeIssues.has("orphan_endpoint")) return "orphan_endpoint";
  if (activeIssues.has("unused_code")) return "unused_code";
  for (const key of OUTDATED_KEYS) {
    if (activeIssues.has(key)) return "technical";
  }
  return null;
}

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
    if (activeIssues.has("type_drift") && issues.has("type_drift")) return "api_drift";
    if (
      (activeIssues.has("arch_violations") && issues.has("arch_violations")) ||
      (activeIssues.has("cycles") && issues.has("cycles"))
    ) {
      return "arch_violation";
    }
    if (activeIssues.has("god_modules") && (node.isGod || issues.has("god_modules"))) {
      return "god_modules";
    }
    if (activeIssues.has("complexity") && issues.has("complexity")) return "complexity";
    if (activeIssues.has("hotspots") && issues.has("hotspots")) return "hotspots";
    if (activeIssues.has("perf_issues") && issues.has("perf_issues")) return "perf";
    if (activeIssues.has("a11y_issues") && issues.has("a11y_issues")) return "a11y";
    if (activeIssues.has("untested") && issues.has("untested")) return "untested";
    if (activeIssues.has("duplicates") && issues.has("duplicates")) return "duplicates";
    if (activeIssues.has("orphan_endpoint") && issues.has("orphan_endpoint")) {
      return "orphan_endpoint";
    }
    if (activeIssues.has("unused_code") && (node.isDead || issues.has("unused_code"))) {
      return "unused_code";
    }
    for (const key of OUTDATED_KEYS) {
      if (activeIssues.has(key) && issues.has(key)) return "technical";
    }
    return null;
  }
  if (issues.has("public_secret") || issues.has("prod_errors") || issues.has("security_issues")) {
    return "public_secret";
  }
  if (issues.has("broken_call")) return "broken_call";
  if (issues.has("type_drift")) return "api_drift";
  if (issues.has("arch_violations") || issues.has("cycles")) return "arch_violation";
  if (node.isGod || issues.has("god_modules")) return "god_modules";
  if (issues.has("hotspots")) return "hotspots";
  if (issues.has("perf_issues")) return "perf";
  if (issues.has("a11y_issues")) return "a11y";
  if (issues.has("complexity")) return "complexity";
  if (issues.has("untested")) return "untested";
  if (issues.has("duplicates")) return "duplicates";
  if (issues.has("orphan_endpoint")) return "orphan_endpoint";
  if (node.isDead || issues.has("unused_code")) return "unused_code";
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
    const coreR = Math.max(8, Math.min(bounds.width, bounds.height) * 0.45);
    const grad = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, coreR);
    grad.addColorStop(0, `rgba(255, 148, 72, ${0.14 + 0.08 * Math.sin(pulse * 2.4)})`);
    grad.addColorStop(1, "rgba(255, 148, 72, 0)");
    ctx.save();
    ctx.clip();
    ctx.fillStyle = grad;
    ctx.fillRect(bounds.x, bounds.y, bounds.width, bounds.height);
    ctx.restore();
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
    strokeFn(visualStrokeColor("technical"), (isSelected ? 2.1 : 1.35) * invK);
    ctx.restore();
  } else if (visual === "untested") {
    ctx.save();
    ctx.setLineDash([4 * invK, 3 * invK]);
    strokeFn(visualStrokeColor("untested"), (isSelected ? 2.1 : 1.35) * invK);
    ctx.restore();
  } else if (visual) {
    strokeFn(visualStrokeColor(visual), (isSelected ? 2.2 : 1.5) * invK);
  } else {
    strokeFn(style.defaultStroke, style.defaultWidth);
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

export function paintMembraneDepth(
  ctx: CanvasRenderingContext2D,
  bounds: Rect,
  center: Point,
  strokeColor: string,
  invK: number,
  screenSize: number,
  isFolder: boolean,
  isSelected: boolean,
  pulse: number,
): void {
  if (screenSize < 26) return;
  const rx = Math.max(8, bounds.width * 0.5);
  const ry = Math.max(8, bounds.height * 0.5);
  const r = Math.max(rx, ry);
  ctx.save();
  ctx.clip();
  const grad = ctx.createRadialGradient(
    center.x - rx * 0.14,
    center.y - ry * 0.14,
    r * 0.08,
    center.x,
    center.y,
    r,
  );
  const centerAlpha = isFolder ? 0.05 : 0.12;
  const edgeAlpha = isFolder ? 0.01 : 0.04;
  grad.addColorStop(0, `rgba(255, 255, 255, ${centerAlpha})`);
  grad.addColorStop(0.72, `rgba(255, 255, 255, ${edgeAlpha})`);
  grad.addColorStop(1, "rgba(0, 0, 0, 0.12)");
  ctx.fillStyle = grad;
  ctx.fillRect(bounds.x - 4, bounds.y - 4, bounds.width + 8, bounds.height + 8);

  const prevAlpha = ctx.globalAlpha;
  const rimPulse = pulse > 0 ? 0.04 * Math.sin(pulse * 2.1) : 0;
  ctx.globalAlpha = prevAlpha * ((isSelected ? 0.28 : isFolder ? 0.16 : 0.24) + rimPulse);
  ctx.strokeStyle = strokeColor;
  ctx.lineWidth = 1.15 * invK;
  ctx.stroke();

  if (screenSize >= 48) {
    ctx.globalAlpha = prevAlpha * (isFolder ? 0.08 : 0.12);
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.2 * invK;
    ctx.beginPath();
    ctx.ellipse(
      center.x - rx * 0.28,
      center.y - ry * 0.34,
      rx * 0.34,
      ry * 0.14,
      -0.42,
      Math.PI * 1.05,
      Math.PI * 1.9,
    );
    ctx.stroke();
  }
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
  const r = Math.min(4.6, Math.max(2.2, boundsWidth * 0.08));
  const nx = center.x + (jiggle ? jiggle.dx * 1.4 + jiggle.nucleusLagX : 0);
  const ny = center.y + (jiggle ? jiggle.dy * 1.4 + jiggle.nucleusLagY : 0);
  const prevAlpha = ctx.globalAlpha;
  ctx.globalAlpha = prevAlpha * alpha * 0.26;
  ctx.beginPath();
  ctx.arc(nx, ny, r * 2.1, 0, Math.PI * 2);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.globalAlpha = prevAlpha * alpha * 0.85;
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
  if (r * viewK < 4.5) return;
  const ox = cx + (jiggle ? jiggle.dx + jiggle.nucleusLagX * 0.5 : 0);
  const oy = cy + (jiggle ? jiggle.dy + jiggle.nucleusLagY * 0.5 : 0);
  const prevAlpha = ctx.globalAlpha;
  if (kind === "type") {
    ctx.globalAlpha = prevAlpha * 0.55;
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = Math.max(0.8, 0.95 * invK);
    ctx.beginPath();
    ctx.arc(ox, oy, Math.max(1.5, r * 0.56), 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(ox, oy, Math.max(1, r * 0.22), 0, Math.PI * 2);
    ctx.fillStyle = strokeColor;
    ctx.fill();
  } else if (kind === "function") {
    ctx.globalAlpha = prevAlpha * 0.45;
    ctx.fillStyle = strokeColor;
    ctx.beginPath();
    ctx.arc(ox, oy, Math.max(1.2, r * 0.42), 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === "variable") {
    ctx.globalAlpha = prevAlpha * 0.65;
    ctx.fillStyle = "#ffffff";
    ctx.beginPath();
    ctx.arc(ox - r * 0.28, oy - r * 0.28, Math.max(0.8, r * 0.2), 0, Math.PI * 2);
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

export function healthColor(
  severity: AtlasSeverity,
  palette: { readonly statusFailed: string; readonly statusWaiting: string },
  fallback: string,
): string {
  if (severity === "danger") return palette.statusFailed;
  if (severity === "warning") return palette.statusWaiting;
  return fallback;
}

export function focusStrokeColor(
  severity: AtlasSeverity,
  palette: { readonly statusFailed: string; readonly statusWaiting: string },
): string {
  if (severity === "danger") return palette.statusFailed;
  if (severity === "warning") return palette.statusWaiting;
  return "oklch(0.76 0.05 210 / 0.48)";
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
  node: AtlasGraphNode | undefined,
  sev: AtlasSeverity,
  isFolder: boolean,
  isActive: boolean,
  isSoft: boolean,
  screenSize: number,
  viewK: number,
  activeIssues: ReadonlySet<AtlasIssueKey> | undefined,
  showTechnical: boolean | undefined,
  membraneStroke: string,
): void {
  if (!isFolder && screenSize < 2.5 && !isSoft && sev === "ok") return;
  ctx.globalAlpha = isActive ? (isSoft ? 0.95 : sev === "ok" ? 0.55 : 0.85) : 0.2;
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  const r = Math.max(1.5, Math.min(bounds.width, bounds.height) * 0.44);
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (isFolder) {
    ctx.strokeStyle = membraneStroke;
    ctx.lineWidth = 1 / Math.max(0.15, viewK);
    ctx.stroke();
    return;
  }
  const visual = primaryCellVisual(node, activeIssues, showTechnical);
  ctx.fillStyle = visual ? visualStrokeColor(visual) : membraneStroke;
  ctx.fill();
}
