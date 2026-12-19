import { useEffect, useRef } from "react";
import type { Point, Scene } from "../../../shell/canvas/scene";
import type { MoveNodes } from "../../../shell/canvas/use-node-drag";
import { isFormTarget, isTypingTarget } from "./shortcuts";

export const ARROW_STEP = 10;
export const ARROW_STEP_FAR = 50;

const DIRECTIONS: Readonly<Record<string, Point>> = {
  ArrowLeft: { x: -1, y: 0 },
  ArrowRight: { x: 1, y: 0 },
  ArrowUp: { x: 0, y: -1 },
  ArrowDown: { x: 0, y: 1 },
};

export function arrowDelta(name: string, shift: boolean): Point | null {
  const direction = DIRECTIONS[name];
  if (!direction) return null;
  const step = shift ? ARROW_STEP_FAR : ARROW_STEP;
  return { x: direction.x * step, y: direction.y * step };
}

export function originsOf(scene: Scene, selected: readonly string[]): ReadonlyMap<string, Point> {
  const origins = new Map<string, Point>();
  for (const id of selected) {
    const rect = scene.nodes.get(id)?.rect;
    if (rect) origins.set(id, { x: rect.x, y: rect.y });
  }
  return origins;
}

interface Options {
  readonly moves: MoveNodes | null;
  readonly scene: Scene;
  readonly selected: readonly string[];
}

export function useArrowMoves(options: Options) {
  const latest = useRef(options);
  latest.current = options;
  useEffect(() => {
    const onKeyDown = (input: KeyboardEvent) => {
      const { moves, scene, selected } = latest.current;
      if (moves === null || selected.length === 0) return;
      if (input.ctrlKey || input.metaKey || input.altKey || input.defaultPrevented) return;
      if (isTypingTarget(input.target) || isFormTarget(input.target)) return;
      const delta = arrowDelta(input.key, input.shiftKey);
      if (delta === null) return;
      const origins = originsOf(scene, selected);
      if (origins.size === 0) return;
      input.preventDefault();
      moves.begin();
      moves.move(origins, delta);
      moves.commit();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
