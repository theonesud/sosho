import { describe, expect, it } from "vitest";
import type { Point, Rect } from "./scene";
import { wirePath, wirePoint } from "./scene";

const source: Rect = { x: 100, y: 0, width: 264, height: 100 };
const from: Point = { x: 232, y: 100 };

function box(x: number, y: number): Rect {
  return { x, y, width: 264, height: 100 };
}

function samples(a: Point, b: Point, shape: Parameters<typeof wirePoint>[3]): Point[] {
  return Array.from({ length: 201 }, (_, i) => wirePoint(a, b, i / 200, shape));
}

function inside(p: Point, r: Rect): boolean {
  return p.x > r.x + 1 && p.x < r.x + r.width - 1 && p.y > r.y + 1 && p.y < r.y + r.height - 1;
}

function numbers(path: string): number[] {
  return path.match(/-?\d+(\.\d+)?/g)?.map(Number) ?? [];
}

describe("wire curves", () => {
  it("draws the plain curve when the target is far below", () => {
    const to = { x: 400, y: 300 };
    const shape = { fromBox: source, toBox: box(268, 300) };
    expect(wirePath(from, to, shape)).toMatch(/^M 232 100 C /);
    const mid = wirePoint(from, to, 0.5, shape);
    expect(mid.x).toBeCloseTo(316, 5);
    expect(mid.y).toBeCloseTo(200, 5);
  });

  it("leaves down and enters down when the target is level or above", () => {
    for (const ty of [100, 0, -200]) {
      const to = { x: 500, y: ty };
      const target = box(368, ty);
      const shape = { fromBox: source, toBox: target };
      const points = samples(from, to, shape);
      expect(points[1]?.y ?? 0).toBeGreaterThan(100);
      expect(points[199]?.y ?? 0).toBeLessThan(ty);
      for (const p of points) {
        expect(inside(p, source)).toBe(false);
        expect(inside(p, target)).toBe(false);
      }
    }
  });

  it("changes continuously across the threshold", () => {
    let previous = wirePath(from, { x: 400, y: 260 }, { fromBox: source, toBox: box(268, 260) });
    for (let ty = 259; ty >= -100; ty -= 1) {
      const next = wirePath(from, { x: 400, y: ty }, { fromBox: source, toBox: box(268, ty) });
      const a = numbers(previous);
      const b = numbers(next);
      expect(a.length).toBe(b.length);
      a.forEach((value, i) => {
        expect(Math.abs(value - (b[i] ?? 0))).toBeLessThan(8);
      });
      previous = next;
    }
  });

  it("draws a smooth routed path through the points", () => {
    const to = { x: 232, y: 400 };
    const via = [
      { x: 20, y: 150 },
      { x: 20, y: 250 },
      { x: 20, y: 330 },
    ];
    const path = wirePath(from, to, { via });
    expect(path.startsWith("M 232 100 C 232 ")).toBe(true);
    expect(path.match(/C/g)?.length).toBe(4);
    const middle = wirePoint(from, to, 0.5, { via });
    expect(middle.x).toBeLessThan(100);
    const end = wirePoint(from, to, 1, { via });
    expect(end).toEqual(to);
    const nearEnd = wirePoint(from, to, 0.995, { via });
    expect(nearEnd.y).toBeLessThan(400);
    expect(Math.abs(nearEnd.x - 232)).toBeLessThan(10);
  });
});
