import type { Point, Rect, Scene, SceneEdge, SceneNode } from "../../../shell/canvas/scene";
import { boundsOfPoints, centerOfBounds, expandPointRing, paddedHull } from "./hulls";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasHull,
  AtlasNodeKind,
  AtlasSeverity,
} from "./types";

export type RawNode = Omit<AtlasGraphNode, "rect">;

interface Body {
  readonly id: string;
  readonly index: number;
  readonly kind: AtlasNodeKind;
  readonly radius: number;
  readonly fileId: string | null;
  readonly folderId: string | null;
  x: number;
  y: number;
  vx: number;
  vy: number;
  pinned: boolean;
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
    const force = (repelK * node.mass) / distSq;
    body.vx += (dx / dist) * force;
    body.vy += (dy / dist) * force;
    return;
  }
  applyRepulsion(node.nw, body, repelK, theta);
  applyRepulsion(node.ne, body, repelK, theta);
  applyRepulsion(node.sw, body, repelK, theta);
  applyRepulsion(node.se, body, repelK, theta);
}

function worstSeverity(a: AtlasSeverity, b: AtlasSeverity): AtlasSeverity {
  if (a === "danger" || b === "danger") return "danger";
  if (a === "warning" || b === "warning") return "warning";
  return "ok";
}

function resolveContainerIds(rawNodes: readonly RawNode[]): {
  readonly byId: Map<string, RawNode>;
  readonly fileOf: Map<string, string | null>;
  readonly folderOf: Map<string, string | null>;
} {
  const byId = new Map(rawNodes.map((n) => [n.id, n]));
  const fileOf = new Map<string, string | null>();
  const folderOf = new Map<string, string | null>();
  for (const n of rawNodes) {
    let fId: string | null = null;
    let dId: string | null = null;
    let cur: RawNode | undefined = n;
    while (cur) {
      if (cur.kind === "file" && !fId) fId = cur.id;
      if (cur.kind === "folder" && cur.id !== "root:sosho" && !dId) dId = cur.id;
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    fileOf.set(n.id, fId);
    folderOf.set(n.id, dId);
  }
  return { byId, fileOf, folderOf };
}
export class PhysicsSimulation {
  readonly rawNodes: readonly RawNode[];
  readonly depEdges: readonly AtlasGraphEdge[];
  readonly bodies: Body[];
  readonly indexById: Map<string, number>;
  readonly springs: Spring[];
  readonly activeIndices: number[];
  readonly fileBodies: Body[];
  readonly fileIndices: Map<string, number[]>;
  readonly folderIndices: Map<string, number[]>;
  readonly folderCenters: Map<string, Point>;
  readonly folderRadius: Map<string, number>;
  readonly fileCenters: Map<string, Point>;
  energy = 1;
  settled = false;

  constructor(rawNodes: readonly RawNode[], depEdges: readonly AtlasGraphEdge[]) {
    this.rawNodes = rawNodes;
    this.depEdges = depEdges;
    this.bodies = [];
    this.indexById = new Map();
    this.springs = [];
    this.activeIndices = [];
    this.fileBodies = [];
    this.fileIndices = new Map();
    this.folderIndices = new Map();
    this.folderCenters = new Map();
    this.folderRadius = new Map();
    this.fileCenters = new Map();

    const { fileOf, folderOf } = resolveContainerIds(rawNodes);
    const symbolCountByFile = new Map<string, number>();
    for (const raw of rawNodes) {
      if (raw.kind === "folder" || raw.kind === "file") continue;
      const fid = fileOf.get(raw.id);
      if (fid) symbolCountByFile.set(fid, (symbolCountByFile.get(fid) ?? 0) + 1);
    }

    const topFolders = rawNodes.filter(
      (n) => n.kind === "folder" && n.id !== "root:sosho" && folderOf.get(n.id) === n.id,
    );
    const uniqueFolders = [
      ...new Set(rawNodes.map((n) => folderOf.get(n.id)).filter(Boolean)),
    ] as string[];
    const folderList = topFolders.length > 0 ? topFolders.map((f) => f.id) : uniqueFolders;
    const cols = Math.max(1, Math.ceil(Math.sqrt(folderList.length)));
    folderList.forEach((fid, idx) => {
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      const rng = mulberry32(hashSeed(fid));
      this.folderCenters.set(fid, {
        x: (col - (cols - 1) / 2) * 900 + (rng() - 0.5) * 60,
        y: (row - (Math.ceil(folderList.length / cols) - 1) / 2) * 820 + (rng() - 0.5) * 60,
      });
    });

    rawNodes.forEach((raw, idx) => {
      const fid = fileOf.get(raw.id) ?? null;
      const did = folderOf.get(raw.id) ?? null;
      const fCenter = (did ? this.folderCenters.get(did) : null) ?? { x: 0, y: 0 };
      const rng = mulberry32(hashSeed(raw.id));
      const angle = rng() * Math.PI * 2;
      const count = fid ? (symbolCountByFile.get(fid) ?? 0) : 0;
      const radius =
        raw.kind === "file"
          ? count === 0
            ? 34
            : Math.max(38, Math.sqrt(count) * 26 + 22)
          : nodeRadius(raw);
      const spread = raw.kind === "file" ? 40 + rng() * 160 : 8 + rng() * 24;
      const body: Body = {
        id: raw.id,
        index: idx,
        kind: raw.kind,
        radius,
        fileId: fid,
        folderId: did,
        x: fCenter.x + Math.cos(angle) * spread,
        y: fCenter.y + Math.sin(angle) * spread,
        vx: 0,
        vy: 0,
        pinned: false,
      };
      this.bodies.push(body);
      this.indexById.set(raw.id, idx);
      if (raw.kind !== "folder") {
        this.activeIndices.push(idx);
      }
      if (raw.kind === "file") {
        this.fileBodies.push(body);
      }
      if (fid && raw.kind !== "file" && raw.kind !== "folder") {
        const list = this.fileIndices.get(fid) ?? [];
        list.push(idx);
        this.fileIndices.set(fid, list);
      }
      if (did && raw.kind !== "folder") {
        const list = this.folderIndices.get(did) ?? [];
        list.push(idx);
        this.folderIndices.set(did, list);
      }
    });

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
  wake(): void {
    this.energy = Math.max(this.energy, 0.5);
    this.settled = false;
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
      if (!b || b.pinned) continue;
      applyRepulsion(root, b, 240 * alpha, 0.75);
      if (b.kind === "file") {
        const fc = b.folderId ? this.folderCenters.get(b.folderId) : undefined;
        if (fc) {
          b.vx += (fc.x - b.x) * 0.09 * alpha;
          b.vy += (fc.y - b.y) * 0.09 * alpha;
        }
        b.vx += (0 - b.x) * 0.004 * alpha;
        b.vy += (0 - b.y) * 0.004 * alpha;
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
      if (!a.pinned) {
        a.vx += dx * delta;
        a.vy += dy * delta;
      }
      if (!b.pinned) {
        b.vx -= dx * delta;
        b.vy -= dy * delta;
      }
      if (a.fileId && b.fileId && a.fileId !== b.fileId) {
        const faIdx = this.indexById.get(a.fileId);
        const fbIdx = this.indexById.get(b.fileId);
        const fa = faIdx !== undefined ? this.bodies[faIdx] : undefined;
        const fb = fbIdx !== undefined ? this.bodies[fbIdx] : undefined;
        if (fa && !fa.pinned) {
          fa.vx += dx * delta * 0.2;
          fa.vy += dy * delta * 0.2;
        }
        if (fb && !fb.pinned) {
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
      if (b.pinned) {
        b.vx = 0;
        b.vy = 0;
        continue;
      }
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
    for (const [did, indices] of this.folderIndices) {
      if (indices.length === 0) continue;
      let sx = 0;
      let sy = 0;
      let count = 0;
      for (const i of indices) {
        const b = this.bodies[i];
        if (b && b.kind === "file") {
          sx += b.x;
          sy += b.y;
          count += 1;
        }
      }
      if (count > 0) {
        const prev = this.folderCenters.get(did);
        const nx = sx / count;
        const ny = sy / count;
        this.folderCenters.set(
          did,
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
      if (!m || m.pinned) continue;
      m.x += dx;
      m.y += dy;
    }
  }

  private resolveCollisions(): void {
    const folderIds = [...this.folderCenters.keys()];
    for (const fid of folderIds) {
      let area = 0;
      for (const fb of this.fileBodies) {
        if (fb.folderId === fid) area += (fb.radius + 14) * (fb.radius + 14);
      }
      this.folderRadius.set(fid, Math.max(100, Math.sqrt(area) * 1.25));
    }
    for (let i = 0; i < folderIds.length; i += 1) {
      const idA = folderIds[i];
      const cA = idA ? this.folderCenters.get(idA) : undefined;
      if (!idA || !cA) continue;
      const rA = this.folderRadius.get(idA) ?? 100;
      for (let j = i + 1; j < folderIds.length; j += 1) {
        const idB = folderIds[j];
        const cB = idB ? this.folderCenters.get(idB) : undefined;
        if (!idB || !cB) continue;
        const rB = this.folderRadius.get(idB) ?? 100;
        const minDist = rA + rB + 110;
        const dx = cB.x - cA.x;
        const dy = cB.y - cA.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.22;
          const px = (dx / dist) * push;
          const py = (dy / dist) * push;
          this.folderCenters.set(idA, { x: cA.x - px, y: cA.y - py });
          this.folderCenters.set(idB, { x: cB.x + px, y: cB.y + py });
        }
      }
    }

    for (let i = 0; i < this.fileBodies.length; i += 1) {
      const a = this.fileBodies[i];
      if (!a) continue;
      for (let j = i + 1; j < this.fileBodies.length; j += 1) {
        const b = this.fileBodies[j];
        if (!b) continue;
        const pad = a.folderId === b.folderId ? 24 : 72;
        const minDist = a.radius + b.radius + pad;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = Math.hypot(dx, dy) || 0.01;
        if (dist < minDist) {
          const push = (minDist - dist) * 0.45;
          const px = (dx / dist) * push;
          const py = (dy / dist) * push;
          if (!a.pinned) {
            a.x -= px;
            a.y -= py;
            this.shiftFileMembers(a.id, -px, -py);
          }
          if (!b.pinned) {
            b.x += px;
            b.y += py;
            this.shiftFileMembers(b.id, px, py);
          }
        }
      }
    }

    for (const [fid, indices] of this.fileIndices) {
      const fIdx = this.indexById.get(fid);
      const fBody = fIdx !== undefined ? this.bodies[fIdx] : undefined;
      for (let i = 0; i < indices.length; i += 1) {
        const iIdx = indices[i];
        const a = iIdx !== undefined ? this.bodies[iIdx] : undefined;
        if (!a) continue;
        for (let j = i + 1; j < indices.length; j += 1) {
          const jIdx = indices[j];
          const b = jIdx !== undefined ? this.bodies[jIdx] : undefined;
          if (!b) continue;
          const minDist = a.radius + b.radius + 14;
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const dist = Math.hypot(dx, dy) || 0.01;
          if (dist < minDist) {
            const push = (minDist - dist) * 0.4;
            const px = (dx / dist) * push;
            const py = (dy / dist) * push;
            if (!a.pinned) {
              a.x -= px;
              a.y -= py;
            }
            if (!b.pinned) {
              b.x += px;
              b.y += py;
            }
          }
        }
        if (fBody && !a.pinned) {
          const maxR = Math.max(12, fBody.radius - a.radius - 10);
          const dx = a.x - fBody.x;
          const dy = a.y - fBody.y;
          const dist = Math.hypot(dx, dy);
          if (dist > maxR && dist > 0) {
            const pull = (dist - maxR) * 0.45;
            a.x -= (dx / dist) * pull;
            a.y -= (dy / dist) * pull;
          }
        }
      }
    }
  }

  settle(ticks = 90): void {
    for (let t = 0; t < ticks; t += 1) {
      const alpha = Math.max(0.08, 0.45 * (1 - t / ticks));
      if (!this.step(alpha) && t > 20) break;
    }
    this.settled = true;
  }

  dragNode(id: string, x: number, y: number): void {
    const idx = this.indexById.get(id);
    if (idx === undefined) return;
    const b = this.bodies[idx];
    if (!b) return;
    b.pinned = true;
    b.x = x;
    b.y = y;
    b.vx = 0;
    b.vy = 0;
    this.wake();
  }

  dragContainer(id: string, dx: number, dy: number): void {
    const selfIdx = this.indexById.get(id);
    if (selfIdx !== undefined) {
      const sb = this.bodies[selfIdx];
      if (sb) {
        sb.x += dx;
        sb.y += dy;
      }
    }
    const members = this.fileIndices.get(id) ?? this.folderIndices.get(id);
    if (members) {
      for (const idx of members) {
        const b = this.bodies[idx];
        if (!b) continue;
        b.x += dx;
        b.y += dy;
      }
    }
    const fc = this.folderCenters.get(id);
    if (fc) this.folderCenters.set(id, { x: fc.x + dx, y: fc.y + dy });
    this.wake();
  }

  releaseDrag(id?: string): void {
    if (id) {
      const idx = this.indexById.get(id);
      const b = idx !== undefined ? this.bodies[idx] : undefined;
      if (b) b.pinned = false;
    } else {
      for (const b of this.bodies) b.pinned = false;
    }
    this.wake();
  }

  positionsBuffer(): Float32Array {
    const buf = new Float32Array(this.bodies.length * 2);
    for (let i = 0; i < this.bodies.length; i += 1) {
      const b = this.bodies[i];
      if (!b) continue;
      buf[i * 2] = b.x;
      buf[i * 2 + 1] = b.y;
    }
    return buf;
  }

  applyPositionsBuffer(buf: Float32Array): void {
    const len = Math.min(this.bodies.length, Math.floor(buf.length / 2));
    for (let i = 0; i < len; i += 1) {
      const b = this.bodies[i];
      if (!b) continue;
      b.x = buf[i * 2] ?? b.x;
      b.y = buf[i * 2 + 1] ?? b.y;
    }
  }
}
export function buildAtlasGraphFromSim(sim: PhysicsSimulation): AtlasGraph {
  const bodies = sim.bodies;
  const rawNodes = sim.rawNodes;
  const hulls: AtlasHull[] = [];
  const fileHulls = new Map<string, AtlasHull>();
  const rawById = new Map(rawNodes.map((n) => [n.id, n]));

  for (const raw of rawNodes) {
    if (raw.kind !== "file") continue;
    const memberIdxs = sim.fileIndices.get(raw.id) ?? [];
    const pts: Point[] = [];
    const memberIds: string[] = [raw.id];
    let sev: AtlasSeverity = raw.severity;
    let issueCount = raw.issues.size;
    for (const idx of memberIdxs) {
      const b = bodies[idx];
      const mRaw = rawNodes[idx];
      if (!b || !mRaw) continue;
      pts.push({ x: b.x, y: b.y });
      memberIds.push(b.id);
      sev = worstSeverity(sev, mRaw.severity);
      issueCount += mRaw.issues.size;
    }
    const fIdx = sim.indexById.get(raw.id);
    if (pts.length === 0 && fIdx !== undefined) {
      const fb = bodies[fIdx];
      if (fb) pts.push({ x: fb.x, y: fb.y });
    }
    const hullPts = paddedHull(pts, 26, 30);
    const bounds = boundsOfPoints(hullPts);
    const hull: AtlasHull = {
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
    };
    hulls.push(hull);
    fileHulls.set(raw.id, hull);
  }

  for (const [folderId, memberIdxs] of sim.folderIndices) {
    const fRaw = rawById.get(folderId);
    if (!fRaw || folderId === "root:sosho") continue;
    const pts: Point[] = [];
    const memberIds: string[] = [];
    let sev: AtlasSeverity = fRaw.severity;
    let issueCount = fRaw.issues.size;
    for (const idx of memberIdxs) {
      const b = bodies[idx];
      const mRaw = rawNodes[idx];
      if (!b || !mRaw) continue;
      memberIds.push(b.id);
      sev = worstSeverity(sev, mRaw.severity);
      issueCount += mRaw.issues.size;
      const fHull = fileHulls.get(b.id);
      if (fHull) {
        for (const hp of fHull.points) pts.push(hp);
      } else {
        pts.push({ x: b.x, y: b.y });
      }
    }
    const hullPts = pts.length > 0 ? paddedHull(pts, 32, 64) : expandPointRing(0, 0, 64, 54);
    const bounds = boundsOfPoints(hullPts);
    hulls.unshift({
      id: folderId,
      kind: "folder",
      parentId: fRaw.parentId,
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
    if (raw.id !== "root:sosho") {
      if (rect.x < minX) minX = rect.x;
      if (rect.y < minY) minY = rect.y;
      if (rect.x + rect.width > maxX) maxX = rect.x + rect.width;
      if (rect.y + rect.height > maxY) maxY = rect.y + rect.height;
    }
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
