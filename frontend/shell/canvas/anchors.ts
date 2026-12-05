import type { AnchorRef, Point, Scene } from "./scene";

export const DROP_RADIUS = 18;

export function dotNear(
  scene: Scene,
  side: "in" | "out",
  at: Point,
  radius: number = DROP_RADIUS,
): AnchorRef | null {
  let best: AnchorRef | null = null;
  let bestDistance = radius;
  for (const anchor of scene.anchors) {
    if (anchor.side !== side) continue;
    const distance = Math.hypot(anchor.point.x - at.x, anchor.point.y - at.y);
    if (distance <= bestDistance) {
      best = { node: anchor.node, port: anchor.port };
      bestDistance = distance;
    }
  }
  return best;
}

export function dropTarget(scene: Scene, at: Point, radius?: number): AnchorRef | null {
  return dotNear(scene, "in", at, radius);
}
