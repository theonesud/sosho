import { type PointerEvent as ReactPointerEvent, type RefObject, useCallback } from "react";
import { type EdgeScroll, frameQueue, panStarted, toWorld, type View } from "./camera";
import type { Point, Scene } from "./scene";

export interface MoveNodes {
  readonly begin: () => void;
  readonly move: (origins: ReadonlyMap<string, Point>, delta: Point) => void;
  readonly commit: () => void;
  readonly cancel: () => void;
}

interface Options {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly view: RefObject<View>;
  readonly scene: RefObject<Scene>;
  readonly move: RefObject<MoveNodes | null>;
  readonly selected: RefObject<readonly string[]>;
  readonly edgeScroll: EdgeScroll;
  readonly onBegin: () => void;
}

const CONTROLS =
  "button, a, input, textarea, select, [role='button'], [role='menuitem'], [data-dot], [data-no-pan], [contenteditable='true']";

export function swallowNextClick() {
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

export function dragGroup(
  scene: Scene,
  path: string,
  selected: readonly string[],
): ReadonlyMap<string, Point> {
  const paths = selected.includes(path) ? selected : [path];
  const origins = new Map<string, Point>();
  for (const id of paths) {
    const rect = scene.nodes.get(id)?.rect;
    if (rect) origins.set(id, { x: rect.x, y: rect.y });
  }
  return origins;
}

function cardsOf(frame: HTMLElement | null, paths: Iterable<string>): HTMLElement[] {
  if (!frame) return [];
  const wanted = new Set(paths);
  return [...frame.querySelectorAll<HTMLElement>("[data-node-card]")].filter((card) =>
    wanted.has(card.dataset.path ?? ""),
  );
}

export function useNodeDrag({ frame, view, scene, move, selected, edgeScroll, onBegin }: Options) {
  return useCallback(
    (event: ReactPointerEvent, card: HTMLElement) => {
      const path = card.dataset.path;
      const box = frame.current;
      if (path === undefined || !box || move.current === null) return;
      const origins = dragGroup(scene.current, path, selected.current);
      if (!origins.has(path)) return;
      const place = (at: Point) => toWorld(view.current, box.getBoundingClientRect(), at.x, at.y);
      const startAt = { x: event.clientX, y: event.clientY };
      const startWorld = place(startAt);
      let pointer = startAt;
      let active = false;
      let stopScroll = () => {};
      const apply = () => {
        const now = place(pointer);
        move.current?.move(origins, { x: now.x - startWorld.x, y: now.y - startWorld.y });
      };
      const queue = frameQueue(apply);
      const onMove = (next: PointerEvent) => {
        pointer = { x: next.clientX, y: next.clientY };
        const dx = pointer.x - startAt.x;
        const dy = pointer.y - startAt.y;
        if (!active && !panStarted(dx, dy)) return;
        if (!active) {
          active = true;
          window.getSelection()?.removeAllRanges();
          for (const lifted of cardsOf(box, origins.keys())) lifted.dataset.lifted = "";
          box.setAttribute("data-moving", "");
          onBegin();
          move.current?.begin();
          stopScroll = edgeScroll(
            () => pointer,
            () => {
              queue.cancel();
              apply();
            },
          );
        }
        queue.push(pointer);
      };
      const finish = (outcome: "commit" | "cancel") => {
        queue.flush();
        stopScroll();
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", abort);
        window.removeEventListener("keydown", onKey, true);
        for (const lifted of cardsOf(box, origins.keys())) delete lifted.dataset.lifted;
        box.removeAttribute("data-moving");
        if (active) move.current?.[outcome]();
      };
      const end = () => {
        finish("commit");
        if (active) swallowNextClick();
      };
      const abort = () => finish("cancel");
      const onKey = (press: KeyboardEvent) => {
        if (press.key !== "Escape" || !active) return;
        press.stopPropagation();
        queue.cancel();
        finish("cancel");
        swallowNextClick();
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", abort);
      window.addEventListener("keydown", onKey, true);
    },
    [frame, view, scene, move, selected, edgeScroll, onBegin],
  );
}
