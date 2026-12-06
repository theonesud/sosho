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

interface Drag {
  readonly node: string;
  readonly port: string;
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

function inputUnder(clientX: number, clientY: number): AnchorRef | null {
  const element = document.elementFromPoint(clientX, clientY);
  const dot = element?.closest("[data-dot='in']");
  if (!(dot instanceof HTMLElement) || dot.closest("[data-readonly]")) return null;
  const { node, port } = dot.dataset;
  return node !== undefined && port !== undefined ? { node, port } : null;
}

export function useWireDrag({ frame, view, scene, interactions, edgeScroll, onScroll }: Options) {
  const [drag, setDrag] = useState<Drag | null>(null);
  const start = useCallback(
    (nodeId: string, port: string, event: ReactPointerEvent) => {
      if (event.button !== 0 || interactions.current === null) return;
      event.stopPropagation();
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      const box = frame.current;
      if (!box) return;
      const place = (clientX: number, clientY: number) =>
        toWorld(view.current, box.getBoundingClientRect(), clientX, clientY);
      setDrag({ node: nodeId, port, at: place(event.clientX, event.clientY) });
      let pointer = { x: event.clientX, y: event.clientY };
      const show = () => setDrag({ node: nodeId, port, at: place(pointer.x, pointer.y) });
      const queue = frameQueue(show);
      const origin = pointer;
      let stopScroll = () => {};
      let scrolling = false;
      const beginScroll = () =>
        edgeScroll(
          () => pointer,
          () => {
            onScroll();
            queue.cancel();
            show();
          },
        );
      const move = (next: PointerEvent) => {
        pointer = { x: next.clientX, y: next.clientY };
        if (!scrolling && panStarted(pointer.x - origin.x, pointer.y - origin.y)) {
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
        setDrag(null);
      };
      const end = (next: PointerEvent) => {
        stop();
        const at = place(next.clientX, next.clientY);
        const target =
          dropTarget(scene.current, at, DROP_RADIUS / view.current.k) ??
          inputUnder(next.clientX, next.clientY);
        if (target) interactions.current?.onConnect({ node: nodeId, port }, target);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
    },
    [frame, view, scene, interactions, edgeScroll, onScroll],
  );

  const from = drag
    ? (scene.current.anchors.find(
        (anchor) => anchor.side === "out" && anchor.node === drag.node && anchor.port === drag.port,
      )?.point ?? null)
    : null;
  const draft: Draft | null = drag && from ? { from, at: drag.at } : null;
  return { dragging: drag !== null, draft, start };
}
