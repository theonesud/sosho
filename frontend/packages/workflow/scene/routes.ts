import type { Point, Rect } from "../../../shell/canvas/scene";

export interface Route {
  readonly points: readonly Point[];
  readonly fromRect: Rect;
  readonly toRect: Rect;
}

export type Routes = ReadonlyMap<string, Route>;

export function routeKey(fromPath: string, toPath: string): string {
  return `${fromPath}\u0000${toPath}`;
}

function shiftRect(rect: Rect, dx: number, dy: number): Rect {
  return { ...rect, x: rect.x + dx, y: rect.y + dy };
}

export function shiftRoute(route: Route, dx: number, dy: number): Route {
  return {
    points: route.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    fromRect: shiftRect(route.fromRect, dx, dy),
    toRect: shiftRect(route.toRect, dx, dy),
  };
}

const MIN_GAP = 1;
const FADE_RANGE = 24;

export interface Via {
  readonly via: readonly Point[];
  readonly blend: number;
}

const DIRECT: Via = { via: [], blend: 0 };

function shifted(rect: Rect, base: Rect): Point {
  return { x: rect.x - base.x, y: rect.y - base.y };
}

function fades(gap: number): number {
  const t = Math.min(Math.max((gap - MIN_GAP) / FADE_RANGE, 0), 1);
  return t * t * (3 - 2 * t);
}

export interface ViaRequest {
  readonly routes: Routes;
  readonly fromPath: string;
  readonly toPath: string;
  readonly source: Rect;
  readonly target: Rect;
  readonly from: Point;
  readonly to: Point;
}

export function viaPoints({ routes, fromPath, toPath, source, target, from, to }: ViaRequest): Via {
  const route = routes.get(routeKey(fromPath, toPath));
  if (!route) return DIRECT;
  const lengths = [0];
  route.points.forEach((p, i) => {
    const before = route.points[i - 1];
    if (before) lengths.push((lengths[i - 1] ?? 0) + Math.hypot(p.x - before.x, p.y - before.y));
  });
  const total = lengths[lengths.length - 1] ?? 0;
  if (total === 0) return DIRECT;
  const ds = shifted(source, route.fromRect);
  const dt = shifted(target, route.toRect);
  const via = route.points.slice(1, -1).map((p, i) => {
    const w = (lengths[i + 1] ?? 0) / total;
    return {
      x: p.x + ds.x + (dt.x - ds.x) * w,
      y: p.y + ds.y + (dt.y - ds.y) * w,
    };
  });
  const chain = [from, ...via, to];
  let gap = Number.POSITIVE_INFINITY;
  for (let i = 1; i < chain.length; i += 1) {
    const before = chain[i - 1];
    const here = chain[i];
    if (before && here) gap = Math.min(gap, here.y - before.y);
  }
  const blend = fades(gap);
  return blend === 0 ? DIRECT : { via, blend };
}
