import type { Rect } from "../../../shell/canvas/scene";

export const SYMBOL_FOCUS_ZOOM = 0.35;

const CONTAINER_MARGIN = 32;

export function containerFocusRect(rect: Rect): Rect {
  return {
    x: rect.x - CONTAINER_MARGIN,
    y: rect.y - CONTAINER_MARGIN,
    width: rect.width + CONTAINER_MARGIN * 2,
    height: rect.height + CONTAINER_MARGIN * 2,
  };
}
