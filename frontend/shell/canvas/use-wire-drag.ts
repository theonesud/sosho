import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useState,
} from "react";
import { DROP_RADIUS, dropTarget } from "./anchors";
import { type EdgeScroll, frameQueue, panStarted, toWorld, type View } from "./camera";
import type { Draft } from "./edge-layer";
import type { AnchorRef, CanvasInteractions, Scene } from "./scene";
import { swallowNextClick } from "./use-node-drag";

interface Drag {
  readonly node: string;
  readonly port: string;
  readonly hidden: string | null;
  readonly at: { readonly x: number; readonly y: number };
}

interface Options {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly view: RefObject<View>;
  readonly scene: RefObject<Scene>;
  readonly interactions: RefObject<CanvasInteractions | null>;
  readonly edgeScroll: EdgeScroll;
  readonly onScroll: () => void;
}

interface Reconnect {
  readonly id: string;
  readonly to: AnchorRef;
}

function dotRef(element: Element | null, side: "in" | "out"): AnchorRef | null {
  const dot = element?.closest(`[data-dot='${side}']`);
  if (!(dot instanceof HTMLElement) || dot.closest("[data-readonly]")) return null;
  const { node, port } = dot.dataset;
  return node !== undefined && port !== undefined ? { node, port } : null;
}

function inputUnder(clientX: number, clientY: number): AnchorRef | null {
  return dotRef(document.elementFromPoint(clientX, clientY), "in");
}

function sameRef(a: AnchorRef, b: AnchorRef): boolean {
  return a.node === b.node && a.port === b.port;
}

export function useWireDrag({ frame, view, scene, interactions, edgeScroll, onScroll }: Options) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const run = useCallback(
    (source: AnchorRef, event: ReactPointerEvent, reconnect: Reconnect | null) => {
      const box = frame.current;
      if (!box) return;
      const hidden = reconnect?.id ?? null;
      const place = (clientX: number, clientY: number) =>
        toWorld(view.current, box.getBoundingClientRect(), clientX, clientY);
      let pointer = { x: event.clientX, y: event.clientY };
      const origin = pointer;
      let active = reconnect === null;
      const show = () => setDrag({ ...source, hidden, at: place(pointer.x, pointer.y) });
      const queue = frameQueue(show);
      let stopScroll = () => {};
      const beginScroll = () =>
        edgeScroll(
          () => pointer,
          () => {
            onScroll();
            queue.cancel();
            show();
          },
        );
      if (active) show();
      let scrolling = false;
      const move = (next: PointerEvent) => {
        pointer = { x: next.clientX, y: next.clientY };
        const far = panStarted(pointer.x - origin.x, pointer.y - origin.y);
        if (!active && far) {
          active = true;
          window.getSelection()?.removeAllRanges();
        }
        if (!active) return;
        if (!scrolling && far) {
          scrolling = true;
          stopScroll = beginScroll();
        }
        queue.push(pointer);
      };
      const stop = () => {
        queue.cancel();
        stopScroll();
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", stop);
        window.removeEventListener("keydown", onEscape, true);
        setDrag(null);
      };
      const onEscape = (pressed: KeyboardEvent) => {
        if (pressed.key !== "Escape") return;
        pressed.stopPropagation();
        const wasActive = active;
        stop();
        if (wasActive) swallowNextClick();
      };
      const end = (next: PointerEvent) => {
        const wasActive = active;
        stop();
        if (!wasActive) return;
        const at = place(next.clientX, next.clientY);
        const target =
          dropTarget(scene.current, at, DROP_RADIUS / view.current.k) ??
          inputUnder(next.clientX, next.clientY);
        if (reconnect === null) {
          if (target) interactions.current?.onConnect(source, target);
          return;
        }
        swallowNextClick();
        if (target && sameRef(target, reconnect.to)) return;
        interactions.current?.onReconnect(source, reconnect.to, target);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
      window.addEventListener("keydown", onEscape, true);
    },
    [frame, view, scene, interactions, edgeScroll, onScroll],
  );
  const start = useCallback(
    (nodeId: string, port: string, event: ReactPointerEvent) => {
      if (event.button !== 0 || interactions.current === null) return;
      event.stopPropagation();
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      run({ node: nodeId, port }, event, null);
    },
    [interactions, run],
  );
  const grab = useCallback(
    (event: ReactPointerEvent) => {
      if (event.button !== 0 || interactions.current === null) return;
      const target = event.target instanceof Element ? event.target : null;
      const input = dotRef(target, "in");
      const found = input ? interactions.current.wireInto(input) : null;
      if (input && found) run(found.from, event, { id: found.id, to: input });
    },
    [interactions, run],
  );

  const from = drag
    ? (scene.current.anchors.find(
        (anchor) => anchor.side === "out" && anchor.node === drag.node && anchor.port === drag.port,
      )?.point ?? null)
    : null;
  const draft: Draft | null = drag && from ? { from, at: drag.at } : null;
  return {
    dragging: drag !== null,
    draft,
    hidden: drag?.hidden ?? null,
    start,
    grab,
  };
}
