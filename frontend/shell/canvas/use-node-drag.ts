import { type PointerEvent as ReactPointerEvent, type RefObject, useCallback } from "react";
import { frameQueue, panStarted, type View } from "./camera";
import type { Point, Scene } from "./scene";

export type MoveNode = (path: string, at: Point) => void;

interface Options {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly view: RefObject<View>;
  readonly scene: RefObject<Scene>;
  readonly move: RefObject<MoveNode | null>;
  readonly onBegin: () => void;
}

const CONTROLS =
  "button, a, input, textarea, select, [role='button'], [role='menuitem'], [data-dot], [data-no-pan], [contenteditable='true']";

function swallowNextClick() {
  const swallow = (event: Event) => event.stopPropagation();
  window.addEventListener("click", swallow, { capture: true, once: true });
  setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 0);
}

export function dragTarget(target: EventTarget | null): HTMLElement | null {
  if (!(target instanceof Element)) return null;
  const control = target.closest(CONTROLS);
  if (control && !control.hasAttribute("data-drag-ok")) return null;
  const card = target.closest("[data-node-card]");
  return card instanceof HTMLElement ? card : null;
}

export function useNodeDrag({ frame, view, scene, move, onBegin }: Options) {
  return useCallback(
    (event: ReactPointerEvent, card: HTMLElement) => {
      const path = card.dataset.path;
      const origin = path === undefined ? undefined : scene.current.nodes.get(path)?.rect;
      if (path === undefined || !origin || move.current === null) return;
      const startX = event.clientX;
      const startY = event.clientY;
      const k = view.current.k;
      let active = false;
      const queue = frameQueue((at: Point) => move.current?.(path, at));
      const onMove = (next: PointerEvent) => {
        const dx = next.clientX - startX;
        const dy = next.clientY - startY;
        if (!active && !panStarted(dx, dy)) return;
        if (!active) {
          active = true;
          window.getSelection()?.removeAllRanges();
          card.dataset.lifted = "";
          frame.current?.setAttribute("data-moving", "");
          onBegin();
        }
        queue.push({ x: origin.x + dx / k, y: origin.y + dy / k });
      };
      const stop = () => {
        queue.flush();
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", stop);
        delete card.dataset.lifted;
        frame.current?.removeAttribute("data-moving");
      };
      const end = () => {
        stop();
        if (active) swallowNextClick();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
    },
    [frame, view, scene, move, onBegin],
  );
}
