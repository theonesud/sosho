import type { Point } from "../../../shell/canvas/scene";
import { buildFolderTree, type FolderTree, type PackItem } from "./hierarchy";
import { buildAtlasGraphFromSim } from "./physics-graph";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode, AtlasNodeKind } from "./types";

export { buildAtlasGraphFromSim };

export type RawNode = Omit<AtlasGraphNode, "rect">;

export interface StructuralImpactEdge {
  readonly from: string;
  readonly to: string;
}

interface Body {
  readonly id: string;
  readonly index: number;
  readonly kind: AtlasNodeKind;
  readonly radius: number;
  readonly impact: number;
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
  r: number;
  readonly impact: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
}

interface SiblingGroupState {
  readonly parentId: string | null;
  readonly gap: number;
  readonly padding: number;
  readonly minRadius: number;
  readonly bodies: SiblingBody[];
  readonly byId: Map<string, SiblingBody>;
  readonly springs: readonly SiblingSpring[];
  offsets: Map<string, Point>;
  radius: number;
}

interface PinnedState {
  readonly id: string;
  readonly group: SiblingGroupState;
  targetX: number;
  targetY: number;
  lastX: number;
  lastY: number;
  dragVx: number;
  dragVy: number;
  readonly originX: number;
  readonly originY: number;
  readonly startX: number;
  readonly startY: number;
  maxDrag: number;
  readonly snapshot: LayoutSnapshot;
}

interface GroupSnapshot {
  readonly bodies: ReadonlyMap<string, { x: number; y: number; r: number }>;
  readonly offsets: ReadonlyMap<string, Point>;
  readonly radius: number;
}

interface LayoutSnapshot {
  readonly groups: ReadonlyMap<SiblingGroupState, GroupSnapshot>;
  readonly folderRadius: ReadonlyMap<string, number>;
}

interface ReturningState {
  readonly from: LayoutSnapshot;
  readonly to: LayoutSnapshot;
  t: number;
}

export const NODE_DRAG_MAX_PX = 24;
const RETURN_EASE = 0.22;
const RETURN_DONE = 0.002;
const NEIGHBOR_DRIFT_RATIO = 0.25;

export function limitDragOffset(
  dx: number,
  dy: number,
  cap: number,
): { readonly x: number; readonly y: number } {
  const dist = Math.hypot(dx, dy);
  if (dist < 1e-9 || cap <= 0) return { x: 0, y: 0 };
  const scale = (cap * Math.tanh(dist / cap)) / dist;
  return { x: dx * scale, y: dy * scale };
}

function clampVal(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function bodyInvMass(r: number): number {
  return 1 / Math.max(0.7, Math.sqrt(Math.max(6, r) / 18));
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
  impactEdges: readonly StructuralImpactEdge[] = [],
): Map<string, SiblingSpring[]> {
  const chains = buildAncestorChains(rawNodes);
  const grouped = new Map<string, Map<string, SiblingSpring>>();

  const addSpring = (from: string, to: string, weight: number) => {
    const chainA = chains.get(from);
    const chainB = chains.get(to);
    if (!chainA || !chainB) return;
    let common = 0;
    const limit = Math.min(chainA.length, chainB.length);
    while (common < limit && chainA[common] === chainB[common]) common += 1;
    if (common === 0 || common >= chainA.length || common >= chainB.length) return;
    const parentId = chainA[common - 1];
    const childA = chainA[common];
    const childB = chainB[common];
    if (!parentId || !childA || !childB || childA === childB) return;

    const [a, b] = childA < childB ? [childA, childB] : [childB, childA];
    const pairKey = `${a}\0${b}`;
    let map = grouped.get(parentId);
    if (!map) {
      map = new Map();
      grouped.set(parentId, map);
    }
    const existing = map.get(pairKey);
    if (existing) {
      map.set(pairKey, { a, b, weight: Math.min(0.36, existing.weight + weight * 0.5) });
    } else {
      map.set(pairKey, { a, b, weight });
    }
  };

  for (const edge of depEdges) {
    const weight =
      edge.kind === "api_drift"
        ? 0.14
        : edge.kind === "cycle" || edge.kind === "violation"
          ? 0.12
          : 0.07;
    addSpring(edge.from, edge.to, weight);
  }

  for (const edge of impactEdges) {
    addSpring(edge.from, edge.to, 0.045);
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

function deterministicHash(text: string): number {
  let h = 2166136261;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return ((h >>> 0) % 10000) / 10000;
}

function seedSiblingBodies(items: readonly PackItem[], gap: number): SiblingBody[] {
  const sorted = [...items].sort((a, b) => {
    const impDiff = (b.impact ?? 0) - (a.impact ?? 0);
    if (Math.abs(impDiff) > 1e-6) return impDiff;
    return b.radius !== a.radius ? b.radius - a.radius : a.id.localeCompare(b.id);
  });
  const golden = Math.PI * (3 - Math.sqrt(5));
  const bodies: SiblingBody[] = sorted.map((item, idx) => {
    const impact = item.impact ?? 0;
    if (idx === 0) return { id: item.id, r: item.radius, impact, x: 0, y: 0, vx: 0, vy: 0 };
    const jitter = 0.92 + deterministicHash(item.id) * 0.26;
    const dist = (sorted[0]?.radius ?? 20) + item.radius + gap * 1.35 + Math.sqrt(idx) * gap * 1.5;
    const angle = idx * golden + deterministicHash(`${item.id}:a`) * 0.35;
    return {
      id: item.id,
      r: item.radius,
      impact,
      x: Math.cos(angle) * dist * jitter,
      y: Math.sin(angle) * dist * jitter,
      vx: 0,
      vy: 0,
    };
  });
  separateSiblings(bodies, gap, 6);
  return bodies;
}

function applyImpulse(
  a: SiblingBody,
  b: SiblingBody,
  nx: number,
  ny: number,
  mag: number,
  wa: number,
  wb: number,
): void {
  a.vx -= nx * mag * wa;
  a.vy -= ny * mag * wa;
  b.vx += nx * mag * wb;
  b.vy += ny * mag * wb;
}

function applyPairForces(bodies: readonly SiblingBody[], gap: number, alpha: number): void {
  for (let i = 0; i < bodies.length; i += 1) {
    const a = bodies[i];
    if (!a) continue;
    const invA = bodyInvMass(a.r);
    for (let j = i + 1; j < bodies.length; j += 1) {
      const b = bodies[j];
      if (!b) continue;
      const invB = bodyInvMass(b.r);
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.hypot(dx, dy) || 1;
      const nx = dx / dist;
      const ny = dy / dist;
      const minDist = a.r + b.r + gap;
      if (dist < minDist) {
        const totalInv = invA + invB || 1;
        const wa = invA / totalInv;
        const wb = invB / totalInv;
        applyImpulse(a, b, nx, ny, (minDist - dist) * 0.44, wa, wb);
        const relVn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
        if (relVn < 0) applyImpulse(a, b, nx, ny, clampVal(-relVn * 0.36, 0, 5.5), wa, wb);
      } else if (dist < minDist * 2.4) {
        const repel = ((minDist * 0.14) / (dist + 18)) * alpha;
        a.vx -= nx * repel;
        a.vy -= ny * repel;
        b.vx += nx * repel;
        b.vy += ny * repel;
      }
    }
  }
}

function stepSiblingGroup(
  group: SiblingGroupState,
  alpha: number,
  pinnedId: string | null,
): number {
  const { bodies, byId, springs, gap } = group;
  if (bodies.length <= 1) return 0;

  let maxImpact = 0;
  for (const b of bodies) {
    if (b.impact > maxImpact) maxImpact = b.impact;
  }
  for (const b of bodies) {
    if (b.id === pinnedId) continue;
    const normImpact = maxImpact > 0 ? b.impact / maxImpact : 0;
    const invScale = Math.min(1.35, bodyInvMass(b.r));
    const gravity = (0.025 + normImpact * 0.14) * Math.max(4, b.r) ** 0.3 * alpha * invScale;
    b.vx += -b.x * gravity * 0.28;
    b.vy += -b.y * gravity * 0.28;
  }

  for (const s of springs) {
    const a = byId.get(s.a);
    const b = byId.get(s.b);
    if (!a || !b) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dist = Math.hypot(dx, dy) || 1;
    const rest = a.r + b.r + gap * 1.25;
    const delta = ((dist - rest) / dist) * s.weight * alpha;
    if (a.id !== pinnedId) {
      const scaleA = Math.min(1.35, bodyInvMass(a.r));
      a.vx += dx * delta * scaleA;
      a.vy += dy * delta * scaleA;
    }
    if (b.id !== pinnedId) {
      const scaleB = Math.min(1.35, bodyInvMass(b.r));
      b.vx -= dx * delta * scaleB;
      b.vy -= dy * delta * scaleB;
    }
  }

  applyPairForces(bodies, gap, alpha);

  let energy = 0;
  for (const b of bodies) {
    if (b.id === pinnedId) {
      b.vx = 0;
      b.vy = 0;
      continue;
    }
    b.vx *= 0.875;
    b.vy *= 0.875;
    b.x += b.vx;
    b.y += b.vy;
    energy += b.vx * b.vx + b.vy * b.vy;
  }
  return energy;
}

function computeGroupMetrics(bodies: readonly SiblingBody[]): {
  readonly offsets: Map<string, Point>;
  readonly radius: number;
} {
  const offsets = new Map<string, Point>();
  if (bodies.length === 0) return { offsets, radius: 0 };
  if (bodies.length === 1 && bodies[0]) {
    offsets.set(bodies[0].id, { x: 0, y: 0 });
    return { offsets, radius: bodies[0].r };
  }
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
  let radius = 0;
  for (const b of bodies) {
    const ox = b.x - cx;
    const oy = b.y - cy;
    b.x = ox;
    b.y = oy;
    offsets.set(b.id, { x: ox, y: oy });
    const extent = Math.hypot(ox, oy) + b.r;
    if (extent > radius) radius = extent;
  }
  return { offsets, radius };
}

function createSiblingGroup(
  parentId: string | null,
  items: readonly PackItem[],
  springs: readonly SiblingSpring[],
  gap: number,
  padding: number,
  minRadius: number,
  ticks = 64,
): SiblingGroupState {
  const bodies = seedSiblingBodies(items, gap);
  const byId = new Map(bodies.map((b) => [b.id, b]));
  const group: SiblingGroupState = {
    parentId,
    gap,
    padding,
    minRadius,
    bodies,
    byId,
    springs,
    offsets: new Map(),
    radius: minRadius,
  };
  if (bodies.length > 1) {
    for (let t = 0; t < ticks; t += 1) {
      const alpha = 0.65 * (1 - t / ticks);
      stepSiblingGroup(group, alpha, null);
      separateSiblings(bodies, gap, 2);
    }
    separateSiblings(bodies, gap, 16);
  }
  const metrics = computeGroupMetrics(bodies);
  group.offsets = metrics.offsets;
  group.radius = bodies.length === 0 ? minRadius : Math.max(minRadius, metrics.radius + padding);
  return group;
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
  private readonly groups: SiblingGroupState[];
  private readonly groupByChildId: Map<string, SiblingGroupState>;
  private readonly localOffsets: Map<string, Map<string, Point>>;
  private roots: string[];
  private rootGroup: SiblingGroupState | null;
  private alpha = 0;
  private pinned: PinnedState | null = null;
  private returning: ReturningState | null = null;
  energy = 0;
  settled = true;

  constructor(
    rawNodes: readonly RawNode[],
    depEdges: readonly AtlasGraphEdge[],
    impactEdges: readonly StructuralImpactEdge[] = [],
  ) {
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
    this.groups = [];
    this.groupByChildId = new Map();
    this.localOffsets = new Map();
    this.roots = [];
    this.rootGroup = null;

    const symContainers = computeSymbolContainers(rawNodes);
    this.symbolContainerIds = symContainers.containerIds;
    this.symbolContainerOrder = symContainers.bottomUpOrder;
    this.initBodies(rawNodes);
    this.solveHierarchy(rawNodes, depEdges, impactEdges);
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
        impact: raw.impactScore ?? 0,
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

  private registerGroup(group: SiblingGroupState): void {
    this.groups.push(group);
    if (group.parentId) this.localOffsets.set(group.parentId, group.offsets);
    for (const b of group.bodies) {
      this.groupByChildId.set(b.id, group);
    }
  }

  private solveHierarchy(
    rawNodes: readonly RawNode[],
    depEdges: readonly AtlasGraphEdge[],
    impactEdges: readonly StructuralImpactEdge[],
  ): void {
    const springsByParent = buildLcaSprings(rawNodes, depEdges, impactEdges);
    const containerRadius = new Map<string, number>();

    for (const cid of this.symbolContainerOrder) {
      const childIdxs = this.symbolChildren.get(cid) ?? [];
      const items: PackItem[] = [];
      for (const idx of childIdxs) {
        const b = this.bodies[idx];
        if (b)
          items.push({ id: b.id, radius: containerRadius.get(b.id) ?? b.radius, impact: b.impact });
      }
      const group = createSiblingGroup(cid, items, springsByParent.get(cid) ?? [], 8, 14, 18, 40);
      this.registerGroup(group);
      containerRadius.set(cid, group.radius);
    }

    const fileRadius = new Map<string, number>();
    for (const raw of rawNodes) {
      if (raw.kind !== "file") continue;
      const topIdxs = this.topFileSymbolIndices.get(raw.id) ?? [];
      const items: PackItem[] = [];
      for (const idx of topIdxs) {
        const b = this.bodies[idx];
        if (b)
          items.push({ id: b.id, radius: containerRadius.get(b.id) ?? b.radius, impact: b.impact });
      }
      const group = createSiblingGroup(
        raw.id,
        items,
        springsByParent.get(raw.id) ?? [],
        10,
        26,
        30,
        48,
      );
      this.registerGroup(group);
      fileRadius.set(raw.id, group.radius);
    }

    const folderImpact = new Map<string, number>();
    for (const fid of this.folderTree.bottomUp) {
      const items: PackItem[] = [];
      let sumImp = 0;
      let maxImp = 0;
      for (const cid of this.folderTree.childFolders.get(fid) ?? []) {
        const imp = folderImpact.get(cid) ?? 0;
        sumImp += imp;
        if (imp > maxImp) maxImp = imp;
        items.push({ id: cid, radius: this.folderRadius.get(cid) ?? 54, impact: imp });
      }
      for (const fileId of this.folderTree.directFilesOf.get(fid) ?? []) {
        const bIdx = this.indexById.get(fileId);
        const imp = bIdx !== undefined ? (this.bodies[bIdx]?.impact ?? 0) : 0;
        sumImp += imp;
        if (imp > maxImp) maxImp = imp;
        items.push({ id: fileId, radius: fileRadius.get(fileId) ?? 30, impact: imp });
      }
      folderImpact.set(fid, sumImp + 0.5 * maxImp);
      const depth = this.folderTree.depthOf.get(fid) ?? 0;
      const pad = depth === 0 ? 44 : depth === 1 ? 36 : 28;
      const group = createSiblingGroup(fid, items, springsByParent.get(fid) ?? [], 14, pad, 54, 64);
      this.registerGroup(group);
      this.folderRadius.set(fid, group.radius);
    }

    this.roots = this.folderTree.topDown.filter(
      (id) => this.folderTree.parentFolder.get(id) === null,
    );
    if (this.roots.length > 1) {
      const rootItems = this.roots.map((id) => ({
        id,
        radius: this.folderRadius.get(id) ?? 54,
        impact: folderImpact.get(id) ?? 0,
      }));
      this.rootGroup = createSiblingGroup(null, rootItems, [], 24, 0, 54, 32);
      this.registerGroup(this.rootGroup);
    }

    this.syncWorldPositions();
    this.applyCrossFolderPull(depEdges);
    this.syncWorldPositions();
  }

  private syncGroupRadius(group: SiblingGroupState, pinnedId: string | null): void {
    if (group.bodies.length === 0) {
      group.radius = group.minRadius;
    } else if (pinnedId === null) {
      const metrics = computeGroupMetrics(group.bodies);
      group.offsets = metrics.offsets;
      group.radius = Math.max(group.minRadius, metrics.radius + group.padding);
    } else {
      let maxExtent = 0;
      for (const b of group.bodies) {
        group.offsets.set(b.id, { x: b.x, y: b.y });
        const extent = Math.hypot(b.x, b.y) + b.r;
        if (extent > maxExtent) maxExtent = extent;
      }
      group.radius = Math.max(group.minRadius, maxExtent + group.padding);
    }

    if (!group.parentId) return;
    this.localOffsets.set(group.parentId, group.offsets);
    if (this.folderRadius.has(group.parentId)) {
      this.folderRadius.set(group.parentId, group.radius);
    }
    const parentGroup = this.groupByChildId.get(group.parentId);
    const parentBody = parentGroup?.byId.get(group.parentId);
    if (parentBody) {
      parentBody.r = group.radius;
    }
  }

  private applyCrossFolderPull(depEdges: readonly AtlasGraphEdge[]): void {
    const extTargets = new Map<string, string[]>();
    for (const edge of depEdges) {
      const aGroup = this.groupByChildId.get(edge.from);
      const bGroup = this.groupByChildId.get(edge.to);
      if (aGroup && bGroup && aGroup === bGroup) continue;
      const listA = extTargets.get(edge.from) ?? [];
      listA.push(edge.to);
      extTargets.set(edge.from, listA);
      const listB = extTargets.get(edge.to) ?? [];
      listB.push(edge.from);
      extTargets.set(edge.to, listB);
    }

    const dirtyParents = new Set<SiblingGroupState>();
    for (const group of this.groups) {
      if (group.bodies.length <= 1 || !group.parentId) continue;
      let moved = dirtyParents.has(group);
      for (const body of group.bodies) {
        const targets = extTargets.get(body.id);
        const srcIdx = this.indexById.get(body.id);
        const srcBody = srcIdx !== undefined ? this.bodies[srcIdx] : undefined;
        if (!targets || !srcBody) continue;
        let dx = 0;
        let dy = 0;
        for (const tid of targets) {
          const tIdx = this.indexById.get(tid);
          const tb = tIdx !== undefined ? this.bodies[tIdx] : undefined;
          if (!tb) continue;
          dx += tb.x - srcBody.x;
          dy += tb.y - srcBody.y;
        }
        const dist = Math.hypot(dx, dy);
        if (dist < 1) continue;
        const nudge = Math.min(group.gap * 0.55, dist * 0.04);
        body.x += (dx / dist) * nudge;
        body.y += (dy / dist) * nudge;
        moved = true;
      }
      if (moved) {
        separateSiblings(group.bodies, group.gap, 16);
        this.syncGroupRadius(group, null);
        const parentGroup = this.groupByChildId.get(group.parentId);
        if (parentGroup) dirtyParents.add(parentGroup);
      }
    }
  }

  private syncWorldPositions(): void {
    if (this.roots.length === 1 && this.roots[0]) {
      this.folderCenters.set(this.roots[0], { x: 0, y: 0 });
    } else if (this.rootGroup) {
      for (const id of this.roots) {
        this.folderCenters.set(id, this.rootGroup.offsets.get(id) ?? { x: 0, y: 0 });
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
      const offsets = this.localOffsets.get(fid);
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
        this.placeFileSymbols(fileId, fileCenter, this.localOffsets);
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

  private parentCenterFor(parentId: string | null): Point {
    if (!parentId) return { x: 0, y: 0 };
    return this.folderCenters.get(parentId) ?? this.fileCenters.get(parentId) ?? { x: 0, y: 0 };
  }

  isPinned(): boolean {
    return this.pinned !== null;
  }

  pinNode(id: string, worldX: number, worldY: number, maxDrag = NODE_DRAG_MAX_PX): boolean {
    const group = this.groupByChildId.get(id);
    if (!group) return false;
    const body = group.byId.get(id);
    if (!body) return false;
    this.finishReturn();
    const snapshot = this.captureLayout();
    const pCenter = this.parentCenterFor(group.parentId);
    const originX = pCenter.x + body.x;
    const originY = pCenter.y + body.y;
    body.vx = 0;
    body.vy = 0;
    this.pinned = {
      id,
      group,
      targetX: originX,
      targetY: originY,
      lastX: originX,
      lastY: originY,
      dragVx: 0,
      dragVy: 0,
      originX,
      originY,
      startX: worldX,
      startY: worldY,
      maxDrag,
      snapshot,
    };
    this.alpha = Math.max(this.alpha, 0.45);
    this.energy = Math.max(this.energy, 1);
    this.settled = false;
    this.syncWorldPositions();
    return true;
  }

  private captureLayout(): LayoutSnapshot {
    const groups = new Map<SiblingGroupState, GroupSnapshot>();
    for (const group of this.groups) {
      const bodies = new Map<string, { x: number; y: number; r: number }>();
      for (const b of group.bodies) bodies.set(b.id, { x: b.x, y: b.y, r: b.r });
      const offsets = new Map<string, Point>();
      for (const [id, o] of group.offsets) offsets.set(id, { x: o.x, y: o.y });
      groups.set(group, { bodies, offsets, radius: group.radius });
    }
    return { groups, folderRadius: new Map(this.folderRadius) };
  }

  private applyLayout(from: LayoutSnapshot, to: LayoutSnapshot, t: number): void {
    const mix = (a: number, b: number) => (t >= 1 ? b : a + (b - a) * t);
    for (const [group, target] of to.groups) {
      const source = from.groups.get(group) ?? target;
      for (const b of group.bodies) {
        const end = target.bodies.get(b.id);
        if (!end) continue;
        const start = source.bodies.get(b.id) ?? end;
        b.x = mix(start.x, end.x);
        b.y = mix(start.y, end.y);
        b.r = mix(start.r, end.r);
        b.vx = 0;
        b.vy = 0;
      }
      const offsets = new Map<string, Point>();
      for (const [id, end] of target.offsets) {
        const start = source.offsets.get(id) ?? end;
        offsets.set(id, { x: mix(start.x, end.x), y: mix(start.y, end.y) });
      }
      group.offsets = offsets;
      group.radius = mix(source.radius, target.radius);
      if (group.parentId) this.localOffsets.set(group.parentId, offsets);
    }
    for (const [id, end] of to.folderRadius) {
      this.folderRadius.set(id, mix(from.folderRadius.get(id) ?? end, end));
    }
    this.syncWorldPositions();
  }

  private finishReturn(): void {
    const ret = this.returning;
    if (!ret) return;
    this.returning = null;
    this.applyLayout(ret.to, ret.to, 1);
  }

  private clampNeighborsToSnapshot(group: SiblingGroupState, pin: PinnedState): void {
    const snap = pin.snapshot.groups.get(group);
    if (!snap) return;
    const cap = pin.maxDrag * NEIGHBOR_DRIFT_RATIO;
    for (const b of group.bodies) {
      if (group === pin.group && b.id === pin.id) continue;
      const start = snap.bodies.get(b.id);
      if (!start) continue;
      const off = limitDragOffset(b.x - start.x, b.y - start.y, cap);
      b.x = start.x + off.x;
      b.y = start.y + off.y;
    }
  }

  private pushSiblingsAway(
    group: SiblingGroupState,
    origin: SiblingBody,
    strength: number,
    maxPush: number,
  ): void {
    for (const sib of group.bodies) {
      if (sib.id === origin.id) continue;
      const dx = sib.x - origin.x;
      const dy = sib.y - origin.y;
      const dist = Math.hypot(dx, dy) || 1;
      if (dist < group.radius * 0.9) {
        const push = Math.min(maxPush, strength / (dist + 12)) * Math.min(1.25, bodyInvMass(sib.r));
        sib.vx += (dx / dist) * push;
        sib.vy += (dy / dist) * push;
      }
    }
  }

  movePinnedNode(worldX: number, worldY: number, maxDrag?: number): void {
    const pin = this.pinned;
    if (!pin) return;
    if (maxDrag !== undefined) pin.maxDrag = maxDrag;
    const off = limitDragOffset(worldX - pin.startX, worldY - pin.startY, pin.maxDrag);
    const nextX = pin.originX + off.x;
    const nextY = pin.originY + off.y;
    const dx = nextX - pin.lastX;
    const dy = nextY - pin.lastY;
    pin.dragVx = pin.dragVx * 0.55 + clampVal(dx * 0.48, -16, 16) * 0.45;
    pin.dragVy = pin.dragVy * 0.55 + clampVal(dy * 0.48, -16, 16) * 0.45;
    pin.lastX = nextX;
    pin.lastY = nextY;
    pin.targetX = nextX;
    pin.targetY = nextY;
    const body = pin.group.byId.get(pin.id);
    const speed = Math.hypot(dx, dy);
    if (body && speed > 0.5) {
      this.pushSiblingsAway(pin.group, body, clampVal(speed * 0.5, 0, 8), 0.4);
    }
    this.alpha = Math.max(this.alpha, 0.45);
    this.energy = Math.max(this.energy, 1);
    this.settled = false;
  }

  releasePinnedNode(): void {
    const pin = this.pinned;
    if (!pin) return;
    this.pinned = null;
    this.returning = { from: this.captureLayout(), to: pin.snapshot, t: 0 };
    this.alpha = Math.max(this.alpha, 0.42);
    this.energy = Math.max(this.energy, 0.6);
    this.settled = false;
  }

  nudgeNode(id: string, vx: number, vy: number): boolean {
    const group = this.groupByChildId.get(id);
    if (!group) return false;
    const body = group.byId.get(id);
    if (!body) return false;
    const invMass = Math.min(1.4, bodyInvMass(body.r));
    body.vx += vx * invMass;
    body.vy += vy * invMass;
    this.pushSiblingsAway(group, body, 42, 2.6);
    for (const edge of this.depEdges) {
      const otherId = edge.from === id ? edge.to : edge.to === id ? edge.from : null;
      const otherBody = otherId ? this.groupByChildId.get(otherId)?.byId.get(otherId) : undefined;
      if (otherBody) {
        otherBody.vx += vx * 0.22;
        otherBody.vy += vy * 0.22;
      }
    }
    this.alpha = Math.max(this.alpha, 0.28);
    this.energy = Math.max(this.energy, 0.5);
    this.settled = false;
    return true;
  }

  step(): boolean {
    if (this.settled && !this.pinned && !this.returning) return false;
    const ret = this.returning;
    if (ret) {
      ret.t = 1 - (1 - ret.t) * (1 - RETURN_EASE);
      if (1 - ret.t < RETURN_DONE) {
        this.returning = null;
        this.applyLayout(ret.from, ret.to, 1);
        this.alpha = 0;
        this.energy = 0;
        this.settled = true;
        return false;
      }
      this.applyLayout(ret.from, ret.to, ret.t);
      return true;
    }
    const held = this.pinned;
    if (held) {
      const pCenter = this.parentCenterFor(held.group.parentId);
      const body = held.group.byId.get(held.id);
      if (body) {
        body.x = held.targetX - pCenter.x;
        body.y = held.targetY - pCenter.y;
        body.vx = 0;
        body.vy = 0;
      }
    }

    let totalEnergy = 0;
    const pinnedId = held?.id ?? null;
    for (const group of this.groups) {
      if (group.bodies.length <= 1) continue;
      if (held && group !== held.group && this.alpha < 0.05) continue;
      const gPinned = group === held?.group ? pinnedId : null;
      totalEnergy += stepSiblingGroup(group, this.alpha, gPinned);
      separateSiblings(group.bodies, group.gap, 4);
      if (this.pinned) this.clampNeighborsToSnapshot(group, this.pinned);
      this.syncGroupRadius(group, gPinned);
    }

    this.energy = totalEnergy;
    this.alpha *= 0.94;
    this.syncWorldPositions();

    if (!this.pinned && (this.energy < 0.08 || this.alpha < 0.02)) {
      for (const group of this.groups) {
        if (group.bodies.length <= 1) continue;
        separateSiblings(group.bodies, group.gap, 16);
        this.syncGroupRadius(group, null);
      }
      this.syncWorldPositions();
      this.energy = 0;
      this.settled = true;
      return false;
    }
    return true;
  }

  settle(): void {
    for (let i = 0; i < 96; i += 1) {
      if (!this.step()) break;
    }
    this.settled = true;
  }
}

export function layoutPhysicsGraph(
  rawNodes: readonly RawNode[],
  depEdges: readonly AtlasGraphEdge[],
  impactEdges: readonly StructuralImpactEdge[] = [],
): AtlasGraph {
  const sim = new PhysicsSimulation(rawNodes, depEdges, impactEdges);
  sim.settle();
  return buildAtlasGraphFromSim(sim);
}
