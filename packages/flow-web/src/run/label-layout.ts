export const CHIP_HEIGHT = 22;
const CHIP_GAP = 2;
const CHAR_WIDTH = 6.5;
const CHIP_PAD = 18;
const CHIP_MAX = 128;

export interface LabelSpot {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly text: string;
}

export function chipWidth(text: string): number {
  return Math.min(CHIP_MAX, text.length * CHAR_WIDTH + CHIP_PAD);
}

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
}

function collides(a: Box, b: Box): boolean {
  return (
    Math.abs(a.x - b.x) < (a.width + b.width) / 2 + CHIP_GAP &&
    Math.abs(a.y - b.y) < CHIP_HEIGHT + CHIP_GAP
  );
}

export function placeLabels(spots: readonly LabelSpot[]): ReadonlyMap<string, number> {
  const ordered = [...spots].sort((a, b) => a.y - b.y || a.x - b.x || a.id.localeCompare(b.id));
  const placed: Box[] = [];
  const result = new Map<string, number>();
  for (const spot of ordered) {
    const width = chipWidth(spot.text);
    let y = spot.y;
    for (;;) {
      const hit = placed.find((other) => collides({ x: spot.x, y, width }, other));
      if (hit === undefined) break;
      y = hit.y + CHIP_HEIGHT + CHIP_GAP;
    }
    placed.push({ x: spot.x, y, width });
    result.set(spot.id, y);
  }
  return result;
}
