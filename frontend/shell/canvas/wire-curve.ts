import type { Point, Rect } from "./scene";

export interface WireShape {
  readonly via?: readonly Point[];
  readonly blend?: number;
  readonly fromBox?: Rect | null;
  readonly toBox?: Rect | null;
}

type Cubic = readonly [Point, Point, Point, Point];

const MIN_REACH = 40;
const NEAR = 96;
const SIDE_GAP = 32;
const SWING = 32;
const MIN_HANDLE = 24;

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function plain(from: Point, to: Point): Cubic {
  const reach = Math.max(MIN_REACH, Math.abs(to.y - from.y) / 2);
  return [from, { x: from.x, y: from.y + reach }, { x: to.x, y: to.y - reach }, to];
}

function split(curve: Cubic, t: number): readonly [Cubic, Cubic] {
  const [p0, p1, p2, p3] = curve;
  const q0 = lerp(p0, p1, t);
  const q1 = lerp(p1, p2, t);
  const q2 = lerp(p2, p3, t);
  const r0 = lerp(q0, q1, t);
  const r1 = lerp(q1, q2, t);
  const m = lerp(r0, r1, t);
  return [
    [p0, q0, r0, m],
    [m, r1, q2, p3],
  ];
}

function thirds(curve: Cubic): readonly Cubic[] {
  const [first, rest] = split(curve, 1 / 3);
  const [second, third] = split(rest, 1 / 2);
  return [first, second, third];
}

function down(a: Point, b: Point): number {
  return Math.max(MIN_HANDLE, b.y - a.y) / 3;
}

export function curveThrough(points: readonly Point[]): readonly Cubic[] {
  const last = points.length - 1;
  const curves: Cubic[] = [];
  for (let i = 0; i < last; i += 1) {
    const p0 = points[i];
    const p1 = points[i + 1];
    if (!p0 || !p1) continue;
    const before = points[i - 1];
    const after = points[i + 2];
    const c1 = before
      ? { x: p0.x + (p1.x - before.x) / 6, y: p0.y + (p1.y - before.y) / 6 }
      : { x: p0.x, y: p0.y + down(p0, p1) };
    const c2 = after
      ? { x: p1.x - (after.x - p0.x) / 6, y: p1.y - (after.y - p0.y) / 6 }
      : { x: p1.x, y: p1.y - down(p0, p1) };
    curves.push([p0, c1, c2, p1]);
  }
  return curves;
}

function pointBox(at: Point): Rect {
  return { x: at.x, y: at.y, width: 0, height: 0 };
}

function around(from: Point, to: Point, fromBox: Rect, toBox: Rect): readonly Cubic[] {
  const right = Math.max(fromBox.x + fromBox.width, toBox.x + toBox.width) + SIDE_GAP;
  const left = Math.min(fromBox.x, toBox.x) - SIDE_GAP;
  const x = to.x >= from.x ? right : left;
  const low = Math.max(from.y, toBox.y + toBox.height) + SWING;
  const high = Math.min(to.y, fromBox.y) - SWING;
  const span = low - high;
  const lowReach = Math.min(low - from.y, span * 0.4);
  const highReach = Math.min(to.y - high, span * 0.4);
  const a = { x, y: low };
  const b = { x, y: high };
  return [
    [from, { x: from.x, y: from.y + lowReach }, { x, y: low + lowReach }, a],
    [a, { x, y: low - lowReach }, { x, y: high + highReach }, b],
    [b, { x, y: high - highReach }, { x: to.x, y: to.y - highReach }, to],
  ];
}

function weight(dy: number): number {
  const t = Math.min(Math.max((NEAR - dy) / NEAR, 0), 1);
  return t * t * (3 - 2 * t);
}

export function directCurve(
  from: Point,
  to: Point,
  fromBox: Rect | null = null,
  toBox: Rect | null = null,
): readonly Cubic[] {
  const base = thirds(plain(from, to));
  const s = weight(to.y - from.y);
  if (s === 0) return base;
  const side = around(from, to, fromBox ?? pointBox(from), toBox ?? pointBox(to));
  return base.map((curve, i) => {
    const other = side[i] ?? curve;
    return [
      lerp(curve[0], other[0], s),
      lerp(curve[1], other[1], s),
      lerp(curve[2], other[2], s),
      lerp(curve[3], other[3], s),
    ];
  });
}

const SAMPLES = 32;

function at(curves: readonly Cubic[], t: number): Point {
  const scaled = Math.min(Math.max(t, 0), 1) * curves.length;
  const index = Math.min(curves.length - 1, Math.floor(scaled));
  const curve = curves[index];
  if (!curve) return { x: 0, y: 0 };
  const local = scaled - index;
  const u = 1 - local;
  const mix = (a: number, b: number, c: number, d: number) =>
    u * u * u * a + 3 * u * u * local * b + 3 * u * local * local * c + local * local * local * d;
  return {
    x: mix(curve[0].x, curve[1].x, curve[2].x, curve[3].x),
    y: mix(curve[0].y, curve[1].y, curve[2].y, curve[3].y),
  };
}

function curvesOf(from: Point, to: Point, shape: WireShape | undefined): readonly Cubic[] {
  const direct = directCurve(from, to, shape?.fromBox ?? null, shape?.toBox ?? null);
  const via = shape?.via;
  if (!via || via.length === 0) return direct;
  const routed = curveThrough([from, ...via, to]);
  const blend = shape?.blend ?? 1;
  if (blend >= 1) return routed;
  const samples = Array.from({ length: SAMPLES + 1 }, (_, k) =>
    lerp(at(direct, k / SAMPLES), at(routed, k / SAMPLES), blend),
  );
  return curveThrough(samples);
}

export function wirePath(from: Point, to: Point, shape?: WireShape): string {
  const [first, ...rest] = curvesOf(from, to, shape);
  if (!first) return "";
  const c = (curve: Cubic) =>
    `C ${curve[1].x} ${curve[1].y}, ${curve[2].x} ${curve[2].y}, ${curve[3].x} ${curve[3].y}`;
  return `M ${first[0].x} ${first[0].y} ${[first, ...rest].map(c).join(" ")}`;
}

export function wirePoint(from: Point, to: Point, t: number, shape?: WireShape): Point {
  return at(curvesOf(from, to, shape), t);
}
