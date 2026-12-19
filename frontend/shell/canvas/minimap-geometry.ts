import type { View } from "./camera";
import type { Point, Rect } from "./scene";

export function viewportRect(
  view: View,
  frame: { readonly width: number; readonly height: number },
): Rect {
  return {
    x: -view.x / view.k,
    y: -view.y / view.k,
    width: frame.width / view.k,
    height: frame.height / view.k,
  };
}

export function unionRect(a: Rect, b: Rect): Rect {
  const left = Math.min(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const right = Math.max(a.x + a.width, b.x + b.width);
  const bottom = Math.max(a.y + a.height, b.y + b.height);
  return { x: left, y: top, width: right - left, height: bottom - top };
}

export function padRect(rect: Rect, ratio: number): Rect {
  const padX = rect.width * ratio;
  const padY = rect.height * ratio;
  return {
    x: rect.x - padX,
    y: rect.y - padY,
    width: rect.width + 2 * padX,
    height: rect.height + 2 * padY,
  };
}

export function clampPoint(point: Point, rect: Rect): Point {
  return {
    x: Math.min(rect.x + rect.width, Math.max(rect.x, point.x)),
    y: Math.min(rect.y + rect.height, Math.max(rect.y, point.y)),
  };
}

export function rectsPath(rects: Iterable<Rect>): string {
  let path = "";
  for (const rect of rects) {
    path += `M${rect.x} ${rect.y}h${rect.width}v${rect.height}h${-rect.width}z`;
  }
  return path;
}

const LARGE_SHARE = 0.5;

export function minimapRects(rects: readonly Rect[], bounds: Rect): readonly Rect[] {
  const total = bounds.width * bounds.height;
  if (total <= 0) return rects;
  return rects.filter((rect) => rect.width * rect.height <= total * LARGE_SHARE);
}
