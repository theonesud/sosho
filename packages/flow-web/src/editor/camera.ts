import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { GraphLayout, Point, Rect } from "../layout/layout";

export interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;
const FIT_MAX_ZOOM = 1;
const ZOOM_STEP = 1.25;
const PAN_THRESHOLD = 4;
const PANEL_INSET = 380;

function clamp(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

export function fitView(
  content: { readonly width: number; readonly height: number },
  frame: { readonly width: number; readonly height: number },
): View {
  if (content.width <= 0 || content.height <= 0) return { x: 0, y: 0, k: 1 };
  const k = clamp(
    Math.min(frame.width / content.width, frame.height / content.height, FIT_MAX_ZOOM),
  );
  return {
    k,
    x: (frame.width - content.width * k) / 2,
    y: (frame.height - content.height * k) / 2,
  };
}

export function zoomAt(view: View, factor: number, at: Point): View {
  const k = clamp(view.k * factor);
  const ratio = k / view.k;
  return { k, x: at.x - (at.x - view.x) * ratio, y: at.y - (at.y - view.y) * ratio };
}

export function anchorView(view: View, before: Rect, after: Rect): View {
  return {
    k: view.k,
    x: view.x + (before.x - after.x) * view.k,
    y: view.y + (before.y - after.y) * view.k,
  };
}

export function toWorld(view: View, frame: DOMRect, clientX: number, clientY: number): Point {
  return {
    x: (clientX - frame.left - view.x) / view.k,
    y: (clientY - frame.top - view.y) / view.k,
  };
}

export interface Camera {
  readonly view: View;
  readonly tween: boolean;
  readonly onPointerDown: (event: ReactPointerEvent) => void;
  readonly fit: () => void;
  readonly pin: (path: string) => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
}

function frameSize(frame: RefObject<HTMLDivElement | null>, panelOpen: boolean) {
  const element = frame.current;
  if (!element) return null;
  const width = element.clientWidth - (panelOpen ? PANEL_INSET : 0);
  return { width: Math.max(width, 200), height: element.clientHeight };
}

export function useCamera(
  frame: RefObject<HTMLDivElement | null>,
  layout: GraphLayout,
  panelOpen: boolean,
): Camera {
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [tween, setTween] = useState(false);
  const moved = useRef(false);
  const fitted = useRef(false);
  const latest = useRef({ view, layout, panelOpen });
  latest.current = { view, layout, panelOpen };
  const pinned = useRef<{ path: string; rect: Rect } | null>(null);
  const pin = useCallback((path: string) => {
    const rect = latest.current.layout.nodes.get(path)?.rect;
    pinned.current = rect ? { path, rect } : null;
  }, []);

  const fit = useCallback(() => {
    const size = frameSize(frame, latest.current.panelOpen);
    if (!size) return;
    moved.current = false;
    setTween(true);
    setView(fitView(latest.current.layout, size));
  }, [frame]);

  useLayoutEffect(() => {
    const size = frameSize(frame, panelOpen);
    if (!size || layout.nodes.size === 0) return;
    const anchor = pinned.current;
    pinned.current = null;
    const after = anchor ? layout.nodes.get(anchor.path)?.rect : undefined;
    if (anchor && after && fitted.current) {
      moved.current = true;
      setTween(false);
      setView((current) => anchorView(current, anchor.rect, after));
    } else if (!fitted.current) {
      fitted.current = true;
      setTween(false);
      setView(fitView(layout, size));
    } else if (!moved.current) {
      setTween(false);
      setView(fitView(layout, size));
    }
  }, [frame, layout, panelOpen]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      moved.current = true;
      setTween(false);
      setView((current) => zoomAt(current, Math.exp(-event.deltaY * 0.0015), at));
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [frame]);

  const onPointerDown = useCallback((event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    const origin = latest.current.view;
    const startX = event.clientX;
    const startY = event.clientY;
    let active = false;
    const move = (next: PointerEvent) => {
      const dx = next.clientX - startX;
      const dy = next.clientY - startY;
      if (!active && Math.hypot(dx, dy) < PAN_THRESHOLD) return;
      active = true;
      moved.current = true;
      setTween(false);
      setView({ ...origin, x: origin.x + dx, y: origin.y + dy });
    };
    const end = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
  }, []);

  const zoomBy = useCallback(
    (factor: number) => {
      const size = frameSize(frame, false);
      if (!size) return;
      moved.current = true;
      setTween(true);
      setView((current) => zoomAt(current, factor, { x: size.width / 2, y: size.height / 2 }));
    },
    [frame],
  );
  return {
    view,
    tween,
    onPointerDown,
    fit,
    pin,
    zoomIn: () => zoomBy(ZOOM_STEP),
    zoomOut: () => zoomBy(1 / ZOOM_STEP),
  };
}
