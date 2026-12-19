import type { Point, Rect } from "../../../shell/canvas/scene";
import type { FolderTree } from "./hierarchy";
import type { AtlasGraphNode, AtlasHull, AtlasSeverity } from "./types";

export interface HullBuildContext {
  readonly rawNodes: readonly Omit<AtlasGraphNode, "rect">[];
  readonly bodies: readonly {
    readonly id: string;
    readonly kind: string;
    readonly x: number;
    readonly y: number;
    readonly fileId: string | null;
  }[];
  readonly indexById: ReadonlyMap<string, number>;
  readonly folderTree: FolderTree;
  readonly fileIndices: ReadonlyMap<string, readonly number[]>;
  readonly folderIndices: ReadonlyMap<string, readonly number[]>;
  readonly symbolContainerOrder: readonly string[];
  readonly symbolChildren: ReadonlyMap<string, readonly number[]>;
}

export function worstSeverity(a: AtlasSeverity, b: AtlasSeverity): AtlasSeverity {
  if (a === "danger" || b === "danger") return "danger";
  if (a === "warning" || b === "warning") return "warning";
  return "ok";
}

function cross(o: Point, a: Point, b: Point): number {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

export function convexHull(points: readonly Point[]): Point[] {
  if (points.length <= 2) return points.map((p) => ({ x: p.x, y: p.y }));
  const sorted = [...points].sort((a, b) => (a.x !== b.x ? a.x - b.x : a.y - b.y));
  const lower: Point[] = [];
  for (const p of sorted) {
    while (lower.length >= 2) {
      const a = lower[lower.length - 2];
      const b = lower[lower.length - 1];
      if (!a || !b || cross(a, b, p) > 0) break;
      lower.pop();
    }
    lower.push(p);
  }
  const upper: Point[] = [];
  for (let i = sorted.length - 1; i >= 0; i -= 1) {
    const p = sorted[i];
    if (!p) continue;
    while (upper.length >= 2) {
      const a = upper[upper.length - 2];
      const b = upper[upper.length - 1];
      if (!a || !b || cross(a, b, p) > 0) break;
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return [...lower, ...upper];
}

export function expandPointRing(
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  steps = 12,
): Point[] {
  const pts: Point[] = [];
  for (let i = 0; i < steps; i += 1) {
    const angle = (i / steps) * Math.PI * 2;
    pts.push({
      x: cx + Math.cos(angle) * rx,
      y: cy + Math.sin(angle) * ry,
    });
  }
  return pts;
}

function minDistanceToPoints(pt: Point, points: readonly Point[]): number {
  let minSq = Number.POSITIVE_INFINITY;
  for (const p of points) {
    const dx = pt.x - p.x;
    const dy = pt.y - p.y;
    const dSq = dx * dx + dy * dy;
    if (dSq < minSq) minSq = dSq;
  }
  return Math.sqrt(minSq);
}

function smoothAndDownsample(points: readonly Point[], targetCount = 48): Point[] {
  if (points.length < 3) return [...points];
  let current = [...points];
  for (let iter = 0; iter < 2; iter += 1) {
    const next: Point[] = [];
    for (let i = 0; i < current.length; i += 1) {
      const a = current[i];
      const b = current[(i + 1) % current.length];
      if (!a || !b) continue;
      next.push(
        { x: a.x * 0.75 + b.x * 0.25, y: a.y * 0.75 + b.y * 0.25 },
        { x: a.x * 0.25 + b.x * 0.75, y: a.y * 0.25 + b.y * 0.75 },
      );
    }
    current = next;
  }
  if (current.length <= targetCount) return current;
  const sampled: Point[] = [];
  const step = current.length / targetCount;
  for (let i = 0; i < targetCount; i += 1) {
    const pt = current[Math.floor(i * step)];
    if (pt) sampled.push(pt);
  }
  return sampled;
}

function distToSegment(pt: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq <= 1e-6) return Math.hypot(pt.x - a.x, pt.y - a.y);
  const t = Math.max(0, Math.min(1, ((pt.x - a.x) * dx + (pt.y - a.y) * dy) / lenSq));
  return Math.hypot(pt.x - (a.x + dx * t), pt.y - (a.y + dy * t));
}

function pushVertexOutward(v: Point, cx: number, cy: number, delta: number): Point {
  const dx = v.x - cx;
  const dy = v.y - cy;
  const r = Math.hypot(dx, dy) || 1;
  return { x: v.x + (dx / r) * delta, y: v.y + (dy / r) * delta };
}

function enforceContainment(
  hull: readonly Point[],
  innerPoints: readonly Point[],
  minClearance: number,
): Point[] {
  if (hull.length < 3 || innerPoints.length === 0) return [...hull];
  let cx = 0;
  let cy = 0;
  for (const p of innerPoints) {
    cx += p.x;
    cy += p.y;
  }
  cx /= innerPoints.length;
  cy /= innerPoints.length;

  const out = hull.map((p) => ({ x: p.x, y: p.y }));
  const n = out.length;

  for (let pass = 0; pass < 6; pass += 1) {
    let adjusted = false;
    for (const p of innerPoints) {
      const inside = pointInPolygon(p, out);
      let minDist = Number.POSITIVE_INFINITY;
      let bestIdx = 0;
      for (let i = 0; i < n; i += 1) {
        const a = out[i];
        const b = out[(i + 1) % n];
        if (!a || !b) continue;
        const d = distToSegment(p, a, b);
        if (d < minDist) {
          minDist = d;
          bestIdx = i;
        }
      }
      if (!inside || minDist < minClearance) {
        const need = (inside ? minClearance - minDist : minDist + minClearance) + 1.5;
        const spread: readonly [number, number][] = [
          [(bestIdx - 1 + n) % n, 0.35],
          [bestIdx, 1],
          [(bestIdx + 1) % n, 1],
          [(bestIdx + 2) % n, 0.35],
        ];
        for (const [idx, weight] of spread) {
          const v = out[idx];
          if (v) out[idx] = pushVertexOutward(v, cx, cy, need * weight);
        }
        adjusted = true;
      }
    }
    if (!adjusted) break;
  }
  return out;
}

function organicizeHull(
  hull: readonly Point[],
  points: readonly Point[],
  padding: number,
): Point[] {
  if (hull.length < 3 || points.length < 2) {
    return enforceContainment(smoothAndDownsample(hull, 36), points, padding * 0.65);
  }
  let cx = 0;
  let cy = 0;
  for (const p of points) {
    cx += p.x;
    cy += p.y;
  }
  cx /= points.length;
  cy /= points.length;
  const minEdge = Math.max(padding * 1.15, 28);
  const minClear = padding * 0.88;
  const out: Point[] = [];
  for (let i = 0; i < hull.length; i += 1) {
    const a = hull[i];
    const b = hull[(i + 1) % hull.length];
    if (!a || !b) continue;
    out.push(a);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len = Math.hypot(dx, dy);
    if (len <= minEdge) continue;
    const steps = Math.min(10, Math.max(2, Math.floor(len / (minEdge * 0.75))));
    let nx = dy / len;
    let ny = -dx / len;
    const midX = (a.x + b.x) / 2;
    const midY = (a.y + b.y) / 2;
    if (nx * (cx - midX) + ny * (cy - midY) < 0) {
      nx = -nx;
      ny = -ny;
    }
    const maxPull = Math.min(len * 0.34, padding * 3.6);
    for (let s = 1; s < steps; s += 1) {
      const t = s / steps;
      const base = { x: a.x + dx * t, y: a.y + dy * t };
      const dist = minDistanceToPoints(base, points);
      const slack = Math.max(0, dist - minClear);
      const bell = Math.sin(Math.PI * t) ** 2;
      const pull = Math.min(maxPull * bell, slack * 0.85);
      out.push({ x: base.x + nx * pull, y: base.y + ny * pull });
    }
  }
  return enforceContainment(smoothAndDownsample(out, 48), points, padding * 0.65);
}

function hashSeed(text: string): number {
  let h = 0;
  for (let i = 0; i < text.length; i += 1) {
    h = (h * 31 + text.charCodeAt(i)) % 997;
  }
  return h * 0.017;
}

const paddedSeeds = new Set<number>();

function organicBlobHull(
  points: readonly Point[],
  padding: number,
  minHalf: number,
  seed: number,
): Point[] {
  const bounds = boundsOfPoints(points);
  const ratio =
    Math.max(bounds.width, bounds.height, 1) / Math.max(1, Math.min(bounds.width, bounds.height));
  const wasPadded = paddedSeeds.has(seed);
  const padded = points.length > 2 && ratio > (wasPadded ? 1.2 : 1.5);
  if (padded) paddedSeeds.add(seed);
  else paddedSeeds.delete(seed);
  if (padded) {
    return paddedHull(points, padding, minHalf);
  }
  const cx = bounds.x + bounds.width / 2;
  const cy = bounds.y + bounds.height / 2;
  let maxDist = 0;
  for (const p of points) {
    const d = Math.hypot(p.x - cx, p.y - cy);
    if (d > maxDist) maxDist = d;
  }
  const baseR = Math.max(minHalf, (maxDist + padding * 0.92) / 0.98);
  const steps = 28;
  const pts: Point[] = [];
  for (let i = 0; i < steps; i += 1) {
    const theta = (i / steps) * Math.PI * 2;
    const r =
      baseR *
      (1.06 +
        0.072 * Math.cos(2 * theta + seed) +
        0.042 * Math.sin(3 * theta - seed * 1.3) +
        0.02 * Math.cos(4 * theta + seed * 2.1));
    pts.push({ x: cx + Math.cos(theta) * r, y: cy + Math.sin(theta) * r });
  }
  return enforceContainment(pts, points, padding * 0.65);
}

export function paddedHull(points: readonly Point[], padding: number, minHalf = 28): Point[] {
  if (points.length === 0) return [];
  if (points.length === 1) {
    const p = points[0];
    if (!p) return [];
    const r = Math.max(minHalf, padding);
    return expandPointRing(p.x, p.y, r, r * 0.88, 18);
  }
  const ring: Point[] = [];
  const corners = 16;
  for (const p of points) {
    for (let i = 0; i < corners; i += 1) {
      const a = (i / corners) * Math.PI * 2;
      ring.push({ x: p.x + Math.cos(a) * padding, y: p.y + Math.sin(a) * padding });
    }
  }
  return organicizeHull(convexHull(ring), points, padding);
}

export function boundsOfPoints(points: readonly Point[]): Rect {
  if (points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function centerOfBounds(rect: Rect): Point {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}

export function pointInPolygon(pt: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const pi = polygon[i];
    const pj = polygon[j];
    if (!pi || !pj) continue;
    const intersect =
      pi.y > pt.y !== pj.y > pt.y &&
      pt.x < ((pj.x - pi.x) * (pt.y - pi.y)) / (pj.y - pi.y || 1e-6) + pi.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function buildSymbolContainerHulls(
  ctx: HullBuildContext,
  rawById: ReadonlyMap<string, Omit<AtlasGraphNode, "rect">>,
): Map<string, AtlasHull> {
  const hulls = new Map<string, AtlasHull>();
  for (const cid of ctx.symbolContainerOrder) {
    const cRaw = rawById.get(cid);
    const childIdxs = ctx.symbolChildren.get(cid);
    if (!cRaw || !childIdxs || childIdxs.length === 0) continue;
    const pts: Point[] = [];
    const memberIds: string[] = [cid];
    let sev: AtlasSeverity = cRaw.severity;
    let issueCount = cRaw.issues.size;
    for (const idx of childIdxs) {
      const b = ctx.bodies[idx];
      const mRaw = ctx.rawNodes[idx];
      if (!b || !mRaw) continue;
      const childHull = hulls.get(b.id);
      if (childHull) {
        for (const hp of childHull.points) pts.push(hp);
        memberIds.push(...childHull.memberIds);
        sev = worstSeverity(sev, childHull.severity);
        issueCount += childHull.issueCount;
      } else {
        pts.push({ x: b.x, y: b.y });
        memberIds.push(b.id);
        sev = worstSeverity(sev, mRaw.severity);
        issueCount += mRaw.issues.size;
      }
    }
    const hullPts = organicBlobHull(pts, 14, 18, hashSeed(cid));
    const bounds = boundsOfPoints(hullPts);
    hulls.set(cid, {
      id: cid,
      kind: cRaw.kind === "type" ? "type" : "function",
      parentId: cRaw.parentId,
      title: cRaw.title,
      subtitle: cRaw.subtitle,
      severity: sev,
      points: hullPts,
      bounds,
      center: centerOfBounds(bounds),
      issueCount,
      memberIds,
    });
  }
  return hulls;
}

export function buildFileHulls(
  ctx: HullBuildContext,
  symbolHulls: ReadonlyMap<string, AtlasHull>,
): Map<string, AtlasHull> {
  const fileHulls = new Map<string, AtlasHull>();
  for (const raw of ctx.rawNodes) {
    if (raw.kind !== "file") continue;
    const memberIdxs = ctx.fileIndices.get(raw.id) ?? [];
    const pts: Point[] = [];
    const memberIds: string[] = [raw.id];
    let sev: AtlasSeverity = raw.severity;
    let issueCount = raw.issues.size;
    for (const idx of memberIdxs) {
      const b = ctx.bodies[idx];
      const mRaw = ctx.rawNodes[idx];
      if (!b || !mRaw) continue;
      const symHull = symbolHulls.get(b.id);
      if (symHull) {
        for (const hp of symHull.points) pts.push(hp);
      } else {
        pts.push({ x: b.x, y: b.y });
      }
      memberIds.push(b.id);
      sev = worstSeverity(sev, mRaw.severity);
      issueCount += mRaw.issues.size;
    }
    const fIdx = ctx.indexById.get(raw.id);
    if (pts.length === 0 && fIdx !== undefined) {
      const fb = ctx.bodies[fIdx];
      if (fb) pts.push({ x: fb.x, y: fb.y });
    }
    const hullPts = organicBlobHull(pts, 26, 30, hashSeed(raw.id));
    const bounds = boundsOfPoints(hullPts);
    fileHulls.set(raw.id, {
      id: raw.id,
      kind: "file",
      parentId: raw.parentId,
      title: raw.title,
      subtitle: raw.subtitle,
      severity: sev,
      points: hullPts,
      bounds,
      center: centerOfBounds(bounds),
      issueCount,
      memberIds,
    });
  }
  return fileHulls;
}

export function buildFolderHulls(
  ctx: HullBuildContext,
  rawById: ReadonlyMap<string, Omit<AtlasGraphNode, "rect">>,
  fileHulls: ReadonlyMap<string, AtlasHull>,
): AtlasHull[] {
  const folderHullById = new Map<string, AtlasHull>();
  for (const folderId of ctx.folderTree.bottomUp) {
    const fRaw = rawById.get(folderId);
    if (!fRaw) continue;
    const pts: Point[] = [];
    const memberIds: string[] = [];
    let sev: AtlasSeverity = fRaw.severity;
    let issueCount = fRaw.issues.size;
    for (const cid of ctx.folderTree.childFolders.get(folderId) ?? []) {
      const cHull = folderHullById.get(cid);
      if (!cHull) continue;
      memberIds.push(cid, ...cHull.memberIds);
      sev = worstSeverity(sev, cHull.severity);
      issueCount += cHull.issueCount;
      for (const hp of cHull.points) pts.push(hp);
    }
    for (const fid of ctx.folderTree.directFilesOf.get(folderId) ?? []) {
      const fHull = fileHulls.get(fid);
      if (!fHull) continue;
      memberIds.push(...fHull.memberIds);
      sev = worstSeverity(sev, fHull.severity);
      issueCount += fHull.issueCount;
      for (const hp of fHull.points) pts.push(hp);
    }
    for (const idx of ctx.folderIndices.get(folderId) ?? []) {
      const b = ctx.bodies[idx];
      const mRaw = ctx.rawNodes[idx];
      if (!b || !mRaw || b.kind === "file" || b.fileId) continue;
      memberIds.push(b.id);
      sev = worstSeverity(sev, mRaw.severity);
      issueCount += mRaw.issues.size;
      pts.push({ x: b.x, y: b.y });
    }
    if (pts.length === 0) continue;
    const depth = ctx.folderTree.depthOf.get(folderId) ?? 0;
    const pad = depth === 0 ? 44 : depth === 1 ? 36 : 28;
    const hullPts = paddedHull(pts, pad, 54);
    const bounds = boundsOfPoints(hullPts);
    folderHullById.set(folderId, {
      id: folderId,
      kind: "folder",
      parentId: fRaw.parentId,
      depth,
      title: fRaw.title,
      subtitle: fRaw.subtitle,
      severity: sev,
      points: hullPts,
      bounds,
      center: centerOfBounds(bounds),
      issueCount,
      memberIds,
    });
  }
  return [...folderHullById.values()].sort((a, b) => (a.depth ?? 0) - (b.depth ?? 0));
}
