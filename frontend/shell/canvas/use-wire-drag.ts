import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useState,
} from "react";
import { DROP_RADIUS } from "./anchors";
import { type EdgeScroll, frameQueue, panStarted, toWorld, type View } from "./camera";
import type { Draft } from "./edge-layer";
import {
  type AnchorRef,
  type CanvasInteractions,
  NEW_INPUT,
  type Point,
  type Scene,
  type TargetCheck,
} from "./scene";
import { swallowNextClick } from "./use-node-drag";

interface Drag {
  readonly node: string;
  readonly port: string;
  readonly hidden: string | null;
  readonly replaces: string | null;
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

function cardRef(element: Element | null): AnchorRef | null {
  const card = element?.closest("[data-drop]");
  if (!(card instanceof HTMLElement) || card.closest("[data-readonly]")) return null;
  const { path } = card.dataset;
  return path === undefined ? null : { node: path, port: NEW_INPUT };
}

function cardUnder(clientX: number, clientY: number): AnchorRef | null {
  return cardRef(document.elementFromPoint(clientX, clientY));
}

type Checks = ReadonlyMap<string, TargetCheck>;

const refKey = (ref: AnchorRef) => `${ref.node}\u0000${ref.port}`;

function checksFor(
  box: HTMLElement,
  scene: Scene,
  interactions: CanvasInteractions,
  source: AnchorRef,
  ignore: string | null,
): Checks {
  const checks = new Map<string, TargetCheck>();
  for (const card of box.querySelectorAll("[data-drop]")) {
    const ref = cardRef(card);
    if (ref) checks.set(refKey(ref), interactions.classify(source, ref, ignore));
  }
  for (const anchor of scene.anchors) {
    if (anchor.side !== "in") continue;
    const ref = { node: anchor.node, port: anchor.port };
    checks.set(refKey(ref), interactions.classify(source, ref, ignore));
  }
  return checks;
}

function snapTo(scene: Scene, checks: Checks, at: Point, radius: number) {
  let best: { readonly ref: AnchorRef; readonly point: Point } | null = null;
  let bestDistance = radius;
  for (const anchor of scene.anchors) {
    const ref = { node: anchor.node, port: anchor.port };
    if (anchor.side !== "in" || checks.get(refKey(ref))?.valid !== true) continue;
    const distance = Math.hypot(anchor.point.x - at.x, anchor.point.y - at.y);
    if (distance <= bestDistance) {
      best = { ref, point: anchor.point };
      bestDistance = distance;
    }
  }
  return best;
}

function markDots(box: HTMLElement, checks: Checks, snap: AnchorRef | null) {
  for (const card of box.querySelectorAll<HTMLElement>("[data-drop]")) {
    const ref = cardRef(card);
    const check = ref ? checks.get(refKey(ref)) : undefined;
    if (!ref || check === undefined) delete card.dataset.target;
    else if (!check.valid) card.dataset.target = "invalid";
    else card.dataset.target = snap && refKey(snap) === refKey(ref) ? "snap" : "valid";
  }
  for (const dot of box.querySelectorAll<HTMLElement>("[data-dot='in']")) {
    const { node, port } = dot.dataset;
    if (node === undefined || port === undefined) continue;
    const key = refKey({ node, port });
    const check = checks.get(key);
    if (check === undefined) delete dot.dataset.target;
    else if (!check.valid) dot.dataset.target = "invalid";
    else dot.dataset.target = snap && refKey(snap) === key ? "snap" : "valid";
  }
}

function clearDots(box: HTMLElement) {
  for (const dot of box.querySelectorAll<HTMLElement>("[data-target]")) delete dot.dataset.target;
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
      let checks: Checks = new Map();
      const radius = () => DROP_RADIUS / view.current.k;
      const resolve = (clientX: number, clientY: number) => {
        const at = place(clientX, clientY);
        const snap = snapTo(scene.current, checks, at, radius());
        if (snap) return snap;
        const under = inputUnder(clientX, clientY);
        const check = under ? checks.get(refKey(under)) : undefined;
        if (under && check?.valid) return { ref: under, point: at };
        const card = cardUnder(clientX, clientY);
        return card && checks.get(refKey(card))?.valid ? { ref: card, point: at } : null;
      };
      const show = () => {
        const found = resolve(pointer.x, pointer.y);
        const check = found ? checks.get(refKey(found.ref)) : undefined;
        markDots(box, checks, found?.ref ?? null);
        setDrag({
          ...source,
          hidden,
          replaces: check?.valid ? check.replaces : null,
          at: found?.point ?? place(pointer.x, pointer.y),
        });
      };
      const prepare = () => {
        const current = interactions.current;
        if (current) checks = checksFor(box, scene.current, current, source, hidden);
      };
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
      if (active) {
        prepare();
        show();
      }
      let scrolling = false;
      const move = (next: PointerEvent) => {
        pointer = { x: next.clientX, y: next.clientY };
        const far = panStarted(pointer.x - origin.x, pointer.y - origin.y);
        if (!active && far) {
          active = true;
          window.getSelection()?.removeAllRanges();
          prepare();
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
        clearDots(box);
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
        const target = resolve(next.clientX, next.clientY)?.ref ?? null;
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
    replaced: drag?.replaces ?? null,
    start,
    grab,
  };
}
