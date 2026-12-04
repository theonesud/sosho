import { dotPoint, type GraphLayout, type Point } from "./layout";

export const DROP_RADIUS = 18;

export interface DropTarget {
  readonly node: string;
  readonly port: string;
}

export function dotNear(
  layout: GraphLayout,
  side: "in" | "out",
  at: Point,
  radius: number = DROP_RADIUS,
): DropTarget | null {
  let best: DropTarget | null = null;
  let bestDistance = radius;
  for (const place of layout.order) {
    if (place.scope !== 0) continue;
    const node = layout.nodes.get(place.path);
    if (!node) continue;
    for (const row of side === "in" ? node.inputs : node.outputs) {
      const dot = dotPoint(layout, place.path, side, row.path);
      if (!dot) continue;
      const distance = Math.hypot(dot.x - at.x, dot.y - at.y);
      if (distance <= bestDistance) {
        best = { node: place.path, port: row.path };
        bestDistance = distance;
      }
    }
  }
  return best;
}

export function dropTarget(layout: GraphLayout, at: Point, radius?: number): DropTarget | null {
  return dotNear(layout, "in", at, radius);
}
