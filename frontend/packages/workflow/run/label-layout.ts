import { wirePoint } from "../../../shell/canvas/scene";
import type { WireShape } from "../../../shell/canvas/wire-curve";
import { type GraphLayout, HEADER_HEIGHT, type Point, type Rect } from "../scene/layout";

export const CHIP_HEIGHT = 22;
const CHIP_GAP = 2;
const CHAR_WIDTH = 6.5;
const CHIP_PAD = 18;
export const CHIP_MAX = 104;
const FRAME_RING = 8;
const STEPS = [0.5, 0.42, 0.58, 0.34, 0.66, 0.26, 0.74, 0.18, 0.82, 0.1, 0.9];
const MAX_SHIFTS = 60;

export interface LabelSpot {
  readonly id: string;
  readonly from: Point;
  readonly to: Point;
  readonly shape?: WireShape;
  readonly text: string;
  readonly blocked: readonly Rect[];
}

export function chipWidth(text: string): number {
  return Math.min(CHIP_MAX, text.length * CHAR_WIDTH + CHIP_PAD);
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

function hitsChip(a: Box, b: Box): boolean {
  return (
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + CHIP_GAP &&
    Math.abs(a.y - b.y) < CHIP_HEIGHT + CHIP_GAP
  );
}

function hitsRect(box: Box, rect: Rect): boolean {
  return (
    Math.abs(box.x - (rect.x + rect.width / 2)) < (box.width + rect.width) / 2 + CHIP_GAP &&
    Math.abs(box.y - (rect.y + rect.height / 2)) < (CHIP_HEIGHT + rect.height) / 2 + CHIP_GAP
  );
}

export function labelObstacles(layout: GraphLayout, prefix: string): readonly Rect[] {
  const result: Rect[] = [];
  for (const [path, node] of layout.nodes) {
    const { rect, frame } = node;
    const inside = frame?.expanded === true && prefix.startsWith(`${path}/`);
    if (!inside || !frame) {
      result.push(rect);
      continue;
    }
    const top = node.inHeight + HEADER_HEIGHT + node.lead;
    const bottom = node.outHeight + FRAME_RING;
    result.push(
      { x: rect.x, y: rect.y, width: rect.width, height: top },
      { x: rect.x, y: rect.y, width: FRAME_RING, height: rect.height },
      { x: rect.x + rect.width - FRAME_RING, y: rect.y, width: FRAME_RING, height: rect.height },
      { x: rect.x, y: rect.y + rect.height - bottom, width: rect.width, height: bottom },
    );
  }
  return result;
}

function free(box: Box, placed: readonly Box[], blocked: readonly Rect[]): boolean {
  return !placed.some((other) => hitsChip(box, other)) && !blocked.some((r) => hitsRect(box, r));
}

function choose(spot: LabelSpot, width: number, placed: readonly Box[]): Point {
  for (const t of STEPS) {
    const at = wirePoint(spot.from, spot.to, t, spot.shape);
    if (free({ ...at, width }, placed, spot.blocked)) return at;
  }
  const middle = wirePoint(spot.from, spot.to, 0.5, spot.shape);
  let y = middle.y;
  for (let shift = 0; shift < MAX_SHIFTS; shift += 1) {
    if (free({ x: middle.x, y, width }, placed, spot.blocked)) break;
    y += CHIP_HEIGHT + CHIP_GAP;
  }
  return { x: middle.x, y };
}

export function placeLabels(spots: readonly LabelSpot[]): ReadonlyMap<string, Point> {
  const key = (spot: LabelSpot) => wirePoint(spot.from, spot.to, 0.5, spot.shape);
  const ordered = [...spots].sort(
    (a, b) => key(a).y - key(b).y || key(a).x - key(b).x || a.id.localeCompare(b.id),
  );
  const placed: Box[] = [];
  const result = new Map<string, Point>();
  for (const spot of ordered) {
    const width = chipWidth(spot.text);
    const at = choose(spot, width, placed);
    placed.push({ ...at, width });
    result.set(spot.id, at);
  }
  return result;
}
