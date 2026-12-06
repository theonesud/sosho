import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { toWorld, type View } from "./camera";
import type { Point, Scene } from "./scene";
import { boxAdditive, type Modifiers } from "./select-mode";

export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function nodesInBox(scene: Scene, from: Point, to: Point): readonly string[] {
  const left = Math.min(from.x, to.x);
  const right = Math.max(from.x, to.x);
  const top = Math.min(from.y, to.y);
  const bottom = Math.max(from.y, to.y);
  return [...scene.nodes.values()]
    .filter((node) => node.boxable)
    .filter(
      ({ rect }) =>
        rect.x < right &&
        rect.x + rect.width > left &&
        rect.y < bottom &&
        rect.y + rect.height > top,
    )
    .map((node) => node.id);
}

export function screenBox(
  origin: Point,
  at: Point,
  frame: { readonly left: number; readonly top: number },
): ScreenBox {
  return {
    x: Math.min(origin.x, at.x) - frame.left,
    y: Math.min(origin.y, at.y) - frame.top,
    width: Math.abs(origin.x - at.x),
    height: Math.abs(origin.y - at.y),
  };
}

export const isBoxDrag = (a: Point, b: Point): boolean =>
  Math.abs(a.x - b.x) + Math.abs(a.y - b.y) >= 4;

export function useSpaceHeld(): RefObject<boolean> {
  const held = useRef(false);
  useEffect(() => {
    const down = (event: KeyboardEvent) => {
      if (event.code === "Space") held.current = true;
    };
    const up = (event: KeyboardEvent) => {
      if (event.code === "Space") held.current = false;
    };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
    };
  }, []);
  return held;
}

interface Options {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly view: RefObject<View>;
  readonly scene: RefObject<Scene>;
  readonly onBox: (ids: readonly string[], additive: boolean) => void;
}

export function useBoxSelect({ frame, view, scene, onBox }: Options) {
  const [box, setBox] = useState<ScreenBox | null>(null);
  const start = useCallback(
    (event: Modifiers & { clientX: number; clientY: number }) => {
      const element = frame.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const origin = { x: event.clientX, y: event.clientY };
      const additive = boxAdditive(event);
      const move = (next: PointerEvent) =>
        setBox(screenBox(origin, { x: next.clientX, y: next.clientY }, rect));
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", stop);
        setBox(null);
      };
      const end = (next: PointerEvent) => {
        stop();
        const a = toWorld(view.current, rect, origin.x, origin.y);
        const b = toWorld(view.current, rect, next.clientX, next.clientY);
        if (!isBoxDrag(a, b)) return;
        onBox(nodesInBox(scene.current, a, b), additive);
        suppressClick();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
    },
    [frame, view, scene, onBox],
  );
  return { box, start };
}

function suppressClick(): void {
  const block = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", block, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", block, { capture: true }), 0);
}
