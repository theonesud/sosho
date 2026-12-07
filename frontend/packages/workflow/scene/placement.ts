import type { Point, Rect } from "../../../shell/canvas/scene";

export const NUDGE_STEP = 32;
export const NUDGE_LIMIT = 20;
export const COVER_RATIO = 0.8;
export const GUESS_SIZE = { width: 264, height: 120 };

function area(rect: Rect): number {
  return rect.width * rect.height;
}

function overlapArea(a: Rect, b: Rect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

export function almostCovers(a: Rect, b: Rect): boolean {
  return overlapArea(a, b) > COVER_RATIO * Math.min(area(a), area(b));
}

function shiftedBy(rect: Rect, step: number): Rect {
  return { ...rect, x: rect.x + step, y: rect.y + step };
}

export function clearShift(taken: readonly Rect[], group: readonly Rect[]): number {
  for (let count = 0; count < NUDGE_LIMIT; count += 1) {
    const step = count * NUDGE_STEP;
    const hit = group.some((rect) =>
      taken.some((other) => almostCovers(shiftedBy(rect, step), other)),
    );
    if (!hit) return step;
  }
  return NUDGE_LIMIT * NUDGE_STEP;
}

export function nudgePoints(
  taken: readonly Rect[],
  points: ReadonlyMap<string, Point>,
): ReadonlyMap<string, Point> {
  const group = [...points.values()].map((at) => ({ ...at, ...GUESS_SIZE }));
  const step = clearShift(taken, group);
  if (step === 0) return points;
  return new Map(
    [...points].map(([id, at]): [string, Point] => [id, { x: at.x + step, y: at.y + step }]),
  );
}
