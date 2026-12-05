import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { GraphLayout, Point } from "../layout/layout";
import { toWorld, type View } from "./camera";

export interface ScreenBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export function nodesInBox(layout: GraphLayout, from: Point, to: Point): readonly string[] {
  const left = Math.min(from.x, to.x);
  const right = Math.max(from.x, to.x);
  const top = Math.min(from.y, to.y);
  const bottom = Math.max(from.y, to.y);
  return layout.order
    .filter((place) => place.depth === 0)
    .filter((place) => {
      const rect = layout.nodes.get(place.path)?.rect;
      if (!rect) return false;
      return (
        rect.x < right &&
        rect.x + rect.width > left &&
        rect.y < bottom &&
        rect.y + rect.height > top
      );
    })
    .map((place) => place.path);
}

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
  readonly layout: RefObject<GraphLayout>;
  readonly onBox: (ids: readonly string[], additive: boolean) => void;
}

export function useBoxSelect({ frame, view, layout, onBox }: Options) {
  const [box, setBox] = useState<ScreenBox | null>(null);
  const start = useCallback(
    (event: { clientX: number; clientY: number; shiftKey: boolean }) => {
      const element = frame.current;
      if (!element) return;
      const rect = element.getBoundingClientRect();
      const origin = { x: event.clientX, y: event.clientY };
      const additive = event.shiftKey;
      const shape = (x: number, y: number): ScreenBox => ({
        x: Math.min(origin.x, x) - rect.left,
        y: Math.min(origin.y, y) - rect.top,
        width: Math.abs(origin.x - x),
        height: Math.abs(origin.y - y),
      });
      const move = (next: PointerEvent) => setBox(shape(next.clientX, next.clientY));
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
        if (Math.abs(a.x - b.x) + Math.abs(a.y - b.y) < 4) return;
        onBox(nodesInBox(layout.current, a, b), additive);
        suppressClick();
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
    },
    [frame, view, layout, onBox],
  );
  return { box, start };
}

function suppressClick(): void {
  const block = (event: MouseEvent) => event.stopPropagation();
  window.addEventListener("click", block, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", block, { capture: true }), 0);
}
