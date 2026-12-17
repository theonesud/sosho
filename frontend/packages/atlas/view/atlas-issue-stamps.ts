import type { AtlasGraphNode, AtlasHull, AtlasIssueKey, AtlasWireKind } from "../scene/types";
import { type MembraneBreath, seedFromId } from "./atlas-membrane-motion";

export type CellIssueKind =
  | "public_secret"
  | "broken_call"
  | "api_drift"
  | "arch_violation"
  | "cycle"
  | "god_modules"
  | "hotspots"
  | "complexity"
  | "duplicates"
  | "untested"
  | "unused_code"
  | "orphan_endpoint"
  | "drift";

const ISSUE_HEX: Readonly<Record<CellIssueKind, string>> = {
  public_secret: "#ff3b82",
  broken_call: "#f06a5a",
  api_drift: "#f06a5a",
  arch_violation: "#ff5757",
  cycle: "#ff9f43",
  god_modules: "#ff6b35",
  hotspots: "#f5b841",
  complexity: "#a78bfa",
  duplicates: "#2dd4bf",
  untested: "#eab308",
  unused_code: "#7c8598",
  orphan_endpoint: "#c084fc",
  drift: "#60a5fa",
};

const ISSUE_RGB: Readonly<Record<CellIssueKind, string>> = {
  public_secret: "255, 59, 130",
  broken_call: "240, 106, 90",
  api_drift: "240, 106, 90",
  arch_violation: "255, 87, 87",
  cycle: "255, 159, 67",
  god_modules: "255, 107, 53",
  hotspots: "245, 184, 65",
  complexity: "167, 139, 250",
  duplicates: "45, 212, 191",
  untested: "234, 179, 8",
  unused_code: "124, 133, 152",
  orphan_endpoint: "192, 132, 252",
  drift: "96, 165, 250",
};

const WIRE_PALETTE: Readonly<
  Record<AtlasWireKind, { readonly hex: string; readonly rgb: string }>
> = {
  violation: { hex: "#ff5757", rgb: "255, 87, 87" },
  cycle: { hex: "#ff9f43", rgb: "255, 159, 67" },
  api_drift: { hex: "#f06a5a", rgb: "240, 106, 90" },
  duplicate: { hex: "#2dd4bf", rgb: "45, 212, 191" },
  hidden_coupling: { hex: "#f5b841", rgb: "245, 184, 65" },
};

const DRIFT_KEYS: readonly AtlasIssueKey[] = [
  "config_drift",
  "doc_drift",
  "env_drift",
  "perf_issues",
  "a11y_issues",
];

function matchFilteredIssue(
  node: AtlasGraphNode,
  active: ReadonlySet<AtlasIssueKey>,
): CellIssueKind | null {
  const issues = node.issues;
  if (
    (active.has("public_secret") && issues.has("public_secret")) ||
    (active.has("security_issues") && issues.has("security_issues")) ||
    (active.has("prod_errors") && issues.has("prod_errors"))
  ) {
    return "public_secret";
  }
  if (active.has("broken_call") && issues.has("broken_call")) return "broken_call";
  if (active.has("type_drift") && issues.has("type_drift")) return "api_drift";
  if (active.has("arch_violations") && issues.has("arch_violations")) return "arch_violation";
  if (active.has("cycles") && issues.has("cycles")) return "cycle";
  if (active.has("god_modules") && (node.isGod || issues.has("god_modules"))) return "god_modules";
  if (active.has("hotspots") && issues.has("hotspots")) return "hotspots";
  if (active.has("complexity") && issues.has("complexity")) return "complexity";
  if (active.has("duplicates") && issues.has("duplicates")) return "duplicates";
  if (active.has("untested") && issues.has("untested")) return "untested";
  if (active.has("orphan_endpoint") && issues.has("orphan_endpoint")) return "orphan_endpoint";
  if (active.has("unused_code") && (node.isDead || issues.has("unused_code"))) return "unused_code";
  for (const key of DRIFT_KEYS) {
    if (active.has(key) && issues.has(key)) return "drift";
  }
  return null;
}

export function primaryIssueKind(
  node: AtlasGraphNode | undefined,
  activeIssues: ReadonlySet<AtlasIssueKey> | undefined,
): CellIssueKind | null {
  if (!node) return null;
  if (activeIssues && activeIssues.size > 0 && !activeIssues.has("all_issues")) {
    return matchFilteredIssue(node, activeIssues);
  }
  const issues = node.issues;
  if (issues.has("public_secret") || issues.has("security_issues") || issues.has("prod_errors")) {
    return "public_secret";
  }
  if (issues.has("broken_call")) return "broken_call";
  if (issues.has("type_drift")) return "api_drift";
  if (issues.has("arch_violations")) return "arch_violation";
  if (issues.has("cycles")) return "cycle";
  if (node.isGod || issues.has("god_modules")) return "god_modules";
  if (issues.has("hotspots")) return "hotspots";
  if (issues.has("complexity")) return "complexity";
  if (issues.has("duplicates")) return "duplicates";
  if (issues.has("untested")) return "untested";
  if (issues.has("orphan_endpoint")) return "orphan_endpoint";
  if (node.isDead || issues.has("unused_code")) return "unused_code";
  for (const key of DRIFT_KEYS) {
    if (issues.has(key)) return "drift";
  }
  return null;
}

export function issueColorHex(kind: CellIssueKind): string {
  return ISSUE_HEX[kind];
}

export function issueColorRgb(kind: CellIssueKind): string {
  return ISSUE_RGB[kind];
}

export function wireIssueRgb(kind: AtlasWireKind): { readonly hex: string; readonly rgb: string } {
  return WIRE_PALETTE[kind];
}

export function issueMotionBreath(
  kind: CellIssueKind | null,
  hull: AtlasHull,
  score: number,
  time: number,
): MembraneBreath | undefined {
  if (kind === "unused_code") return undefined;
  const minSpan = Math.min(hull.bounds.width, hull.bounds.height);
  const base = Math.min(4.2, Math.max(0.8, minSpan * 0.016));
  const seed = kind === "duplicates" ? 0 : seedFromId(hull.id);
  if (kind === "god_modules") return { time, seed, amp: base * 1.15, speed: 1.1, tremor: 0.9 };
  if (kind === "hotspots") {
    return { time, seed, amp: base * 1.05, speed: 1.6 + Math.min(1.6, score / 45), tremor: 0 };
  }
  if (kind === "complexity") return { time, seed, amp: base * 1.1, speed: 2.1, tremor: 0.45 };
  if (kind === "public_secret") return { time, seed, amp: base * 0.9, speed: 2.6, tremor: 0 };
  if (kind === "broken_call" || kind === "api_drift") {
    const stutter = 0.45 + 0.75 * (0.5 + 0.5 * Math.sin(time * 5.2 + seed)) ** 3;
    return { time, seed, amp: base * stutter, speed: 1.7, tremor: 0 };
  }
  if (kind === "duplicates") return { time, seed, amp: base * 1.05, speed: 2.2, tremor: 0 };
  if (kind === "arch_violation") return { time, seed, amp: base * 0.85, speed: 1.8, tremor: 0.25 };
  if (kind === "cycle") return { time, seed, amp: base * 0.95, speed: 1.4, tremor: 0 };
  if (kind === "untested" || kind === "orphan_endpoint" || kind === "drift") {
    return { time, seed, amp: base * 0.75, speed: 0.85, tremor: 0 };
  }
  return { time, seed, amp: base, speed: hull.kind === "folder" ? 0.85 : 1.35, tremor: 0 };
}

const STAMP_SIZE = 64;
const glowCache = new Map<string, HTMLCanvasElement>();
const textureCache = new Map<CellIssueKind, HTMLCanvasElement>();

function getGlowStamp(rgb: string): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const cached = glowCache.get(rgb);
  if (cached) return cached;
  const el = document.createElement("canvas");
  el.width = STAMP_SIZE;
  el.height = STAMP_SIZE;
  const ctx = el.getContext("2d");
  if (!ctx) return null;
  const half = STAMP_SIZE * 0.5;
  const grad = ctx.createRadialGradient(half, half, 0, half, half, half);
  grad.addColorStop(0, `rgba(${rgb}, 0.48)`);
  grad.addColorStop(0.45, `rgba(${rgb}, 0.14)`);
  grad.addColorStop(1, `rgba(${rgb}, 0)`);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, STAMP_SIZE, STAMP_SIZE);
  glowCache.set(rgb, el);
  return el;
}

function paintCoreRingAndDots(
  ctx: CanvasRenderingContext2D,
  kind: CellIssueKind,
  c: number,
  color: string,
): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (kind === "public_secret") {
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(c, c, 12, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 4.5, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === "arch_violation") {
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.moveTo(c - 8, c - 8);
    ctx.lineTo(c + 8, c + 8);
    ctx.moveTo(c - 8, c + 8);
    ctx.lineTo(c + 8, c - 8);
    ctx.stroke();
  } else if (kind === "cycle") {
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(c, c, 10, 0.25, Math.PI - 0.25);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(c, c, 10, Math.PI + 0.25, Math.PI * 2 - 0.25);
    ctx.stroke();
  } else if (kind === "hotspots") {
    ctx.lineWidth = 2.0;
    for (const r of [6, 11, 16]) {
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (kind === "complexity") {
    ctx.lineWidth = 2.0;
    for (const r of [5, 10.5, 15.5]) {
      ctx.beginPath();
      ctx.arc(c, c, r, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
}

function paintCoreSplitAndMarks(
  ctx: CanvasRenderingContext2D,
  kind: CellIssueKind,
  c: number,
  color: string,
): void {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  if (kind === "broken_call" || kind === "api_drift") {
    ctx.beginPath();
    ctx.arc(c - 4.5, c, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = kind === "api_drift" ? "#5eb8ff" : color;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(c + 4.5, c, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
  } else if (kind === "god_modules") {
    for (const [dx, dy] of [
      [-6, -4],
      [6, -4],
      [0, 5],
      [-5, 6],
      [5, 6],
    ]) {
      ctx.beginPath();
      ctx.arc(c + (dx ?? 0), c + (dy ?? 0), 2.3, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (kind === "duplicates") {
    ctx.beginPath();
    ctx.arc(c - 5.5, c, 4.2, 0, Math.PI * 2);
    ctx.arc(c + 5.5, c, 4.2, 0, Math.PI * 2);
    ctx.fill();
  } else if (kind === "untested" || kind === "drift") {
    ctx.lineWidth = 2.2;
    ctx.setLineDash(kind === "untested" ? [3, 4] : [6, 4]);
    ctx.beginPath();
    ctx.arc(c, c, 10, 0, Math.PI * 2);
    ctx.stroke();
  } else if (kind === "orphan_endpoint") {
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.arc(c, c, 9.5, 0.35, Math.PI * 2 - 0.35);
    ctx.stroke();
  } else if (kind === "unused_code") {
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(c, c, 12, 0, Math.PI * 2);
    ctx.clip();
    for (let d = -16; d <= 16; d += 6) {
      ctx.moveTo(c + d, c - 14);
      ctx.lineTo(c + d - 12, c + 14);
    }
    ctx.stroke();
  }
}

function getTextureStamp(kind: CellIssueKind): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const cached = textureCache.get(kind);
  if (cached) return cached;
  const el = document.createElement("canvas");
  el.width = STAMP_SIZE;
  el.height = STAMP_SIZE;
  const ctx = el.getContext("2d");
  if (!ctx) return null;
  const c = STAMP_SIZE * 0.5;
  const color = ISSUE_HEX[kind];
  paintCoreRingAndDots(ctx, kind, c, color);
  paintCoreSplitAndMarks(ctx, kind, c, color);
  textureCache.set(kind, el);
  return el;
}

export function stampConnectionGlow(
  ctx: CanvasRenderingContext2D,
  rgb: string,
  x: number,
  y: number,
  radius: number,
  alpha: number,
): void {
  const glow = getGlowStamp(rgb);
  if (!glow || alpha <= 0.01) return;
  const prev = ctx.globalAlpha;
  ctx.globalAlpha = prev * alpha;
  ctx.drawImage(glow, x - radius, y - radius, radius * 2, radius * 2);
  ctx.globalAlpha = prev;
}

function computeIssuePulse(
  kind: CellIssueKind,
  time: number,
  seed: number,
  score: number,
): { readonly scale: number; readonly alpha: number; readonly rot: number } {
  if (kind === "unused_code") return { scale: 1, alpha: 0.38, rot: 0 };
  if (kind === "public_secret") {
    const t = (time * 1.1 + seed) % 1;
    return { scale: 0.85 + 0.45 * t, alpha: 0.65 - 0.25 * t, rot: 0 };
  }
  if (kind === "broken_call" || kind === "api_drift") {
    const beat = (0.5 + 0.5 * Math.sin(time * 5.2 + seed)) ** 3;
    return { scale: 0.95 + 0.12 * beat, alpha: 0.42 + 0.35 * beat, rot: 0 };
  }
  if (kind === "cycle") return { scale: 1, alpha: 0.58, rot: time * 0.9 + seed };
  if (kind === "god_modules") {
    const s = 0.5 + 0.5 * Math.sin(time * 1.8 + seed);
    return { scale: 0.92 + 0.16 * s, alpha: 0.48 + 0.2 * s, rot: 0 };
  }
  if (kind === "hotspots") {
    const spd = 2.2 + Math.min(2.4, score / 35);
    const s = 0.5 + 0.5 * Math.sin(time * spd + seed);
    return { scale: 0.94 + 0.14 * s, alpha: 0.45 + 0.26 * s, rot: 0 };
  }
  if (kind === "duplicates") {
    const beat = 0.5 + 0.5 * Math.sin(time * 3.4);
    return { scale: 0.92 + 0.18 * beat, alpha: 0.42 + 0.28 * beat, rot: 0 };
  }
  if (kind === "untested" || kind === "orphan_endpoint") {
    const s = 0.5 + 0.5 * Math.sin(time * 1.5 + seed);
    return { scale: 1, alpha: 0.32 + 0.34 * s, rot: 0 };
  }
  const s = 0.5 + 0.5 * Math.sin(time * 1.9 + seed);
  return { scale: 0.96 + 0.08 * s, alpha: 0.45 + 0.2 * s, rot: 0 };
}

export function stampCellIssue(
  ctx: CanvasRenderingContext2D,
  kind: CellIssueKind,
  x: number,
  y: number,
  radius: number,
  time: number,
  seed: number,
  score: number,
  alphaScale: number,
): void {
  const glow = getGlowStamp(ISSUE_RGB[kind]);
  const tex = getTextureStamp(kind);
  if (!glow && !tex) return;
  const mod = computeIssuePulse(kind, time, seed, score);
  const gr = radius * mod.scale;
  const prev = ctx.globalAlpha;
  if (glow) {
    ctx.globalAlpha = prev * mod.alpha * alphaScale;
    ctx.drawImage(glow, x - gr, y - gr, gr * 2, gr * 2);
  }
  if (tex) {
    const tr = Math.max(12, radius * 0.62);
    ctx.globalAlpha = prev * Math.min(0.85, mod.alpha + 0.15) * alphaScale;
    if (mod.rot !== 0) {
      ctx.save();
      ctx.translate(x, y);
      ctx.rotate(mod.rot);
      ctx.drawImage(tex, -tr, -tr, tr * 2, tr * 2);
      ctx.restore();
    } else {
      ctx.drawImage(tex, x - tr, y - tr, tr * 2, tr * 2);
    }
  }
  ctx.globalAlpha = prev;
}
