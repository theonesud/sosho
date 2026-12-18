import type { Point } from "../../../shell/canvas/scene";
import type { GraphRenderIndex } from "../scene/hit-index";

export interface CellJiggle {
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly wobble: number;
  readonly impactAngle: number;
  readonly dent: number;
  readonly bulge: number;
  readonly ripplePhase: number;
  readonly rippleAmp: number;
  readonly nucleusLagX: number;
  readonly nucleusLagY: number;
}

export interface ActiveFluidWave {
  readonly targetId: string;
  readonly parentId: string | null;
  readonly ancestorIds: ReadonlySet<string>;
  readonly originX: number;
  readonly originY: number;
  readonly impactX: number;
  readonly impactY: number;
  readonly dt: number;
  readonly amp: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly stirX: number;
  readonly stirY: number;
  readonly invK: number;
}

export interface MembraneBreath {
  readonly time: number;
  readonly seed: number;
  readonly amp: number;
  readonly speed: number;
  readonly tremor: number;
}

export interface WaveEvalContext {
  readonly index: GraphRenderIndex;
  readonly waves?: readonly ActiveFluidWave[] | undefined;
}

interface MutableWaveAccum {
  dx: number;
  dy: number;
  sx: number;
  sy: number;
  wobble: number;
  impactWeightSum: number;
  impactCosSum: number;
  impactSinSum: number;
  dent: number;
  bulge: number;
  ripplePhase: number;
  rippleAmp: number;
  nucleusLagX: number;
  nucleusLagY: number;
  active: boolean;
}

export function seedFromId(id: string): number {
  let h = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    h ^= id.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (((h >>> 0) % 10000) / 10000) * Math.PI * 2;
}

export function massDragForSize(size: number): number {
  return Math.min(1.65, Math.max(0.62, Math.sqrt(Math.max(24, size)) / 13));
}

export function viscousWave(amp: number, dt: number, massDrag: number): number {
  if (dt <= 0) return 0;
  const rise = 1 - Math.exp(-dt * 18);
  const phase = (dt * 8.4) / (massDrag * (1 + dt * 0.55));
  const decay = Math.exp(-dt * 2.35 * massDrag);
  return amp * rise * (Math.sin(phase) + 0.24 * Math.sin(phase * 2.15)) * decay;
}

export function zoomAlpha(k: number, start: number, end: number): number {
  if (end <= start) return k >= end ? 1 : 0;
  const t = Math.max(0, Math.min(1, (k - start) / (end - start)));
  return t * t * (3 - 2 * t);
}

function descendantDepth(
  parentId: string | null,
  targetId: string,
  index: GraphRenderIndex,
): number {
  let cur = parentId;
  for (let depth = 1; depth <= 6 && cur; depth += 1) {
    if (cur === targetId) return depth;
    cur = index.nodeById.get(cur)?.parentId ?? null;
  }
  return 0;
}

function addImpactAngle(acc: MutableWaveAccum, angle: number, weight: number): void {
  if (weight <= 0) return;
  acc.impactCosSum += Math.cos(angle) * weight;
  acc.impactSinSum += Math.sin(angle) * weight;
  acc.impactWeightSum += weight;
}

function accumulateTargetWave(
  acc: MutableWaveAccum,
  wave: ActiveFluidWave,
  center: Point,
  pJelly: number,
): void {
  const pDx = wave.dirX * pJelly * 6.2 * wave.invK + wave.stirX * wave.invK;
  const pDy = wave.dirY * pJelly * 6.2 * wave.invK + wave.stirY * wave.invK;
  const impactAngle = Math.atan2(wave.impactY - center.y, wave.impactX - center.x);
  const reboundDent = Math.max(0, -pJelly) * 1.6 * wave.invK;
  const dent = Math.max(0, pJelly) * 5.2 * wave.invK + reboundDent;
  const bulge = Math.abs(pJelly) * 3.8 * wave.invK;
  const rippleAmp = Math.abs(pJelly) * 3.4 * wave.invK;

  acc.dx += pDx;
  acc.dy += pDy;
  acc.sx += pJelly * 0.058;
  acc.sy -= pJelly * 0.058;
  acc.wobble += pJelly * 2.5 * wave.invK;
  acc.dent += dent;
  acc.bulge += bulge;
  acc.rippleAmp += rippleAmp;
  acc.ripplePhase = Math.max(acc.ripplePhase, wave.dt * 11.5);
  acc.nucleusLagX += -wave.dirX * pJelly * 2.4 * wave.invK;
  acc.nucleusLagY += -wave.dirY * pJelly * 2.4 * wave.invK;
  addImpactAngle(acc, impactAngle, Math.abs(pJelly) + 0.1);
  acc.active = true;
}

function accumulateDescendantWave(
  acc: MutableWaveAccum,
  wave: ActiveFluidWave,
  center: Point,
  depth: number,
  pJelly: number,
  targetMassDrag: number,
): void {
  const pDx = wave.dirX * pJelly * 6.2 * wave.invK + wave.stirX * wave.invK;
  const pDy = wave.dirY * pJelly * 6.2 * wave.invK + wave.stirY * wave.invK;
  const pSx = pJelly * 0.058;
  const pSy = -pJelly * 0.058;
  const lagSec = Math.min(0.16, depth * 0.045);
  const slosh = viscousWave(wave.amp * 0.22, wave.dt - lagSec, targetMassDrag);
  const sloshX = Math.max(
    -1.6 * wave.invK,
    Math.min(1.6 * wave.invK, wave.dirX * slosh * 2.6 * wave.invK),
  );
  const sloshY = Math.max(
    -1.6 * wave.invK,
    Math.min(1.6 * wave.invK, wave.dirY * slosh * 2.6 * wave.invK),
  );
  acc.dx += pDx * 0.92 + wave.stirX * 0.55 * wave.invK + (center.x - wave.originX) * pSx + sloshX;
  acc.dy += pDy * 0.92 + wave.stirY * 0.55 * wave.invK + (center.y - wave.originY) * pSy + sloshY;
  acc.sx += pSx * 0.72 + slosh * 0.016;
  acc.sy += pSy * 0.72 - slosh * 0.016;
  acc.wobble += Math.max(-1.5 * wave.invK, Math.min(1.5 * wave.invK, pJelly * 0.9 * wave.invK));
  acc.nucleusLagX += -wave.dirX * slosh * 1.4 * wave.invK;
  acc.nucleusLagY += -wave.dirY * slosh * 1.4 * wave.invK;
  acc.active = true;
}

function accumulateNeighborOrSiblingWave(
  acc: MutableWaveAccum,
  id: string,
  parentId: string | null,
  center: Point,
  massDrag: number,
  wave: ActiveFluidWave,
  ctx: WaveEvalContext,
): void {
  if (parentId === wave.parentId) {
    const rx = center.x - wave.originX;
    const ry = center.y - wave.originY;
    const dist = Math.hypot(rx, ry);
    if (dist > 0 && dist < 340) {
      const falloff = 1 - dist / 340;
      const delay = dist / 680;
      const push = viscousWave(wave.amp * 0.32 * falloff, wave.dt - delay, massDrag);
      const nx = rx / dist;
      const ny = ry / dist;
      acc.dx += nx * push * 4.2 * wave.invK;
      acc.dy += ny * push * 4.2 * wave.invK;
      acc.sx += push * 0.022;
      acc.sy -= push * 0.022;
      acc.wobble += push * 1.1 * wave.invK;
      acc.dent += Math.max(0, push) * 2.2 * wave.invK;
      acc.bulge += Math.abs(push) * 1.6 * wave.invK;
      acc.rippleAmp += Math.abs(push) * 1.6 * wave.invK;
      acc.ripplePhase = Math.max(acc.ripplePhase, Math.max(0, wave.dt - delay) * 10);
      addImpactAngle(
        acc,
        Math.atan2(wave.originY - center.y, wave.originX - center.x),
        Math.abs(push),
      );
      acc.active = true;
      return;
    }
  }
  const neighbors = ctx.index.neighborsById.get(wave.targetId);
  if (!neighbors?.includes(id)) return;
  const rx = wave.originX - center.x;
  const ry = wave.originY - center.y;
  const dist = Math.hypot(rx, ry) || 1;
  const tug = viscousWave(wave.amp * 0.22, wave.dt - 0.05, massDrag);
  acc.dx += (rx / dist) * tug * 2.4 * wave.invK;
  acc.dy += (ry / dist) * tug * 2.4 * wave.invK;
  acc.sx += tug * 0.015;
  acc.sy -= tug * 0.015;
  acc.active = true;
}

export function evaluateWaveForItem(
  id: string,
  parentId: string | null,
  center: Point,
  size: number,
  ctx: WaveEvalContext,
): CellJiggle | undefined {
  const waves = ctx.waves;
  if (!waves || waves.length === 0) return undefined;
  const massDrag = massDragForSize(size);
  const acc: MutableWaveAccum = {
    dx: 0,
    dy: 0,
    sx: 1,
    sy: 1,
    wobble: 0,
    impactWeightSum: 0,
    impactCosSum: 0,
    impactSinSum: 0,
    dent: 0,
    bulge: 0,
    ripplePhase: 0,
    rippleAmp: 0,
    nucleusLagX: 0,
    nucleusLagY: 0,
    active: false,
  };

  for (const wave of waves) {
    const targetHull = ctx.index.hullById.get(wave.targetId);
    const targetNode = ctx.index.nodeById.get(wave.targetId);
    const targetSize = targetHull ? targetHull.bounds.width : (targetNode?.rect.width ?? size);
    const targetMassDrag = massDragForSize(targetSize);
    const pJelly = viscousWave(wave.amp, wave.dt, targetMassDrag);

    if (id === wave.targetId) {
      accumulateTargetWave(acc, wave, center, pJelly);
      continue;
    }
    const depth = descendantDepth(parentId, wave.targetId, ctx.index);
    if (depth > 0) {
      accumulateDescendantWave(acc, wave, center, depth, pJelly, targetMassDrag);
      continue;
    }
    if (wave.ancestorIds.has(id)) {
      const react = viscousWave(wave.amp * 0.24, wave.dt - 0.035, massDrag);
      acc.dx += wave.dirX * react * 2.4 * wave.invK + wave.stirX * 0.25 * wave.invK;
      acc.dy += wave.dirY * react * 2.4 * wave.invK + wave.stirY * 0.25 * wave.invK;
      acc.sx += react * 0.015;
      acc.sy -= react * 0.015;
      acc.wobble += react * 1.0 * wave.invK;
      acc.dent += Math.max(0, react) * 1.4 * wave.invK;
      addImpactAngle(
        acc,
        Math.atan2(wave.impactY - center.y, wave.impactX - center.x),
        Math.abs(react),
      );
      acc.active = true;
      continue;
    }
    accumulateNeighborOrSiblingWave(acc, id, parentId, center, massDrag, wave, ctx);
  }

  if (!acc.active) return undefined;
  const impactAngle = acc.impactWeightSum > 0 ? Math.atan2(acc.impactSinSum, acc.impactCosSum) : 0;
  return {
    dx: acc.dx,
    dy: acc.dy,
    sx: acc.sx,
    sy: acc.sy,
    wobble: acc.wobble,
    impactAngle,
    dent: acc.dent,
    bulge: acc.bulge,
    ripplePhase: acc.ripplePhase,
    rippleAmp: acc.rippleAmp,
    nucleusLagX: acc.nucleusLagX,
    nucleusLagY: acc.nucleusLagY,
  };
}

function wrapAngleDiff(theta: number, target: number): number {
  let d = (theta - target) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

export function jiggledPoint(
  p: Point,
  center: Point,
  jiggle: CellJiggle | undefined,
  idx: number,
  breath?: MembraneBreath,
): Point {
  const sx = jiggle ? jiggle.sx : 1;
  const sy = jiggle ? jiggle.sy : 1;
  const rawDx = (p.x - center.x) * sx;
  const rawDy = (p.y - center.y) * sy;
  const r = Math.hypot(rawDx, rawDy) || 1;
  const theta = Math.atan2(rawDy, rawDx);
  let radialOffset = 0;

  if (breath) {
    const breathWave =
      Math.sin(2 * theta + breath.time * breath.speed + breath.seed) +
      0.52 * Math.sin(3 * theta - breath.time * breath.speed * 0.73 + breath.seed * 1.7);
    radialOffset += breath.amp * breathWave;
    if (breath.tremor > 0) {
      radialOffset += breath.tremor * Math.sin(7 * theta + breath.time * 14 + breath.seed);
    }
  }

  if (jiggle) {
    if (jiggle.wobble !== 0) {
      radialOffset += Math.sin(idx * 0.7) * jiggle.wobble;
    }
    if (jiggle.dent !== 0 || jiggle.bulge !== 0 || jiggle.rippleAmp !== 0) {
      const dTheta = wrapAngleDiff(theta, jiggle.impactAngle);
      const cosA = Math.cos(dTheta);
      if (cosA > 0) {
        radialOffset -= cosA * cosA * jiggle.dent;
      } else {
        radialOffset += cosA * cosA * jiggle.bulge * 0.72;
      }
      if (jiggle.rippleAmp !== 0) {
        const absD = Math.abs(dTheta);
        radialOffset +=
          Math.sin(3.5 * absD - jiggle.ripplePhase) * Math.exp(-absD * 0.55) * jiggle.rippleAmp;
      }
    }
  }

  const nx = rawDx / r;
  const ny = rawDy / r;
  const tx = jiggle ? jiggle.dx : 0;
  const ty = jiggle ? jiggle.dy : 0;
  return {
    x: center.x + rawDx + tx + nx * radialOffset,
    y: center.y + rawDy + ty + ny * radialOffset,
  };
}

interface PrecomputedRing {
  readonly len: number;
  readonly cx: number;
  readonly cy: number;
  readonly rx: Float32Array;
  readonly ry: Float32Array;
  readonly nx: Float32Array;
  readonly ny: Float32Array;
  readonly theta: Float32Array;
  readonly sin2: Float32Array;
  readonly cos2: Float32Array;
  readonly sin3: Float32Array;
  readonly cos3: Float32Array;
}

const ringCache = new WeakMap<readonly Point[], PrecomputedRing>();
let scratchX = new Float32Array(64);
let scratchY = new Float32Array(64);

function ensureScratch(len: number): void {
  if (len <= scratchX.length) return;
  const nextLen = Math.max(len, scratchX.length * 2);
  scratchX = new Float32Array(nextLen);
  scratchY = new Float32Array(nextLen);
}

function getPrecomputedRing(points: readonly Point[], center: Point): PrecomputedRing {
  const len = points.length;
  const cached = ringCache.get(points);
  if (
    cached &&
    cached.len === len &&
    Math.abs(cached.cx - center.x) < 1e-4 &&
    Math.abs(cached.cy - center.y) < 1e-4
  ) {
    return cached;
  }
  const rx = new Float32Array(len);
  const ry = new Float32Array(len);
  const nx = new Float32Array(len);
  const ny = new Float32Array(len);
  const theta = new Float32Array(len);
  const sin2 = new Float32Array(len);
  const cos2 = new Float32Array(len);
  const sin3 = new Float32Array(len);
  const cos3 = new Float32Array(len);
  for (let i = 0; i < len; i += 1) {
    const p = points[i];
    if (!p) continue;
    const dx = p.x - center.x;
    const dy = p.y - center.y;
    const r = Math.hypot(dx, dy) || 1;
    const t = Math.atan2(dy, dx);
    rx[i] = dx;
    ry[i] = dy;
    nx[i] = dx / r;
    ny[i] = dy / r;
    theta[i] = t;
    sin2[i] = Math.sin(2 * t);
    cos2[i] = Math.cos(2 * t);
    sin3[i] = Math.sin(3 * t);
    cos3[i] = Math.cos(3 * t);
  }
  const ring: PrecomputedRing = {
    len,
    cx: center.x,
    cy: center.y,
    rx,
    ry,
    nx,
    ny,
    theta,
    sin2,
    cos2,
    sin3,
    cos3,
  };
  ringCache.set(points, ring);
  return ring;
}

function deformRingToScratch(
  ring: PrecomputedRing,
  center: Point,
  jiggle: CellJiggle | undefined,
  breath: MembraneBreath | undefined,
): void {
  const len = ring.len;
  ensureScratch(len);
  const c2 = breath ? Math.cos(breath.time * breath.speed + breath.seed) : 0;
  const s2 = breath ? Math.sin(breath.time * breath.speed + breath.seed) : 0;
  const p3 = breath ? breath.time * breath.speed * 0.73 - breath.seed * 1.7 : 0;
  const c3 = breath ? Math.cos(p3) : 0;
  const s3 = breath ? Math.sin(p3) : 0;
  const bAmp = breath ? breath.amp : 0;
  const bTremor = breath ? breath.tremor : 0;
  const sx = jiggle ? jiggle.sx : 1;
  const sy = jiggle ? jiggle.sy : 1;
  const tx = jiggle ? jiggle.dx : 0;
  const ty = jiggle ? jiggle.dy : 0;
  const hasSquish =
    jiggle !== undefined && (jiggle.dent !== 0 || jiggle.bulge !== 0 || jiggle.rippleAmp !== 0);

  for (let i = 0; i < len; i += 1) {
    const dx = (ring.rx[i] ?? 0) * sx;
    const dy = (ring.ry[i] ?? 0) * sy;
    let radial = 0;
    if (bAmp !== 0) {
      const m2 = (ring.sin2[i] ?? 0) * c2 + (ring.cos2[i] ?? 0) * s2;
      const m3 = (ring.sin3[i] ?? 0) * c3 + (ring.cos3[i] ?? 0) * s3;
      radial += bAmp * (m2 + 0.52 * m3);
    }
    if (bTremor > 0 && breath) {
      radial += bTremor * Math.sin(7 * (ring.theta[i] ?? 0) + breath.time * 14 + breath.seed);
    }
    if (jiggle) {
      if (jiggle.wobble !== 0) radial += Math.sin(i * 0.7) * jiggle.wobble;
      if (hasSquish) {
        const dTheta = wrapAngleDiff(ring.theta[i] ?? 0, jiggle.impactAngle);
        const cosA = Math.cos(dTheta);
        radial += cosA > 0 ? -cosA * cosA * jiggle.dent : cosA * cosA * jiggle.bulge * 0.72;
        if (jiggle.rippleAmp !== 0) {
          const absD = Math.abs(dTheta);
          radial +=
            Math.sin(3.5 * absD - jiggle.ripplePhase) * Math.exp(-absD * 0.55) * jiggle.rippleAmp;
        }
      }
    }
    scratchX[i] = center.x + dx + tx + (ring.nx[i] ?? 0) * radial;
    scratchY[i] = center.y + dy + ty + (ring.ny[i] ?? 0) * radial;
  }
}

function collectAffectedWaveIds(
  waves: readonly ActiveFluidWave[],
  index: GraphRenderIndex,
): Set<string> {
  const ids = new Set<string>();
  for (const wave of waves) {
    ids.add(wave.targetId);
    for (const aid of wave.ancestorIds) ids.add(aid);
    const targetHull = index.hullById.get(wave.targetId);
    if (targetHull) {
      for (const mid of targetHull.memberIds) ids.add(mid);
    }
    if (wave.parentId) {
      const parentHull = index.hullById.get(wave.parentId);
      if (parentHull) {
        for (const sid of parentHull.memberIds) ids.add(sid);
      }
    }
    const neighbors = index.neighborsById.get(wave.targetId);
    if (neighbors) {
      for (const nid of neighbors) ids.add(nid);
    }
  }
  return ids;
}

export function buildWaveLookup(
  waves: readonly ActiveFluidWave[] | undefined,
  index: GraphRenderIndex,
): ReadonlyMap<string, CellJiggle> | null {
  if (!waves || waves.length === 0) return null;
  const ids = collectAffectedWaveIds(waves, index);
  const map = new Map<string, CellJiggle>();
  const ctx: WaveEvalContext = { index, waves };
  for (const id of ids) {
    const hull = index.hullById.get(id);
    const node = index.nodeById.get(id);
    const center = hull
      ? hull.center
      : node
        ? { x: node.rect.x + node.rect.width * 0.5, y: node.rect.y + node.rect.height * 0.5 }
        : null;
    if (!center) continue;
    const size = hull ? hull.bounds.width : (node?.rect.width ?? 20);
    const parentId = hull ? hull.parentId : (node?.parentId ?? null);
    const jiggle = evaluateWaveForItem(id, parentId, center, size, ctx);
    if (jiggle) map.set(id, jiggle);
  }
  return map;
}

export function buildOverlayWaveLookup(
  waves: readonly ActiveFluidWave[] | undefined,
  index: GraphRenderIndex,
): ReadonlyMap<string, CellJiggle> | null {
  if (!waves || waves.length === 0) return null;
  const map = new Map<string, CellJiggle>();
  const ctx: WaveEvalContext = { index, waves };
  for (const wave of waves) {
    if (map.has(wave.targetId)) continue;
    const hull = index.hullById.get(wave.targetId);
    const node = index.nodeById.get(wave.targetId);
    const center = hull
      ? hull.center
      : node
        ? { x: node.rect.x + node.rect.width * 0.5, y: node.rect.y + node.rect.height * 0.5 }
        : null;
    if (!center) continue;
    const size = hull ? hull.bounds.width : (node?.rect.width ?? 20);
    const parentId = hull ? hull.parentId : (node?.parentId ?? null);
    const jiggle = evaluateWaveForItem(wave.targetId, parentId, center, size, ctx);
    if (jiggle) map.set(wave.targetId, jiggle);
  }
  return map.size > 0 ? map : null;
}

function appendScratchPath(ctx: CanvasRenderingContext2D, len: number): void {
  if (len >= 16) {
    ctx.moveTo(scratchX[0] ?? 0, scratchY[0] ?? 0);
    for (let i = 1; i < len; i += 1) {
      ctx.lineTo(scratchX[i] ?? 0, scratchY[i] ?? 0);
    }
    ctx.closePath();
    return;
  }
  const fx = scratchX[0] ?? 0;
  const fy = scratchY[0] ?? 0;
  const lx = scratchX[len - 1] ?? 0;
  const ly = scratchY[len - 1] ?? 0;
  ctx.moveTo((lx + fx) * 0.5, (ly + fy) * 0.5);
  for (let i = 0; i < len; i += 1) {
    const nextIdx = i + 1 === len ? 0 : i + 1;
    const cx = scratchX[i] ?? 0;
    const cy = scratchY[i] ?? 0;
    const nx = scratchX[nextIdx] ?? 0;
    const ny = scratchY[nextIdx] ?? 0;
    ctx.quadraticCurveTo(cx, cy, (cx + nx) * 0.5, (cy + ny) * 0.5);
  }
  ctx.closePath();
}

export function appendSmoothContainer(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  center?: Point,
  jiggle?: CellJiggle,
  breath?: MembraneBreath,
): void {
  const len = points.length;
  if (len < 3) return;
  if (center && (jiggle || breath)) {
    const ring = getPrecomputedRing(points, center);
    deformRingToScratch(ring, center, jiggle, breath);
    appendScratchPath(ctx, len);
    return;
  }
  const first = points[0];
  const last = points[len - 1];
  if (!first || !last) return;
  if (len >= 16) {
    ctx.moveTo(first.x, first.y);
    for (let i = 1; i < len; i += 1) {
      const p = points[i];
      if (p) ctx.lineTo(p.x, p.y);
    }
    ctx.closePath();
    return;
  }
  ctx.moveTo((last.x + first.x) * 0.5, (last.y + first.y) * 0.5);
  for (let i = 0; i < len; i += 1) {
    const curr = points[i];
    const next = points[i + 1 === len ? 0 : i + 1];
    if (!curr || !next) continue;
    ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) * 0.5, (curr.y + next.y) * 0.5);
  }
  ctx.closePath();
}

export function traceSmoothContainer(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  center?: Point,
  jiggle?: CellJiggle,
  breath?: MembraneBreath,
): void {
  ctx.beginPath();
  appendSmoothContainer(ctx, points, center, jiggle, breath);
}
