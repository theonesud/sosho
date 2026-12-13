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

function worstSeverity(a: AtlasSeverity, b: AtlasSeverity): AtlasSeverity {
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

export function paddedHull(points: readonly Point[], padding: number, minHalf = 28): Point[] {
  if (points.length === 0) return [];
  if (points.length === 1) {
    const p = points[0];
    if (!p) return [];
    const r = Math.max(minHalf, padding);
    return expandPointRing(p.x, p.y, r, r * 0.85, 14);
  }
  const ring: Point[] = [];
  const corners = 8;
  for (const p of points) {
    for (let i = 0; i < corners; i += 1) {
      const a = (i / corners) * Math.PI * 2;
      ring.push({ x: p.x + Math.cos(a) * padding, y: p.y + Math.sin(a) * padding });
    }
  }
  return convexHull(ring);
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
    const hullPts = paddedHull(pts, 14, 18);
    const bounds = boundsOfPoints(hullPts);
    hulls.set(cid, {
      id: cid,
      kind: cRaw.kind === "class" ? "class" : "function",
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
    const hullPts = paddedHull(pts, 26, 30);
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
