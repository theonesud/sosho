export interface Box {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export type Side = "left" | "right";

export interface Placement {
  readonly side: Side;
  readonly x: number;
  readonly y: number;
  readonly maxHeight: number;
}

export interface PlaceInput {
  readonly target: Box;
  readonly bounds: Box;
  readonly card: Size;
  readonly gap: number;
  readonly previous: Side | null;
}

const right = (box: Box) => box.left + box.width;
const bottom = (box: Box) => box.top + box.height;

export function clampBetween(value: number, low: number, high: number): number {
  if (high < low) return low;
  return Math.min(high, Math.max(low, value));
}

export function chooseSide(input: PlaceInput): Side {
  const { target, bounds, card, gap, previous } = input;
  const freeRight = right(bounds) - right(target) - gap;
  const freeLeft = target.left - bounds.left - gap;
  if (previous === "right" && freeRight >= card.width) return "right";
  if (previous === "left" && freeLeft >= card.width) return "left";
  return freeRight >= freeLeft ? "right" : "left";
}

export function placeCard(input: PlaceInput): Placement {
  const { target, bounds, card, gap } = input;
  const side = chooseSide(input);
  const beside = side === "right" ? right(target) + gap : target.left - gap - card.width;
  const maxHeight = Math.max(bounds.height, 0);
  const height = Math.min(card.height, maxHeight);
  return {
    side,
    x: clampBetween(beside, bounds.left, right(bounds) - card.width),
    y: clampBetween(target.top, bounds.top, bottom(bounds) - height),
    maxHeight,
  };
}

export function panToShow(target: Box, placement: Placement, card: Size, bounds: Box) {
  const height = Math.min(card.height, placement.maxHeight);
  const low = { x: Math.min(target.left, placement.x), y: Math.min(target.top, placement.y) };
  const high = {
    x: Math.max(right(target), placement.x + card.width),
    y: Math.max(bottom(target), placement.y + height),
  };
  return {
    dx: slide(low.x, high.x, bounds.left, right(bounds)),
    dy: slide(low.y, high.y, bounds.top, bottom(bounds)),
  };
}

function slide(low: number, high: number, min: number, max: number): number {
  if (high - low > max - min) return min - low;
  if (low < min) return min - low;
  if (high > max) return max - high;
  return 0;
}

export function worldToScreen(
  view: { readonly x: number; readonly y: number; readonly k: number },
  rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number },
): Box {
  return {
    left: view.x + rect.x * view.k,
    top: view.y + rect.y * view.k,
    width: rect.width * view.k,
    height: rect.height * view.k,
  };
}

interface WorldRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function unionOf(rects: readonly WorldRect[]): WorldRect | null {
  if (rects.length === 0) return null;
  const left = Math.min(...rects.map((r) => r.x));
  const top = Math.min(...rects.map((r) => r.y));
  const right = Math.max(...rects.map((r) => r.x + r.width));
  const bottom = Math.max(...rects.map((r) => r.y + r.height));
  return { x: left, y: top, width: right - left, height: bottom - top };
}
