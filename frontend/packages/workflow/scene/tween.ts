import type { Rect } from "../../../shell/canvas/scene";
import type { GraphLayout } from "./layout";

export function mixRect(from: Rect, to: Rect, t: number): Rect {
  if (t >= 1) return to;
  return {
    x: from.x + (to.x - from.x) * t,
    y: from.y + (to.y - from.y) * t,
    width: from.width + (to.width - from.width) * t,
    height: from.height + (to.height - from.height) * t,
  };
}

function sameRect(a: Rect, b: Rect): boolean {
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function sameRects(a: GraphLayout, b: GraphLayout): boolean {
  if (a.nodes.size !== b.nodes.size) return false;
  for (const [path, node] of a.nodes) {
    const other = b.nodes.get(path);
    if (!other || !sameRect(node.rect, other.rect)) return false;
  }
  return true;
}

export function mixLayout(from: GraphLayout, to: GraphLayout, t: number): GraphLayout {
  if (t >= 1) return to;
  const nodes = new Map(to.nodes);
  for (const [path, node] of to.nodes) {
    const was = from.nodes.get(path);
    if (was && !sameRect(was.rect, node.rect)) {
      nodes.set(path, { ...node, rect: mixRect(was.rect, node.rect, t) });
    }
  }
  return { ...to, nodes };
}
