import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Point, Rect, Scene } from "./scene";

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

export interface FitInset {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export const CANVAS_FIT_INSET: FitInset = { top: 76, bottom: 56, left: 24, right: 24 };
const ZERO_INSET: FitInset = { top: 0, bottom: 0, left: 0, right: 0 };

function clamp(k: number): number {
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, k));
}

export function fitView(
  content: { readonly width: number; readonly height: number },
  frame: { readonly width: number; readonly height: number },
  inset: FitInset = ZERO_INSET,
): View {
  if (content.width <= 0 || content.height <= 0) return { x: 0, y: 0, k: 1 };
  const availW = Math.max(frame.width - inset.left - inset.right, 100);
  const availH = Math.max(frame.height - inset.top - inset.bottom, 100);
  const k = clamp(Math.min(availW / content.width, availH / content.height, FIT_MAX_ZOOM));
  return {
    k,
    x: inset.left + (availW - content.width * k) / 2,
    y: inset.top + (availH - content.height * k) / 2,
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

export function toWorld(
  view: View,
  frame: { readonly left: number; readonly top: number },
  clientX: number,
  clientY: number,
): Point {
  return {
    x: (clientX - frame.left - view.x) / view.k,
    y: (clientY - frame.top - view.y) / view.k,
  };
}

export const ZOOM_IN = ZOOM_STEP;
export const ZOOM_OUT = 1 / ZOOM_STEP;

export const wheelFactor = (deltaY: number): number => Math.exp(-deltaY * 0.0015);

export function panView(origin: View, dx: number, dy: number): View {
  return { ...origin, x: origin.x + dx, y: origin.y + dy };
}

export const panStarted = (dx: number, dy: number): boolean => Math.hypot(dx, dy) >= PAN_THRESHOLD;

export function frameDims(clientWidth: number, clientHeight: number, panelOpen: boolean) {
  const width = clientWidth - (panelOpen ? PANEL_INSET : 0);
  return { width: Math.max(width, 200), height: clientHeight };
}

export type LayoutMove = "anchor" | "fit-first" | "refit" | "keep";

export function layoutMove(state: {
  readonly anchored: boolean;
  readonly fitted: boolean;
  readonly moved: boolean;
}): LayoutMove {
  if (state.anchored && state.fitted) return "anchor";
  if (!state.fitted) return "fit-first";
  return state.moved ? "keep" : "refit";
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
  return frameDims(element.clientWidth, element.clientHeight, panelOpen);
}

export function useCamera(
  frame: RefObject<HTMLDivElement | null>,
  scene: Scene,
  panelOpen: boolean,
): Camera {
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [tween, setTween] = useState(false);
  const moved = useRef(false);
  const fitted = useRef(false);
  const latest = useRef({ view, scene, panelOpen });
  latest.current = { view, scene, panelOpen };
  const pinned = useRef<{ path: string; rect: Rect } | null>(null);
  const pin = useCallback((path: string) => {
    const rect = latest.current.scene.nodes.get(path)?.rect;
    pinned.current = rect ? { path, rect } : null;
  }, []);

  const fit = useCallback(() => {
    const size = frameSize(frame, latest.current.panelOpen);
    if (!size) return;
    moved.current = false;
    setTween(true);
    setView(fitView(latest.current.scene.size, size, CANVAS_FIT_INSET));
  }, [frame]);

  useLayoutEffect(() => {
    const size = frameSize(frame, panelOpen);
    if (!size || scene.nodes.size === 0) return;
    const anchor = pinned.current;
    pinned.current = null;
    const after = anchor ? scene.nodes.get(anchor.path)?.rect : undefined;
    const move = layoutMove({
      anchored: anchor !== null && after !== undefined,
      fitted: fitted.current,
      moved: moved.current,
    });
    if (move === "anchor" && anchor && after) {
      moved.current = true;
      setTween(false);
      setView((current) => anchorView(current, anchor.rect, after));
    } else if (move === "fit-first") {
      fitted.current = true;
      setTween(false);
      setView(fitView(scene.size, size, CANVAS_FIT_INSET));
    } else if (move === "refit") {
      setTween(false);
      setView(fitView(scene.size, size, CANVAS_FIT_INSET));
    }
  }, [frame, scene, panelOpen]);

  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      moved.current = true;
      setTween(false);
      setView((current) => zoomAt(current, wheelFactor(event.deltaY), at));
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
      if (!active && !panStarted(dx, dy)) return;
      active = true;
      moved.current = true;
      setTween(false);
      setView(panView(origin, dx, dy));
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
    zoomIn: () => zoomBy(ZOOM_IN),
    zoomOut: () => zoomBy(ZOOM_OUT),
  };
}
