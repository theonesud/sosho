import type { Point } from "../../../shell/canvas/scene";
import type { AtlasGraphNode } from "./types";

type NodeRef = Omit<AtlasGraphNode, "rect">;

export interface FolderTree {
  readonly folderIds: readonly string[];
  readonly parentFolder: ReadonlyMap<string, string | null>;
  readonly childFolders: ReadonlyMap<string, readonly string[]>;
  readonly depthOf: ReadonlyMap<string, number>;
  readonly bottomUp: readonly string[];
  readonly topDown: readonly string[];
  readonly nearestFolderOf: ReadonlyMap<string, string | null>;
  readonly directFilesOf: ReadonlyMap<string, readonly string[]>;
  readonly fileOf: ReadonlyMap<string, string | null>;
}

export interface PackedHierarchy {
  readonly folderCenters: Map<string, Point>;
  readonly folderRadii: Map<string, number>;
  readonly fileCenters: Map<string, Point>;
}

export interface PackItem {
  readonly id: string;
  readonly radius: number;
  readonly impact?: number;
}

interface PlacedCircle {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly r: number;
}

function resolveDepth(
  id: string,
  parentFolder: ReadonlyMap<string, string | null>,
  depthOf: Map<string, number>,
): number {
  const cached = depthOf.get(id);
  if (cached !== undefined) return cached;
  const pid = parentFolder.get(id) ?? null;
  const depth = pid ? resolveDepth(pid, parentFolder, depthOf) + 1 : 0;
  depthOf.set(id, depth);
  return depth;
}

function addToBucket(map: Map<string, string[]>, key: string, value: string): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

export function buildFolderTree(rawNodes: readonly NodeRef[]): FolderTree {
  const byId = new Map(rawNodes.map((n) => [n.id, n]));
  const folderIds: string[] = [];
  const parentFolder = new Map<string, string | null>();
  const childFolders = new Map<string, string[]>();
  const nearestFolderOf = new Map<string, string | null>();
  const directFilesOf = new Map<string, string[]>();
  const fileOf = new Map<string, string | null>();

  for (const n of rawNodes) {
    if (n.kind === "folder") {
      folderIds.push(n.id);
      let cur = n.parentId ? byId.get(n.parentId) : undefined;
      while (cur && cur.kind !== "folder") {
        cur = cur.parentId ? byId.get(cur.parentId) : undefined;
      }
      const pFolder = cur ? cur.id : null;
      parentFolder.set(n.id, pFolder);
      if (pFolder) addToBucket(childFolders, pFolder, n.id);
    }
    let fId: string | null = null;
    let dId: string | null = null;
    let cur: NodeRef | undefined = n;
    while (cur) {
      if (cur.kind === "file" && !fId) fId = cur.id;
      if (cur.kind === "folder" && !dId) dId = cur.id;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    fileOf.set(n.id, fId);
    nearestFolderOf.set(n.id, dId);
    if (n.kind === "file" && dId) addToBucket(directFilesOf, dId, n.id);
  }

  const depthOf = new Map<string, number>();
  for (const id of folderIds) resolveDepth(id, parentFolder, depthOf);

  const topDown = [...folderIds].sort((a, b) => {
    const da = depthOf.get(a) ?? 0;
    const db = depthOf.get(b) ?? 0;
    return da !== db ? da - db : a.localeCompare(b);
  });
  const bottomUp = [...topDown].reverse();

  return {
    folderIds,
    parentFolder,
    childFolders,
    depthOf,
    bottomUp,
    topDown,
    nearestFolderOf,
    directFilesOf,
    fileOf,
  };
}

function fitsWithoutOverlap(
  x: number,
  y: number,
  r: number,
  placed: readonly PlacedCircle[],
  gap: number,
): boolean {
  for (const p of placed) {
    const minDist = p.r + r + gap;
    const dx = x - p.x;
    const dy = y - p.y;
    if (dx * dx + dy * dy < minDist * minDist) return false;
  }
  return true;
}

export function packCircles(
  items: readonly PackItem[],
  gap: number,
): { readonly offsets: Map<string, Point>; readonly radius: number } {
  const offsets = new Map<string, Point>();
  if (items.length === 0) return { offsets, radius: 60 };
  const sorted = [...items].sort((a, b) =>
    b.radius !== a.radius ? b.radius - a.radius : a.id.localeCompare(b.id),
  );
  const first = sorted[0];
  if (!first) return { offsets, radius: 60 };
  if (sorted.length === 1) {
    offsets.set(first.id, { x: 0, y: 0 });
    return { offsets, radius: first.radius };
  }

  const placed: PlacedCircle[] = [{ id: first.id, x: 0, y: 0, r: first.radius }];
  const golden = Math.PI * (3 - Math.sqrt(5));
  const stepMax = Math.max(1200, sorted.length * 40);
  let maxExtent = first.radius;
  for (let i = 1; i < sorted.length; i += 1) {
    const item = sorted[i];
    if (!item) continue;
    let chosen: Point | null = null;
    for (let step = 0; step < stepMax; step += 1) {
      const dist = first.radius + item.radius + gap + Math.sqrt(step) * Math.max(12, gap);
      const angle = step * golden;
      const x = Math.cos(angle) * dist;
      const y = Math.sin(angle) * dist;
      if (fitsWithoutOverlap(x, y, item.radius, placed, gap)) {
        chosen = { x, y };
        break;
      }
    }
    if (!chosen) {
      const angle = i * golden;
      const dist = maxExtent + item.radius + gap;
      chosen = { x: Math.cos(angle) * dist, y: Math.sin(angle) * dist };
    }
    placed.push({ id: item.id, x: chosen.x, y: chosen.y, r: item.radius });
    maxExtent = Math.max(maxExtent, Math.hypot(chosen.x, chosen.y) + item.radius);
  }

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const p of placed) {
    if (p.x - p.r < minX) minX = p.x - p.r;
    if (p.y - p.r < minY) minY = p.y - p.r;
    if (p.x + p.r > maxX) maxX = p.x + p.r;
    if (p.y + p.r > maxY) maxY = p.y + p.r;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  let maxR = 0;
  for (const p of placed) {
    const ox = p.x - cx;
    const oy = p.y - cy;
    offsets.set(p.id, { x: ox, y: oy });
    const dist = Math.hypot(ox, oy) + p.r;
    if (dist > maxR) maxR = dist;
  }
  return { offsets, radius: maxR };
}

export function packHierarchy(
  tree: FolderTree,
  fileRadii: ReadonlyMap<string, number>,
): PackedHierarchy {
  const folderRadii = new Map<string, number>();
  const localOffsets = new Map<string, Map<string, Point>>();

  for (const folderId of tree.bottomUp) {
    const children: PackItem[] = [];
    for (const cid of tree.childFolders.get(folderId) ?? []) {
      children.push({ id: cid, radius: (folderRadii.get(cid) ?? 64) + 16 });
    }
    for (const fid of tree.directFilesOf.get(folderId) ?? []) {
      children.push({ id: fid, radius: (fileRadii.get(fid) ?? 40) + 10 });
    }
    const packed = packCircles(children, 16);
    localOffsets.set(folderId, packed.offsets);
    folderRadii.set(folderId, Math.max(64, packed.radius + 18));
  }

  const folderCenters = new Map<string, Point>();
  const fileCenters = new Map<string, Point>();
  const roots = tree.topDown.filter((id) => tree.parentFolder.get(id) === null);
  if (roots.length === 1 && roots[0]) {
    folderCenters.set(roots[0], { x: 0, y: 0 });
  } else if (roots.length > 1) {
    const packedRoots = packCircles(
      roots.map((id) => ({ id, radius: folderRadii.get(id) ?? 120 })),
      48,
    );
    for (const id of roots) {
      folderCenters.set(id, packedRoots.offsets.get(id) ?? { x: 0, y: 0 });
    }
  }

  for (const folderId of tree.topDown) {
    const parentCenter = folderCenters.get(folderId) ?? { x: 0, y: 0 };
    const offsets = localOffsets.get(folderId);
    if (!offsets) continue;
    for (const cid of tree.childFolders.get(folderId) ?? []) {
      const off = offsets.get(cid) ?? { x: 0, y: 0 };
      folderCenters.set(cid, { x: parentCenter.x + off.x, y: parentCenter.y + off.y });
    }
    for (const fid of tree.directFilesOf.get(folderId) ?? []) {
      const off = offsets.get(fid) ?? { x: 0, y: 0 };
      fileCenters.set(fid, { x: parentCenter.x + off.x, y: parentCenter.y + off.y });
    }
  }

  return { folderCenters, folderRadii, fileCenters };
}
