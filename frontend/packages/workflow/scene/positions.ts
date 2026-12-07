import type { Point, Rect } from "../../../shell/canvas/scene";
import {
  FRAME_BORDER_Y,
  FRAME_GAP,
  type GraphLayout,
  HEADER_HEIGHT,
  type NodeLayout,
} from "./layout";
import { clearShift } from "./placement";

const BELOW_GAP = 96;

export type Overrides = ReadonlyMap<string, Point>;

export const NO_OVERRIDES: Overrides = new Map();

function parentOf(layout: GraphLayout, scope: number): string | null {
  const prefix = layout.scopes[scope]?.prefix ?? "";
  return prefix === "" ? null : prefix.slice(0, -1);
}

function innerBounds(parent: NodeLayout): Rect {
  const top = FRAME_BORDER_Y / 2 + parent.inHeight + HEADER_HEIGHT + parent.lead;
  const bottom = parent.rect.height - parent.outHeight - FRAME_BORDER_Y / 2;
  return {
    x: FRAME_GAP / 2,
    y: top,
    width: Math.max(parent.rect.width - FRAME_GAP, 0),
    height: Math.max(bottom - top, 0),
  };
}

function within(low: number, high: number, value: number): number {
  return Math.min(Math.max(value, low), Math.max(low, high));
}

function clampInner(parent: NodeLayout, size: Rect, offset: Point): Point {
  const box = innerBounds(parent);
  return {
    x: within(box.x, box.x + box.width - size.width, offset.x),
    y: within(box.y, box.y + box.height - size.height, offset.y),
  };
}

function moved(node: NodeLayout, at: Point): NodeLayout {
  if (node.rect.x === at.x && node.rect.y === at.y) return node;
  return { ...node, rect: { ...node.rect, x: at.x, y: at.y } };
}

function rectAt(node: NodeLayout, at: Point): Rect {
  return { ...node.rect, x: at.x, y: at.y };
}

export interface Resolved {
  readonly layout: GraphLayout;
  readonly frozen: Overrides;
}

export function resolvePositions(
  base: GraphLayout,
  overrides: Overrides,
  before: Overrides | null,
): Resolved {
  const tops = base.order.flatMap((place) => {
    const node = base.nodes.get(place.path);
    return place.depth === 0 && node ? [node] : [];
  });
  const frozen = new Map(before ?? tops.map((node): [string, Point] => [node.path, node.rect]));
  const known = (node: NodeLayout) => overrides.get(node.path) ?? frozen.get(node.path);
  const taken = tops.flatMap((node) => {
    const at = known(node);
    return at ? [rectAt(node, at)] : [];
  });
  for (const node of tops) {
    if (known(node)) continue;
    const left = Math.min(...taken.map((rect) => rect.x), node.rect.x);
    const below = Math.max(...taken.map((rect) => rect.y + rect.height + BELOW_GAP), node.rect.y);
    const step = clearShift(taken, [{ ...node.rect, x: left, y: below }]);
    const at = { x: left + step, y: below + step };
    frozen.set(node.path, at);
    taken.push(rectAt(node, at));
  }
  const merged = new Map(frozen);
  for (const [path, at] of overrides) merged.set(path, at);
  return { layout: applyOverrides(base, merged), frozen };
}

export function applyOverrides(base: GraphLayout, overrides: Overrides): GraphLayout {
  if (overrides.size === 0) return base;
  const nodes = new Map<string, NodeLayout>();
  for (const place of base.order) {
    const node = base.nodes.get(place.path);
    if (!node) continue;
    const parentPath = parentOf(base, place.scope);
    const manual = overrides.get(place.path);
    if (parentPath === null) {
      nodes.set(place.path, manual ? moved(node, manual) : node);
      continue;
    }
    const before = base.nodes.get(parentPath);
    const after = nodes.get(parentPath);
    if (!before || !after) {
      nodes.set(place.path, node);
      continue;
    }
    const offset = manual
      ? clampInner(after, node.rect, manual)
      : { x: node.rect.x - before.rect.x, y: node.rect.y - before.rect.y };
    nodes.set(place.path, moved(node, { x: after.rect.x + offset.x, y: after.rect.y + offset.y }));
  }
  return { ...base, nodes };
}

export function moveNode(
  layout: GraphLayout,
  overrides: Overrides,
  path: string,
  at: Point,
): Overrides {
  const node = layout.nodes.get(path);
  const place = layout.order.find((item) => item.path === path);
  if (!node || !place) return overrides;
  const parentPath = parentOf(layout, place.scope);
  const next = new Map(overrides);
  if (parentPath === null) {
    next.set(path, at);
    return next;
  }
  const parent = layout.nodes.get(parentPath);
  if (!parent) return overrides;
  const offset = { x: at.x - parent.rect.x, y: at.y - parent.rect.y };
  next.set(path, clampInner(parent, node.rect, offset));
  return next;
}

export function moveGroup(
  layout: GraphLayout,
  overrides: Overrides,
  origins: ReadonlyMap<string, Point>,
  delta: Point,
): Overrides {
  const paths = [...origins.keys()];
  let next = overrides;
  for (const [path, from] of origins) {
    if (paths.some((other) => path.startsWith(`${other}/`))) continue;
    next = moveNode(layout, next, path, {
      x: from.x + delta.x,
      y: from.y + delta.y,
    });
  }
  return next;
}

export function keepNodes(overrides: Overrides, ids: ReadonlySet<string>): Overrides {
  const kept = [...overrides].filter(([path]) => ids.has(path.split("/")[0] ?? path));
  return kept.length === overrides.size ? overrides : new Map(kept);
}

export function samePositions(left: Overrides, right: Overrides): boolean {
  if (left.size !== right.size) return false;
  for (const [path, at] of left) {
    const other = right.get(path);
    if (!other || other.x !== at.x || other.y !== at.y) return false;
  }
  return true;
}
