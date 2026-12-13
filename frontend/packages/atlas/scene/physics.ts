import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import { buildFolderTree, type FolderTree, packHierarchy } from "./hierarchy";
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
  vx: number;
  vy: number;
}

interface Spring {
  readonly fromIdx: number;
  readonly toIdx: number;
  readonly strength: number;
  readonly restLength: number;
}

interface QuadNode {
  readonly cx: number;
  readonly cy: number;
  readonly half: number;
  mass: number;
  comX: number;
  comY: number;
  bodyIdx: number;
  nw: QuadNode | null;
  ne: QuadNode | null;
  sw: QuadNode | null;
  se: QuadNode | null;
}

function hashSeed(str: string): number {
  let h = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function nodeRadius(node: RawNode): number {
  if (node.kind === "folder") return 28;
  if (node.kind === "file") return Math.min(26, 12 + Math.sqrt(Math.max(1, node.loc ?? 20)) * 0.6);
  const fan = (node.fanIn ?? 0) + (node.fanOut ?? 0);
  if (node.kind === "class") return Math.min(18, 9 + Math.sqrt(fan) * 1.4);
  if (node.kind === "variable") return 6;
  return Math.min(16, 7 + Math.sqrt(fan) * 1.3);
}

function makeQuad(cx: number, cy: number, half: number): QuadNode {
  return {
    cx,
    cy,
    half,
    mass: 0,
    comX: 0,
    comY: 0,
    bodyIdx: -1,
    nw: null,
    ne: null,
    sw: null,
    se: null,
  };
}
function insertQuad(node: QuadNode, idx: number, x: number, y: number, depth: number): void {
  if (node.mass === 0) {
    node.mass = 1;
    node.comX = x;
    node.comY = y;
    node.bodyIdx = idx;
    return;
  }
  const newMass = node.mass + 1;
  node.comX = (node.comX * node.mass + x) / newMass;
  node.comY = (node.comY * node.mass + y) / newMass;
  node.mass = newMass;

  if (depth >= 12) return;

  if (node.bodyIdx !== -1) {
    const existing = node.bodyIdx;
    node.bodyIdx = -1;
    const ex = node.comX * newMass - x;
    const ey = node.comY * newMass - y;
    insertIntoChild(node, existing, ex, ey, depth + 1);
  }
  insertIntoChild(node, idx, x, y, depth + 1);
}

function insertIntoChild(node: QuadNode, idx: number, x: number, y: number, depth: number): void {
  const half = node.half * 0.5;
  const east = x >= node.cx;
  const south = y >= node.cy;
  if (!east && !south) {
    node.nw ??= makeQuad(node.cx - half, node.cy - half, half);
    insertQuad(node.nw, idx, x, y, depth);
  } else if (east && !south) {
    node.ne ??= makeQuad(node.cx + half, node.cy - half, half);
    insertQuad(node.ne, idx, x, y, depth);
  } else if (!east && south) {
    node.sw ??= makeQuad(node.cx - half, node.cy + half, half);
    insertQuad(node.sw, idx, x, y, depth);
  } else {
    node.se ??= makeQuad(node.cx + half, node.cy + half, half);
    insertQuad(node.se, idx, x, y, depth);
  }
}

function applyRepulsion(node: QuadNode | null, body: Body, repelK: number, theta: number): void {
  if (!node || node.mass === 0) return;
  if (node.bodyIdx === body.index && node.mass === 1) return;
  const dx = body.x - node.comX;
  const dy = body.y - node.comY;
  const distSq = dx * dx + dy * dy + 16;
  const dist = Math.sqrt(distSq);
  if (node.bodyIdx !== -1 || (node.half * 2) / dist < theta) {
    const force = Math.min((repelK * node.mass) / distSq, 8);
    body.vx += (dx / dist) * force;
    body.vy += (dy / dist) * force;
    return;
  }
  applyRepulsion(node.nw, body, repelK, theta);
  applyRepulsion(node.ne, body, repelK, theta);
  applyRepulsion(node.sw, body, repelK, theta);
  applyRepulsion(node.se, body, repelK, theta);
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
    if (parent && (parent.kind === "class" || parent.kind === "function")) {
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

function computeFileRadii(
  rawNodes: readonly RawNode[],
  fileOf: ReadonlyMap<string, string | null>,
  childCountByContainer: ReadonlyMap<string, number>,
): Map<string, number> {
  const weightByFile = new Map<string, number>();
  for (const raw of rawNodes) {
    if (raw.kind === "folder" || raw.kind === "file") continue;
    const fid = fileOf.get(raw.id);
    if (!fid) continue;
    const extra = childCountByContainer.get(raw.id) ?? 0;
    weightByFile.set(fid, (weightByFile.get(fid) ?? 0) + 1 + extra * 0.6);
  }
  const fileRadii = new Map<string, number>();
  for (const raw of rawNodes) {
    if (raw.kind !== "file") continue;
    const weight = weightByFile.get(raw.id) ?? 0;
    fileRadii.set(raw.id, weight === 0 ? 34 : Math.max(38, Math.sqrt(weight) * 26 + 22));
  }
  return fileRadii;
}

export class PhysicsSimulation {
  readonly rawNodes: readonly RawNode[];
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly folderTree: FolderTree;
  readonly bodies: Body[];
  readonly indexById: Map<string, number>;
  readonly springs: Spring[];
  readonly activeIndices: number[];
  readonly fileBodies: Body[];
  readonly fileIndices: Map<string, number[]>;
  readonly topFileSymbolIndices: Map<string, number[]>;
  readonly symbolContainerIds: Set<string>;
  readonly symbolContainerOrder: string[];
  readonly symbolChildren: Map<string, number[]>;
  readonly folderIndices: Map<string, number[]>;
  readonly folderCenters: Map<string, Point>;
  readonly folderRadius: Map<string, number>;
  readonly fileCenters: Map<string, Point>;
  private readonly fileGrid = new Map<string, number[]>();
  energy = 1;
  settled = false;

  constructor(rawNodes: readonly RawNode[], depEdges: readonly AtlasGraphEdge[]) {
    this.rawNodes = rawNodes;
    this.depEdges = depEdges;
    this.folderTree = buildFolderTree(rawNodes);
    this.bodies = [];
    this.indexById = new Map();
    this.springs = [];
    this.activeIndices = [];
    this.fileBodies = [];
    this.fileIndices = new Map();
    this.topFileSymbolIndices = new Map();
    this.symbolChildren = new Map();
    this.folderIndices = new Map();
    const symContainers = computeSymbolContainers(rawNodes);
    this.symbolContainerIds = symContainers.containerIds;
    this.symbolContainerOrder = symContainers.bottomUpOrder;
    const fileRadii = computeFileRadii(
      rawNodes,
      this.folderTree.fileOf,
      symContainers.childCountByContainer,
    );
    const packed = packHierarchy(this.folderTree, fileRadii);
    this.folderCenters = packed.folderCenters;
    this.folderRadius = packed.folderRadii;
    this.fileCenters = packed.fileCenters;

    this.initBodies(rawNodes, fileRadii, symContainers.childCountByContainer);
    this.initSprings(depEdges);
  }

  private initBodies(
    rawNodes: readonly RawNode[],
    fileRadii: ReadonlyMap<string, number>,
    childCountByContainer: ReadonlyMap<string, number>,
  ): void {
    const { fileOf, nearestFolderOf } = this.folderTree;
    rawNodes.forEach((raw, idx) => {
      const fid = fileOf.get(raw.id) ?? null;
      const did = nearestFolderOf.get(raw.id) ?? null;
      const parentSymbolId =
        raw.parentId && this.symbolContainerIds.has(raw.parentId) ? raw.parentId : null;
      const rng = mulberry32(hashSeed(raw.id));
      const angle = rng() * Math.PI * 2;
      const childCount = childCountByContainer.get(raw.id) ?? 0;
      const radius =
        raw.kind === "file"
          ? (fileRadii.get(raw.id) ?? 34)
          : childCount > 0
            ? Math.max(22, Math.sqrt(childCount) * 16 + 12)
            : nodeRadius(raw);
      const anchor =
        raw.kind === "file"
          ? (this.fileCenters.get(raw.id) ?? this.folderCenters.get(did ?? "") ?? { x: 0, y: 0 })
          : raw.kind === "folder"
            ? (this.folderCenters.get(raw.id) ?? { x: 0, y: 0 })
            : (this.fileCenters.get(fid ?? "") ??
              this.folderCenters.get(did ?? "") ?? { x: 0, y: 0 });
      const spread = raw.kind === "file" || raw.kind === "folder" ? 0 : 8 + rng() * 20;
      const body: Body = {
        id: raw.id,
        index: idx,
        kind: raw.kind,
        radius,
        fileId: fid,
        folderId: did,
        parentSymbolId,
        x: anchor.x + Math.cos(angle) * spread,
        y: anchor.y + Math.sin(angle) * spread,
        vx: 0,
        vy: 0,
      };
      this.bodies.push(body);
      this.indexById.set(raw.id, idx);
      if (raw.kind !== "folder") this.activeIndices.push(idx);
      if (raw.kind === "file") this.fileBodies.push(body);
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

  private initSprings(depEdges: readonly AtlasGraphEdge[]): void {
    for (const edge of depEdges) {
      const fromIdx = this.indexById.get(edge.from);
      const toIdx = this.indexById.get(edge.to);
      if (fromIdx === undefined || toIdx === undefined || fromIdx === toIdx) continue;
      const fromBody = this.bodies[fromIdx];
      const toBody = this.bodies[toIdx];
      if (!fromBody || !toBody) continue;
      const sameFile = fromBody.fileId === toBody.fileId;
      const strength =
        edge.kind === "api"
          ? 0.045
          : edge.kind === "cycle" || edge.kind === "violation"
            ? 0.035
            : 0.025;
      this.springs.push({
        fromIdx,
        toIdx,
        strength,
        restLength: sameFile ? 36 : 110,
      });
    }
  }
  step(alpha = 0.32): boolean {
    if (this.activeIndices.length === 0) {
      this.settled = true;
      return false;
    }

    this.recomputeCentroids();

    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;
    for (const idx of this.activeIndices) {
      const b = this.bodies[idx];
      if (!b) continue;
      if (b.x < minX) minX = b.x;
      if (b.y < minY) minY = b.y;
      if (b.x > maxX) maxX = b.x;
      if (b.y > maxY) maxY = b.y;
    }
    const half = Math.max(200, (maxX - minX) * 0.6, (maxY - minY) * 0.6);
    const root = makeQuad((minX + maxX) * 0.5, (minY + maxY) * 0.5, half);
    for (const idx of this.activeIndices) {
      const b = this.bodies[idx];
      if (!b) continue;
      insertQuad(root, idx, b.x, b.y, 0);
    }

    for (const idx of this.activeIndices) {
      const b = this.bodies[idx];
      if (!b) continue;
      applyRepulsion(root, b, 55 * alpha, 0.75);
      if (b.kind === "file") {
        const fc = b.folderId ? this.folderCenters.get(b.folderId) : undefined;
        if (fc) {
          b.vx += (fc.x - b.x) * 0.09 * alpha;
          b.vy += (fc.y - b.y) * 0.09 * alpha;
        }
        b.vx += (0 - b.x) * 0.004 * alpha;
        b.vy += (0 - b.y) * 0.004 * alpha;
      } else if (b.parentSymbolId) {
        const pIdx = this.indexById.get(b.parentSymbolId);
        const pb = pIdx !== undefined ? this.bodies[pIdx] : undefined;
        if (pb) {
          b.vx += (pb.x - b.x) * 0.26 * alpha;
          b.vy += (pb.y - b.y) * 0.26 * alpha;
        }
      } else if (b.fileId) {
        const fc = this.fileCenters.get(b.fileId);
        if (fc) {
          b.vx += (fc.x - b.x) * 0.22 * alpha;
          b.vy += (fc.y - b.y) * 0.22 * alpha;
        }
      } else if (b.folderId) {
        const fc = this.folderCenters.get(b.folderId);
        if (fc) {
          b.vx += (fc.x - b.x) * 0.14 * alpha;
          b.vy += (fc.y - b.y) * 0.14 * alpha;
        }
      }
    }

    for (const s of this.springs) {
      const a = this.bodies[s.fromIdx];
      const b = this.bodies[s.toIdx];
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      const delta = ((dist - s.restLength) / dist) * s.strength * alpha;
      a.vx += dx * delta;
      a.vy += dy * delta;
      b.vx -= dx * delta;
      b.vy -= dy * delta;
      if (a.fileId && b.fileId && a.fileId !== b.fileId) {
        const faIdx = this.indexById.get(a.fileId);
        const fbIdx = this.indexById.get(b.fileId);
        const fa = faIdx !== undefined ? this.bodies[faIdx] : undefined;
        const fb = fbIdx !== undefined ? this.bodies[fbIdx] : undefined;
        if (fa) {
          fa.vx += dx * delta * 0.2;
          fa.vy += dy * delta * 0.2;
        }
        if (fb) {
          fb.vx -= dx * delta * 0.2;
          fb.vy -= dy * delta * 0.2;
        }
      }
    }

    this.resolveCollisions();

    let totalSpeed = 0;
    for (const idx of this.activeIndices) {
      const b = this.bodies[idx];
      if (!b) continue;
      b.vx *= 0.78;
      b.vy *= 0.78;
      const speed = Math.hypot(b.vx, b.vy);
      if (speed > 28) {
        const scale = 28 / speed;
        b.vx *= scale;
        b.vy *= scale;
      }
      b.x += b.vx;
      b.y += b.vy;
      totalSpeed += Math.hypot(b.vx, b.vy);
    }

    this.energy = totalSpeed / Math.max(1, this.activeIndices.length);
    this.settled = this.energy < 0.08;
    return !this.settled;
  }
  private recomputeCentroids(): void {
    for (const [fid, indices] of this.fileIndices) {
      const fBodyIdx = this.indexById.get(fid);
      if (fBodyIdx !== undefined) {
        const fb = this.bodies[fBodyIdx];
        if (fb) this.fileCenters.set(fid, { x: fb.x, y: fb.y });
      } else if (indices.length > 0) {
        let sx = 0;
        let sy = 0;
        let cnt = 0;
        for (const i of indices) {
          const b = this.bodies[i];
          if (!b) continue;
          sx += b.x;
          sy += b.y;
          cnt += 1;
        }
        if (cnt > 0) this.fileCenters.set(fid, { x: sx / cnt, y: sy / cnt });
      }
    }
    for (const b of this.bodies) {
      if (b.kind === "file" && !this.fileCenters.has(b.id)) {
        this.fileCenters.set(b.id, { x: b.x, y: b.y });
      }
    }
    for (const folderId of this.folderTree.bottomUp) {
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const fid of this.folderTree.directFilesOf.get(folderId) ?? []) {
        const fc = this.fileCenters.get(fid);
        if (!fc) continue;
        sx += fc.x;
        sy += fc.y;
        count += 1;
      }
      for (const cid of this.folderTree.childFolders.get(folderId) ?? []) {
        const cc = this.folderCenters.get(cid);
        if (!cc) continue;
        sx += cc.x;
        sy += cc.y;
        count += 1;
      }
      if (count > 0) {
        const prev = this.folderCenters.get(folderId);
        const nx = sx / count;
        const ny = sy / count;
        this.folderCenters.set(
          folderId,
          prev ? { x: prev.x * 0.85 + nx * 0.15, y: prev.y * 0.85 + ny * 0.15 } : { x: nx, y: ny },
        );
      }
    }
  }

  private shiftFileMembers(fileId: string, dx: number, dy: number): void {
    const members = this.fileIndices.get(fileId);
    if (!members) return;
    for (const idx of members) {
      const m = this.bodies[idx];
      if (!m) continue;
      m.x += dx;
      m.y += dy;
    }
  }

  private resolveCollisions(): void {
    this.resolveFolderCollisions();
    this.resolveFileCollisions();
    this.resolveSymbolCollisions();
  }

  private shiftFolderSubtree(folderId: string, dx: number, dy: number): void {
    const center = this.folderCenters.get(folderId);
    if (center) this.folderCenters.set(folderId, { x: center.x + dx, y: center.y + dy });
    for (const idx of this.folderIndices.get(folderId) ?? []) {
      const b = this.bodies[idx];
      if (!b) continue;
      b.x += dx;
      b.y += dy;
    }
    for (const cid of this.folderTree.childFolders.get(folderId) ?? []) {
      this.shiftFolderSubtree(cid, dx, dy);
    }
  }

  private resolveSiblingGroup(siblings: readonly string[]): void {
    for (let i = 0; i < siblings.length; i += 1) {
      const idA = siblings[i];
      const cA = idA ? this.folderCenters.get(idA) : undefined;
      if (!idA || !cA) continue;
      const rA = this.folderRadius.get(idA) ?? 80;
      for (let j = i + 1; j < siblings.length; j += 1) {
        const idB = siblings[j];
        const cB = idB ? this.folderCenters.get(idB) : undefined;
        if (!idB || !cB) continue;
        const rB = this.folderRadius.get(idB) ?? 80;
        const minDist = rA + rB + 28;
        const dx = cB.x - cA.x;
        const dy = cB.y - cA.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.25;
          const px = (dx / dist) * push;
          const py = (dy / dist) * push;
          this.shiftFolderSubtree(idA, -px, -py);
          this.shiftFolderSubtree(idB, px, py);
        }
      }
    }
  }

  private resolveFolderCollisions(): void {
    for (const fid of this.folderTree.bottomUp) {
      let area = 0;
      for (const cid of this.folderTree.childFolders.get(fid) ?? []) {
        const cr = (this.folderRadius.get(cid) ?? 64) + 14;
        area += cr * cr;
      }
      for (const fileId of this.folderTree.directFilesOf.get(fid) ?? []) {
        const fIdx = this.indexById.get(fileId);
        const fb = fIdx !== undefined ? this.bodies[fIdx] : undefined;
        const fr = (fb?.radius ?? 34) + 10;
        area += fr * fr;
      }
      this.folderRadius.set(fid, Math.max(64, Math.sqrt(area) * 1.12));
    }

    for (const [parentId, children] of this.folderTree.childFolders) {
      const parentCenter = this.folderCenters.get(parentId);
      if (!parentCenter) continue;
      for (const cid of children) {
        const childCenter = this.folderCenters.get(cid);
        if (!childCenter) continue;
        this.shiftFolderSubtree(
          cid,
          (parentCenter.x - childCenter.x) * 0.06,
          (parentCenter.y - childCenter.y) * 0.06,
        );
      }
    }

    const roots = this.folderTree.topDown.filter(
      (id) => this.folderTree.parentFolder.get(id) === null,
    );
    if (roots.length > 1) this.resolveSiblingGroup(roots);
    for (const children of this.folderTree.childFolders.values()) {
      if (children.length > 1) this.resolveSiblingGroup(children);
    }

    for (const fb of this.fileBodies) {
      if (!fb.folderId) continue;
      const fc = this.folderCenters.get(fb.folderId);
      const fr = this.folderRadius.get(fb.folderId);
      if (!fc || !fr) continue;
      const maxR = Math.max(16, fr - fb.radius - 16);
      const dx = fb.x - fc.x;
      const dy = fb.y - fc.y;
      const dist = Math.hypot(dx, dy);
      if (dist > maxR && dist > 0) {
        const pull = (dist - maxR) * 0.4;
        const px = (dx / dist) * pull;
        const py = (dy / dist) * pull;
        fb.x -= px;
        fb.y -= py;
        this.shiftFileMembers(fb.id, -px, -py);
      }
    }
  }

  private resolveFilePair(a: Body, b: Body): void {
    const pad = a.folderId === b.folderId ? 16 : 36;
    const minDist = a.radius + b.radius + pad;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const distSq = dx * dx + dy * dy;
    if (distSq >= minDist * minDist) return;
    const dist = Math.sqrt(distSq) || 0.01;
    const push = (minDist - dist) * 0.45;
    const px = (dx / dist) * push;
    const py = (dy / dist) * push;
    a.x -= px;
    a.y -= py;
    this.shiftFileMembers(a.id, -px, -py);
    b.x += px;
    b.y += py;
    this.shiftFileMembers(b.id, px, py);
  }

  private resolveFileCollisions(): void {
    let maxR = 0;
    for (const fb of this.fileBodies) {
      if (fb.radius > maxR) maxR = fb.radius;
    }
    const cellSize = Math.max(120, maxR * 2 + 72);
    this.fileGrid.clear();
    for (let i = 0; i < this.fileBodies.length; i += 1) {
      const b = this.fileBodies[i];
      if (!b) continue;
      const key = `${Math.floor(b.x / cellSize)},${Math.floor(b.y / cellSize)}`;
      const bucket = this.fileGrid.get(key);
      if (bucket) bucket.push(i);
      else this.fileGrid.set(key, [i]);
    }
    for (let i = 0; i < this.fileBodies.length; i += 1) {
      const a = this.fileBodies[i];
      if (!a) continue;
      const cx = Math.floor(a.x / cellSize);
      const cy = Math.floor(a.y / cellSize);
      for (let ox = -1; ox <= 1; ox += 1) {
        for (let oy = -1; oy <= 1; oy += 1) {
          const bucket = this.fileGrid.get(`${cx + ox},${cy + oy}`);
          if (!bucket) continue;
          for (const j of bucket) {
            if (j <= i) continue;
            const b = this.fileBodies[j];
            if (b) this.resolveFilePair(a, b);
          }
        }
      }
    }
  }

  private collideGroup(
    indices: readonly number[],
    centerBody: Body | undefined,
    pad: number,
    inset: number,
  ): void {
    for (let i = 0; i < indices.length; i += 1) {
      const iIdx = indices[i];
      const a = iIdx !== undefined ? this.bodies[iIdx] : undefined;
      if (!a) continue;
      for (let j = i + 1; j < indices.length; j += 1) {
        const jIdx = indices[j];
        const b = jIdx !== undefined ? this.bodies[jIdx] : undefined;
        if (!b) continue;
        const minDist = a.radius + b.radius + pad;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.4;
          const px = (dx / dist) * push;
          const py = (dy / dist) * push;
          a.x -= px;
          a.y -= py;
          b.x += px;
          b.y += py;
        }
      }
      if (centerBody) {
        const maxR = Math.max(12, centerBody.radius - a.radius - inset);
        const dx = a.x - centerBody.x;
        const dy = a.y - centerBody.y;
        const dist = Math.hypot(dx, dy);
        if (dist > maxR && dist > 0) {
          const pull = (dist - maxR) * 0.45;
          a.x -= (dx / dist) * pull;
          a.y -= (dy / dist) * pull;
        }
      }
    }
  }

  private resolveSymbolCollisions(): void {
    for (const [fid, indices] of this.topFileSymbolIndices) {
      const fIdx = this.indexById.get(fid);
      const fBody = fIdx !== undefined ? this.bodies[fIdx] : undefined;
      this.collideGroup(indices, fBody, 14, 10);
    }
    for (const cid of this.symbolContainerOrder) {
      const indices = this.symbolChildren.get(cid);
      if (!indices) continue;
      const cIdx = this.indexById.get(cid);
      const cBody = cIdx !== undefined ? this.bodies[cIdx] : undefined;
      this.collideGroup(indices, cBody, 10, 6);
    }
  }

  settle(ticks = 90): void {
    for (let t = 0; t < ticks; t += 1) {
      const alpha = Math.max(0.08, 0.45 * (1 - t / ticks));
      if (!this.step(alpha) && t > 20) break;
    }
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
  sim.settle(110);
  return buildAtlasGraphFromSim(sim);
}
