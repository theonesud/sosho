import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
} from "react";
import type { Selection } from "../state/editor";
import { IconTip } from "../ui/primitives";
import type { CanvasLayout } from "./layout";

export interface Viewport {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

export interface Size {
  readonly width: number;
  readonly height: number;
}

export interface Rect extends Size {
  readonly x: number;
  readonly y: number;
}

export const MIN_ZOOM = 0.1;
export const MAX_ZOOM = 2.5;
const FIT_MAX_ZOOM = 1;

export function clampZoom(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

export function zoomAt(view: Viewport, factor: number, cx: number, cy: number): Viewport {
  const k = clampZoom(view.k * factor);
  const ratio = k / view.k;
  return { k, x: cx - (cx - view.x) * ratio, y: cy - (cy - view.y) * ratio };
}

export function centerOnRect(rect: Rect, frame: Size, k: number): Viewport {
  return {
    k,
    x: frame.width / 2 - (rect.x + rect.width / 2) * k,
    y: frame.height / 2 - (rect.y + rect.height / 2) * k,
  };
}

export const TOP_MARGIN = 72;

export function revealRect(rect: Rect, frame: Size, k: number): Viewport {
  const centered = centerOnRect(rect, frame, k);
  if (rect.height * k + 2 * TOP_MARGIN <= frame.height) return centered;
  return { ...centered, y: TOP_MARGIN - rect.y * k };
}

export function holdTop(view: Viewport, from: Rect, to: Rect): Viewport {
  const dx = from.x + from.width / 2 - (to.x + to.width / 2);
  return { k: view.k, x: view.x + dx * view.k, y: view.y + (from.y - to.y) * view.k };
}

export function fitViewport(content: Size, frame: Size): Viewport {
  if (content.width <= 0 || content.height <= 0) return { x: 0, y: 0, k: 1 };
  const k = clampZoom(
    Math.min(frame.width / content.width, frame.height / content.height, FIT_MAX_ZOOM),
  );
  return centerOnRect({ x: 0, y: 0, ...content }, frame, k);
}

export function viewTransform(view: Viewport): string {
  return `translate(${view.x}px, ${view.y}px) scale(${view.k})`;
}

const DRAG_THRESHOLD = 4;
const LINE_PX = 16;
const WHEEL_RATE = 0.0015;
export const NO_PAN = "input, textarea, select, button, a, [contenteditable], [data-no-pan]";

function readView(world: HTMLElement): Viewport {
  const matrix = new DOMMatrixReadOnly(getComputedStyle(world).transform);
  return { x: matrix.e, y: matrix.f, k: matrix.a };
}

function setView(world: HTMLElement, view: Viewport, animate: boolean): void {
  if (animate) world.setAttribute("data-tween", "");
  else world.removeAttribute("data-tween");
  world.style.transform = viewTransform(view);
}

function freeze(world: HTMLElement): Viewport {
  const view = readView(world);
  setView(world, view, false);
  return view;
}

function isInsideScroller(start: Element, stop: Element | null): boolean {
  for (let el: Element | null = start; el && el !== stop; el = el.parentElement) {
    if (el.scrollHeight > el.clientHeight && /auto|scroll/.test(getComputedStyle(el).overflowY)) {
      return true;
    }
  }
  return false;
}

function useWheelZoom(
  frame: RefObject<HTMLDivElement | null>,
  world: RefObject<HTMLDivElement | null>,
): void {
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    function onWheel(event: WheelEvent) {
      const target = world.current;
      if (!target || !(event.target instanceof Element)) return;
      const onCard = event.target.closest(".cv-node-body") !== null;
      if (!onCard && event.target.closest("[data-no-pan]")) return;
      if (onCard && !event.ctrlKey && isInsideScroller(event.target, element)) return;
      event.preventDefault();
      if (onCard && !event.ctrlKey) {
        const lines = event.deltaMode === 1 ? LINE_PX : 1;
        const view = freeze(target);
        setView(target, { ...view, y: view.y - event.deltaY * lines }, false);
        return;
      }
      const rect = element?.getBoundingClientRect();
      if (!rect) return;
      const factor = Math.exp(-event.deltaY * WHEEL_RATE);
      const next = zoomAt(
        freeze(target),
        factor,
        event.clientX - rect.left,
        event.clientY - rect.top,
      );
      setView(target, next, false);
    }
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [frame, world]);
}

function startPan(
  target: HTMLElement,
  event: ReactPointerEvent,
  dragged: { current: boolean },
): void {
  const origin = freeze(target);
  const startX = event.clientX;
  const startY = event.clientY;
  function onMove(move: PointerEvent) {
    const dx = move.clientX - startX;
    const dy = move.clientY - startY;
    if (!dragged.current && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
    dragged.current = true;
    setView(target, { ...origin, x: origin.x + dx, y: origin.y + dy }, false);
  }
  function onUp() {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", onUp);
    setTimeout(() => {
      dragged.current = false;
    }, 0);
  }
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", onUp);
}

export function useCamera(
  frame: RefObject<HTMLDivElement | null>,
  world: RefObject<HTMLDivElement | null>,
) {
  const dragged = useRef(false);

  const moveTo = useCallback(
    (view: Viewport, animate: boolean) => {
      if (world.current) setView(world.current, view, animate);
    },
    [world],
  );

  useWheelZoom(frame, world);

  const onPointerDown = useCallback(
    (event: ReactPointerEvent) => {
      const target = world.current;
      if (event.button !== 0 || !target) return;
      if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) return;
      if (event.target instanceof Element && event.target.closest(NO_PAN)) return;
      dragged.current = false;
      startPan(target, event, dragged);
    },
    [world],
  );

  const getView = useCallback(
    (): Viewport | null => (world.current ? readView(world.current) : null),
    [world],
  );

  const wasDragged = useCallback(() => dragged.current, []);
  return { moveTo, getView, onPointerDown, wasDragged };
}

interface FollowOptions {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly world: RefObject<HTMLDivElement | null>;
  readonly layout: CanvasLayout;
  readonly version: number;
  readonly expandedId: string | null;
  readonly moveTo: (view: Viewport, animate: boolean) => void;
  readonly getView: () => Viewport | null;
}

export function frameSize(frame: RefObject<HTMLDivElement | null>): Size | null {
  const element = frame.current;
  if (!element || element.clientWidth === 0) return null;
  return { width: element.clientWidth, height: element.clientHeight };
}

function sameRect(a: Rect | undefined, b: Rect | undefined): boolean {
  if (!a || !b) return a === b;
  return a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;
}

export function useCameraFollow({
  frame,
  world,
  layout,
  version,
  expandedId,
  moveTo,
  getView,
}: FollowOptions): void {
  const fitted = useRef(false);
  const stamp = useRef(0);
  const awaiting = useRef(false);
  const followed = useRef<Rect | undefined>(undefined);
  const latest = useRef({ layout, expandedId, version });
  latest.current = { layout, expandedId, version };

  // biome-ignore lint/correctness/useExhaustiveDependencies: the stamp must change only when the expanded node changes
  useLayoutEffect(() => {
    stamp.current = latest.current.version;
    awaiting.current = true;
    followed.current = undefined;
  }, [expandedId]);

  useEffect(() => {
    const size = frameSize(frame);
    if (!size || version === 0) return;
    const rect = expandedId === null ? undefined : layout.rects.get(expandedId);
    if (!fitted.current) {
      fitted.current = true;
      awaiting.current = false;
      moveTo(fitViewport(layout, size), false);
      requestAnimationFrame(() => world.current?.setAttribute("data-ready", ""));
      return;
    }
    if (awaiting.current) {
      if (version <= stamp.current) return;
      awaiting.current = false;
      followed.current = rect;
      moveTo(rect ? revealRect(rect, size, 1) : fitViewport(layout, size), true);
      return;
    }
    if (rect && !sameRect(rect, followed.current)) {
      const previous = followed.current;
      const view = getView();
      followed.current = rect;
      if (previous && view) moveTo(holdTop(view, previous, rect), true);
    }
  }, [frame, world, layout, version, expandedId, moveTo, getView]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const observer = new ResizeObserver(() => {
      const size = frameSize(frame);
      if (!size || !fitted.current || latest.current.expandedId !== null) return;
      moveTo(fitViewport(latest.current.layout, size), false);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [frame, moveTo]);
}

const ZOOM_STEP = 1.25;

interface ZoomOptions {
  readonly frame: RefObject<HTMLDivElement | null>;
  readonly layout: CanvasLayout;
  readonly getView: () => Viewport | null;
  readonly moveTo: (view: Viewport, animate: boolean) => void;
}

export function useZoomControls({ frame, layout, getView, moveTo }: ZoomOptions) {
  const zoomBy = useCallback(
    (factor: number) => {
      const size = frameSize(frame);
      const view = getView();
      if (size && view) moveTo(zoomAt(view, factor, size.width / 2, size.height / 2), true);
    },
    [frame, getView, moveTo],
  );
  const fit = useCallback(() => {
    const size = frameSize(frame);
    if (size) moveTo(fitViewport(layout, size), true);
  }, [frame, layout, moveTo]);
  return {
    zoomIn: useCallback(() => zoomBy(ZOOM_STEP), [zoomBy]),
    zoomOut: useCallback(() => zoomBy(1 / ZOOM_STEP), [zoomBy]),
    fit,
  };
}

export function useEscapeToDeselect(
  selection: Selection,
  onSelect: (selection: Selection) => void,
): void {
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.code === "Escape" && !event.defaultPrevented && selection.kind !== null) {
        onSelect({ kind: null });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selection.kind, onSelect]);
}

interface ZoomControlsProps {
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onFit: () => void;
}

export function ZoomControls({ onZoomIn, onZoomOut, onFit }: ZoomControlsProps) {
  return (
    <div className="cv-zoom" role="toolbar" aria-label="Zoom" data-no-pan>
      <IconTip icon="plus" label="Zoom in" side="top" onClick={onZoomIn} />
      <IconTip icon="minus" label="Zoom out" side="top" onClick={onZoomOut} />
      <IconTip icon="fit" label="Fit graph" side="top" onClick={onFit} />
    </div>
  );
}
