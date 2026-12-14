import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import { buildFolderTree, type FolderTree, type PackItem, packCircles } from "./hierarchy";
import { buildFileHulls, buildFolderHulls, buildSymbolContainerHulls } from "./hulls";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode, AtlasHull, AtlasNodeKind } from "./types";

export type RawNode = Omit<AtlasGraphNode, "rect">;

interface Body {
  readonly id: string;
  readonly index: number;
  readonly kind: AtlasNodeKind;
  readonly radius: number;
  readonly fileId: string | null;
  readonly folderId: string | null;
  readonly parentSymbolId: string | null;
  x: number;
  y: number;
}

interface SiblingSpring {
  readonly a: string;
  readonly b: string;
  readonly weight: number;
}

interface SiblingBody {
  readonly id: string;
  readonly r: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

function nodeRadius(node: RawNode): number {
  if (node.kind === "folder") return 28;
  if (node.kind === "file") return Math.min(26, 12 + Math.sqrt(Math.max(1, node.loc ?? 20)) * 0.6);
  const fan = (node.fanIn ?? 0) + (node.fanOut ?? 0);
  if (node.kind === "type") return Math.min(18, 9 + Math.sqrt(fan) * 1.4);
  if (node.kind === "variable") return node.isLocal ? 4.5 : 6;
  return Math.min(16, 7 + Math.sqrt(fan) * 1.3);
}

function computeSymbolContainers(rawNodes: readonly RawNode[]): {
  readonly containerIds: Set<string>;
  readonly childCountByContainer: Map<string, number>;
  readonly bottomUpOrder: string[];
} {
  const byId = new Map(rawNodes.map((n) => [n.id, n]));
  const childCountByContainer = new Map<string, number>();
  for (const raw of rawNodes) {
    if (raw.kind === "folder" || raw.kind === "file" || !raw.parentId) continue;
    const parent = byId.get(raw.parentId);
    if (parent && (parent.kind === "type" || parent.kind === "function")) {
      childCountByContainer.set(parent.id, (childCountByContainer.get(parent.id) ?? 0) + 1);
    }
  }
  const containerIds = new Set(childCountByContainer.keys());
  const depthOf = new Map<string, number>();
  const getDepth = (id: string): number => {
    const cached = depthOf.get(id);
    if (cached !== undefined) return cached;
    const pid = byId.get(id)?.parentId ?? null;
    const d = pid && containerIds.has(pid) ? getDepth(pid) + 1 : 0;
    depthOf.set(id, d);
    return d;
  };
  for (const id of containerIds) getDepth(id);
  const bottomUpOrder = [...containerIds].sort(
    (a, b) => (depthOf.get(b) ?? 0) - (depthOf.get(a) ?? 0) || a.localeCompare(b),
  );
  return { containerIds, childCountByContainer, bottomUpOrder };
}

function buildAncestorChains(rawNodes: readonly RawNode[]): Map<string, readonly string[]> {
  const parentById = new Map(rawNodes.map((n) => [n.id, n.parentId]));
  const chains = new Map<string, readonly string[]>();
  const resolve = (id: string): readonly string[] => {
    const cached = chains.get(id);
    if (cached) return cached;
    const pid = parentById.get(id);
    const chain = pid && parentById.has(pid) ? [...resolve(pid), id] : [id];
    chains.set(id, chain);
    return chain;
  };
  for (const n of rawNodes) resolve(n.id);
  return chains;
}

function buildLcaSprings(
  rawNodes: readonly RawNode[],
  depEdges: readonly AtlasGraphEdge[],
): Map<string, SiblingSpring[]> {
  const chains = buildAncestorChains(rawNodes);
  const grouped = new Map<string, Map<string, SiblingSpring>>();

  for (const edge of depEdges) {
    const chainA = chains.get(edge.from);
    const chainB = chains.get(edge.to);
    if (!chainA || !chainB) continue;
    let common = 0;
    const limit = Math.min(chainA.length, chainB.length);
    while (common < limit && chainA[common] === chainB[common]) common += 1;
    if (common === 0 || common >= chainA.length || common >= chainB.length) continue;
    const parentId = chainA[common - 1];
    const childA = chainA[common];
    const childB = chainB[common];
    if (!parentId || !childA || !childB || childA === childB) continue;

    const [a, b] = childA < childB ? [childA, childB] : [childB, childA];
    const pairKey = `${a}\0${b}`;
    const weight =
      edge.kind === "api_drift"
        ? 0.05
        : edge.kind === "cycle" || edge.kind === "violation"
          ? 0.04
          : 0.025;
    let map = grouped.get(parentId);
    if (!map) {
      map = new Map();
      grouped.set(parentId, map);
    }
    const existing = map.get(pairKey);
    if (existing) {
      map.set(pairKey, { a, b, weight: Math.min(0.18, existing.weight + weight * 0.5) });
    } else {
      map.set(pairKey, { a, b, weight });
    }
  }

  const result = new Map<string, SiblingSpring[]>();
  for (const [parentId, map] of grouped) {
    result.set(parentId, [...map.values()]);
  }
  return result;
}

function separateSiblings(bodies: readonly SiblingBody[], gap: number, sweeps: number): void {
  for (let sweep = 0; sweep < sweeps; sweep += 1) {
    let maxOverlap = 0;
    for (let i = 0; i < bodies.length; i += 1) {
      const a = bodies[i];
      if (!a) continue;
      for (let j = i + 1; j < bodies.length; j += 1) {
        const b = bodies[j];
        if (!b) continue;
        const minDist = a.r + b.r + gap;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy);
        if (dist >= minDist) continue;
        const overlap = minDist - dist;
        if (overlap > maxOverlap) maxOverlap = overlap;
        const nx = dist > 1e-4 ? dx / dist : Math.cos((i + 1) * 2.39996);
        const ny = dist > 1e-4 ? dy / dist : Math.sin((i + 1) * 2.39996);
        const push = overlap * 0.505;
        a.x -= nx * push;
        a.y -= ny * push;
        b.x += nx * push;
        b.y += ny * push;
      }
    }
    if (maxOverlap < 0.05) break;
  }
}

function layoutSiblingGroup(
  items: readonly PackItem[],
  springs: readonly SiblingSpring[],
  gap: number,
  ticks = 24,
): { readonly offsets: Map<string, Point>; readonly radius: number } {
  const packed = packCircles(items, gap);
  if (items.length <= 1) return packed;

  const bodies: SiblingBody[] = items.map((item) => {
    const pos = packed.offsets.get(item.id) ?? { x: 0, y: 0 };
    return { id: item.id, r: item.radius, x: pos.x, y: pos.y, vx: 0, vy: 0 };
  });
  const byId = new Map(bodies.map((b) => [b.id, b]));

  for (let t = 0; t < ticks; t += 1) {
    const alpha = 0.45 * (1 - t / ticks);
    for (const b of bodies) {
      b.vx += -b.x * 0.04 * alpha;
      b.vy += -b.y * 0.04 * alpha;
    }
    for (const s of springs) {
      const a = byId.get(s.a);
      const b = byId.get(s.b);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const rest = a.r + b.r + gap;
      const delta = ((dist - rest) / dist) * s.weight * alpha;
      a.vx += dx * delta;
      a.vy += dy * delta;
      b.vx -= dx * delta;
      b.vy -= dy * delta;
    }
    for (const b of bodies) {
      b.vx *= 0.72;
      b.vy *= 0.72;
      b.x += b.vx;
      b.y += b.vy;
    }
    separateSiblings(bodies, gap, 2);
  }
  separateSiblings(bodies, gap, 16);

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  for (const b of bodies) {
    if (b.x - b.r < minX) minX = b.x - b.r;
    if (b.y - b.r < minY) minY = b.y - b.r;
    if (b.x + b.r > maxX) maxX = b.x + b.r;
    if (b.y + b.r > maxY) maxY = b.y + b.r;
  }
  const cx = (minX + maxX) * 0.5;
  const cy = (minY + maxY) * 0.5;
  const offsets = new Map<string, Point>();
  let radius = 0;
  for (const b of bodies) {
    const ox = b.x - cx;
    const oy = b.y - cy;
    offsets.set(b.id, { x: ox, y: oy });
    const extent = Math.hypot(ox, oy) + b.r;
    if (extent > radius) radius = extent;
  }
  return { offsets, radius };
}

export class PhysicsSimulation {
  readonly rawNodes: readonly RawNode[];
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly folderTree: FolderTree;
  readonly bodies: Body[];
  readonly indexById: Map<string, number>;
  readonly fileIndices: Map<string, number[]>;
  readonly topFileSymbolIndices: Map<string, number[]>;
  readonly symbolContainerIds: Set<string>;
  readonly symbolContainerOrder: string[];
  readonly symbolChildren: Map<string, number[]>;
  readonly folderIndices: Map<string, number[]>;
  readonly folderCenters: Map<string, Point>;
  readonly folderRadius: Map<string, number>;
  readonly fileCenters: Map<string, Point>;
  energy = 0;
  settled = true;

  constructor(rawNodes: readonly RawNode[], depEdges: readonly AtlasGraphEdge[]) {
    this.rawNodes = rawNodes;
    this.depEdges = depEdges;
    this.folderTree = buildFolderTree(rawNodes);
    this.bodies = [];
    this.indexById = new Map();
    this.fileIndices = new Map();
    this.topFileSymbolIndices = new Map();
    this.symbolChildren = new Map();
    this.folderIndices = new Map();
    this.folderCenters = new Map();
    this.folderRadius = new Map();
    this.fileCenters = new Map();

    const symContainers = computeSymbolContainers(rawNodes);
    this.symbolContainerIds = symContainers.containerIds;
    this.symbolContainerOrder = symContainers.bottomUpOrder;
    this.initBodies(rawNodes);
    this.solveHierarchy(rawNodes, depEdges);
  }

  private initBodies(rawNodes: readonly RawNode[]): void {
    const { fileOf, nearestFolderOf } = this.folderTree;
    rawNodes.forEach((raw, idx) => {
      const fid = fileOf.get(raw.id) ?? null;
      const did = nearestFolderOf.get(raw.id) ?? null;
      const parentSymbolId =
        raw.parentId && this.symbolContainerIds.has(raw.parentId) ? raw.parentId : null;
      const body: Body = {
        id: raw.id,
        index: idx,
        kind: raw.kind,
        radius: nodeRadius(raw),
        fileId: fid,
        folderId: did,
        parentSymbolId,
        x: 0,
        y: 0,
      };
      this.bodies.push(body);
      this.indexById.set(raw.id, idx);
      if (fid && raw.kind !== "file" && raw.kind !== "folder") {
        const list = this.fileIndices.get(fid) ?? [];
        list.push(idx);
        this.fileIndices.set(fid, list);
        if (!parentSymbolId) {
          const topList = this.topFileSymbolIndices.get(fid) ?? [];
          topList.push(idx);
          this.topFileSymbolIndices.set(fid, topList);
        }
      }
      if (parentSymbolId) {
        const children = this.symbolChildren.get(parentSymbolId) ?? [];
        children.push(idx);
        this.symbolChildren.set(parentSymbolId, children);
      }
      if (did && raw.kind !== "folder") {
        const list = this.folderIndices.get(did) ?? [];
        list.push(idx);
        this.folderIndices.set(did, list);
      }
    });
  }

  private solveHierarchy(rawNodes: readonly RawNode[], depEdges: readonly AtlasGraphEdge[]): void {
    const springsByParent = buildLcaSprings(rawNodes, depEdges);
    const localOffsets = new Map<string, Map<string, Point>>();
    const containerRadius = new Map<string, number>();

    for (const cid of this.symbolContainerOrder) {
      const childIdxs = this.symbolChildren.get(cid) ?? [];
      const items: PackItem[] = [];
      for (const idx of childIdxs) {
        const b = this.bodies[idx];
        if (!b) continue;
        items.push({ id: b.id, radius: containerRadius.get(b.id) ?? b.radius });
      }
      const packed = layoutSiblingGroup(items, springsByParent.get(cid) ?? [], 8, 16);
      localOffsets.set(cid, packed.offsets);
      containerRadius.set(cid, Math.max(18, packed.radius + 14));
    }

    const fileRadius = new Map<string, number>();
    for (const raw of rawNodes) {
      if (raw.kind !== "file") continue;
      const topIdxs = this.topFileSymbolIndices.get(raw.id) ?? [];
      const items: PackItem[] = [];
      for (const idx of topIdxs) {
        const b = this.bodies[idx];
        if (!b) continue;
        items.push({ id: b.id, radius: containerRadius.get(b.id) ?? b.radius });
      }
      const packed = layoutSiblingGroup(items, springsByParent.get(raw.id) ?? [], 10, 20);
      localOffsets.set(raw.id, packed.offsets);
      fileRadius.set(raw.id, items.length === 0 ? 30 : Math.max(30, packed.radius + 26));
    }

    for (const fid of this.folderTree.bottomUp) {
      const items: PackItem[] = [];
      for (const cid of this.folderTree.childFolders.get(fid) ?? []) {
        items.push({ id: cid, radius: this.folderRadius.get(cid) ?? 54 });
      }
      for (const fileId of this.folderTree.directFilesOf.get(fid) ?? []) {
        items.push({ id: fileId, radius: fileRadius.get(fileId) ?? 30 });
      }
      const packed = layoutSiblingGroup(items, springsByParent.get(fid) ?? [], 14, 24);
      localOffsets.set(fid, packed.offsets);
      const depth = this.folderTree.depthOf.get(fid) ?? 0;
      const pad = depth === 0 ? 44 : depth === 1 ? 36 : 28;
      this.folderRadius.set(fid, items.length === 0 ? 54 : Math.max(54, packed.radius + pad));
    }

    const roots = this.folderTree.topDown.filter(
      (id) => this.folderTree.parentFolder.get(id) === null,
    );
    if (roots.length === 1 && roots[0]) {
      this.folderCenters.set(roots[0], { x: 0, y: 0 });
    } else if (roots.length > 1) {
      const rootItems = roots.map((id) => ({ id, radius: this.folderRadius.get(id) ?? 54 }));
      const packedRoots = layoutSiblingGroup(rootItems, [], 24, 12);
      for (const id of roots) {
        this.folderCenters.set(id, packedRoots.offsets.get(id) ?? { x: 0, y: 0 });
      }
    }

    for (const fid of this.folderTree.topDown) {
      const center = this.folderCenters.get(fid) ?? { x: 0, y: 0 };
      const fIdx = this.indexById.get(fid);
      const fBody = fIdx !== undefined ? this.bodies[fIdx] : undefined;
      if (fBody) {
        fBody.x = center.x;
        fBody.y = center.y;
      }
      const offsets = localOffsets.get(fid);
      if (!offsets) continue;
      for (const cid of this.folderTree.childFolders.get(fid) ?? []) {
        const off = offsets.get(cid) ?? { x: 0, y: 0 };
        this.folderCenters.set(cid, { x: center.x + off.x, y: center.y + off.y });
      }
      for (const fileId of this.folderTree.directFilesOf.get(fid) ?? []) {
        const off = offsets.get(fileId) ?? { x: 0, y: 0 };
        const fileCenter = { x: center.x + off.x, y: center.y + off.y };
        this.fileCenters.set(fileId, fileCenter);
        const fileIdx = this.indexById.get(fileId);
        const fileBody = fileIdx !== undefined ? this.bodies[fileIdx] : undefined;
        if (fileBody) {
          fileBody.x = fileCenter.x;
          fileBody.y = fileCenter.y;
        }
        this.placeFileSymbols(fileId, fileCenter, localOffsets);
      }
    }
  }

  private placeFileSymbols(
    fileId: string,
    fileCenter: Point,
    localOffsets: ReadonlyMap<string, ReadonlyMap<string, Point>>,
  ): void {
    const fileOffsets = localOffsets.get(fileId);
    for (const idx of this.topFileSymbolIndices.get(fileId) ?? []) {
      const b = this.bodies[idx];
      if (!b) continue;
      const off = fileOffsets?.get(b.id) ?? { x: 0, y: 0 };
      b.x = fileCenter.x + off.x;
      b.y = fileCenter.y + off.y;
      if (this.symbolContainerIds.has(b.id)) {
        this.placeSymbolChildren(b.id, { x: b.x, y: b.y }, localOffsets);
      }
    }
  }

  private placeSymbolChildren(
    containerId: string,
    center: Point,
    localOffsets: ReadonlyMap<string, ReadonlyMap<string, Point>>,
  ): void {
    const offsets = localOffsets.get(containerId);
    for (const idx of this.symbolChildren.get(containerId) ?? []) {
      const b = this.bodies[idx];
      if (!b) continue;
      const off = offsets?.get(b.id) ?? { x: 0, y: 0 };
      b.x = center.x + off.x;
      b.y = center.y + off.y;
      if (this.symbolContainerIds.has(b.id)) {
        this.placeSymbolChildren(b.id, { x: b.x, y: b.y }, localOffsets);
      }
    }
  }

  step(): boolean {
    return false;
  }

  settle(): void {
    this.settled = true;
  }
}

export function buildAtlasGraphFromSim(sim: PhysicsSimulation): AtlasGraph {
  const bodies = sim.bodies;
  const rawNodes = sim.rawNodes;
  const rawById = new Map(rawNodes.map((n) => [n.id, n]));
  const symbolContainerHulls = buildSymbolContainerHulls(sim, rawById);
  const fileHulls = buildFileHulls(sim, symbolContainerHulls);
  const folderHulls = buildFolderHulls(sim, rawById, fileHulls);
  const hulls: AtlasHull[] = [
    ...folderHulls,
    ...fileHulls.values(),
    ...symbolContainerHulls.values(),
  ];

  const hullById = new Map(hulls.map((h) => [h.id, h]));
  const nodes: AtlasGraphNode[] = [];
  const sceneNodes = new Map<string, SceneNode>();
  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (let i = 0; i < rawNodes.length; i += 1) {
    const raw = rawNodes[i];
    const b = bodies[i];
    if (!raw || !b) continue;
    const hull = hullById.get(raw.id);
    const rect: Rect = hull
      ? hull.bounds
      : {
          x: b.x - b.radius,
          y: b.y - b.radius,
          width: b.radius * 2,
          height: b.radius * 2,
        };
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
    if (rect.x + rect.width > maxX) maxX = rect.x + rect.width;
    if (rect.y + rect.height > maxY) maxY = rect.y + rect.height;
    nodes.push({ ...raw, rect, radius: b.radius });
    sceneNodes.set(raw.id, { id: raw.id, rect, boxable: raw.kind !== "folder" });
  }

  const rects = new Map(nodes.map((n) => [n.id, n.rect]));
  const sceneEdges: SceneEdge[] = [];
  for (const e of sim.depEdges) {
    const fb = rects.get(e.from);
    const tb = rects.get(e.to);
    if (!fb || !tb) continue;
    sceneEdges.push({
      id: e.id,
      from: { x: fb.x + fb.width / 2, y: fb.y + fb.height / 2 },
      to: { x: tb.x + tb.width / 2, y: tb.y + tb.height / 2 },
      via: [],
      fromBox: fb,
      toBox: tb,
      selectable: true,
      inner: false,
      blend: 0,
      dangling: false,
    });
  }

  const width = Number.isFinite(minX) ? Math.max(400, maxX - minX + 160) : 800;
  const height = Number.isFinite(minY) ? Math.max(300, maxY - minY + 160) : 600;
  const originX = Number.isFinite(minX) ? minX - 80 : 0;
  const originY = Number.isFinite(minY) ? minY - 80 : 0;
  const scene: Scene = {
    nodes: sceneNodes,
    edges: sceneEdges,
    anchors: [],
    bounds: { x: originX, y: originY, width, height },
  };
  return {
    scene,
    nodes,
    hulls,
    edges: [],
    depEdges: sim.depEdges,
    markedEdges: new Set<string>(),
  };
}

export function layoutPhysicsGraph(
  rawNodes: readonly RawNode[],
  depEdges: readonly AtlasGraphEdge[],
): AtlasGraph {
  const sim = new PhysicsSimulation(rawNodes, depEdges);
  sim.settle();
  return buildAtlasGraphFromSim(sim);
}
