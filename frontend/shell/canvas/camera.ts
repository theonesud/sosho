import {
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useRunners } from "../commands/registry";
import {
  easeStep,
  edgeVelocity,
  isTextTarget,
  prefersReducedMotion,
  type Timing,
  timedStep,
  tweenTiming,
  wheelMove,
  zoomKey,
} from "./camera-input";
import { cameraMemory } from "./camera-memory";
import type { Point, Rect, Scene } from "./scene";

export interface View {
  readonly x: number;
  readonly y: number;
  readonly k: number;
}

export interface ZoomBounds {
  readonly min: number;
  readonly max: number;
}

const MIN_ZOOM = 0.2;
const MAX_ZOOM = 2;
const FIT_MAX_ZOOM = 1;
const ZOOM_STEP = 1.25;
const PAN_THRESHOLD = 4;

export const DEFAULT_ZOOM_BOUNDS: ZoomBounds = { min: MIN_ZOOM, max: MAX_ZOOM };

export interface FitInset {
  readonly top: number;
  readonly bottom: number;
  readonly left: number;
  readonly right: number;
}

export const CANVAS_FIT_INSET: FitInset = { top: 76, bottom: 56, left: 24, right: 24 };
const ZERO_INSET: FitInset = { top: 0, bottom: 0, left: 0, right: 0 };

function clamp(k: number, bounds: ZoomBounds = DEFAULT_ZOOM_BOUNDS): number {
  return Math.min(bounds.max, Math.max(bounds.min, k));
}

export function fitView(
  content: {
    readonly x?: number;
    readonly y?: number;
    readonly width: number;
    readonly height: number;
  },
  frame: { readonly width: number; readonly height: number },
  inset: FitInset = ZERO_INSET,
  bounds: ZoomBounds = DEFAULT_ZOOM_BOUNDS,
): View {
  if (content.width <= 0 || content.height <= 0) return { x: 0, y: 0, k: 1 };
  const availW = Math.max(frame.width - inset.left - inset.right, 100);
  const availH = Math.max(frame.height - inset.top - inset.bottom, 100);
  const k = clamp(Math.min(availW / content.width, availH / content.height, FIT_MAX_ZOOM), bounds);
  return {
    k,
    x: inset.left + (availW - content.width * k) / 2 - (content.x ?? 0) * k,
    y: inset.top + (availH - content.height * k) / 2 - (content.y ?? 0) * k,
  };
}

function slide(low: number, high: number, min: number, max: number): number {
  if (high - low > max - min) return min - low;
  if (low < min) return min - low;
  if (high > max) return max - high;
  return 0;
}

export function revealView(
  view: View,
  rect: Rect,
  frame: { readonly width: number; readonly height: number },
  inset: FitInset = CANVAS_FIT_INSET,
): View {
  const left = view.x + rect.x * view.k;
  const top = view.y + rect.y * view.k;
  const dx = slide(left, left + rect.width * view.k, inset.left, frame.width - inset.right);
  const dy = slide(top, top + rect.height * view.k, inset.top, frame.height - inset.bottom);
  return dx === 0 && dy === 0 ? view : { ...view, x: view.x + dx, y: view.y + dy };
}

export function centerView(
  view: View,
  rect: Rect,
  frame: { readonly width: number; readonly height: number },
  minZoom?: number,
  bounds: ZoomBounds = DEFAULT_ZOOM_BOUNDS,
): View {
  const k = minZoom === undefined ? view.k : clamp(Math.max(view.k, minZoom), bounds);
  return {
    k,
    x: frame.width / 2 - (rect.x + rect.width / 2) * k,
    y: frame.height / 2 - (rect.y + rect.height / 2) * k,
  };
}

export function zoomAt(
  view: View,
  factor: number,
  at: Point,
  bounds: ZoomBounds = DEFAULT_ZOOM_BOUNDS,
): View {
  const k = clamp(view.k * factor, bounds);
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

export function panView(origin: View, dx: number, dy: number): View {
  return { ...origin, x: origin.x + dx, y: origin.y + dy };
}

export interface FrameQueue<T> {
  readonly push: (value: T) => void;
  readonly flush: () => void;
  readonly cancel: () => void;
}

export function frameQueue<T>(apply: (value: T) => void): FrameQueue<T> {
  let pending: { readonly value: T } | null = null;
  let id: number | null = null;
  const run = () => {
    id = null;
    const next = pending;
    pending = null;
    if (next) apply(next.value);
  };
  const cancel = () => {
    if (id !== null) cancelAnimationFrame(id);
    id = null;
    pending = null;
  };
  return {
    push: (value) => {
      pending = { value };
      if (id === null) id = requestAnimationFrame(run);
    },
    flush: () => {
      if (id !== null) cancelAnimationFrame(id);
      run();
    },
    cancel,
  };
}

export const panStarted = (dx: number, dy: number): boolean => Math.hypot(dx, dy) >= PAN_THRESHOLD;

export function frameDims(clientWidth: number, clientHeight: number) {
  return { width: Math.max(clientWidth, 200), height: clientHeight };
}

export type LayoutMove = "anchor" | "fit-first" | "keep";

export function layoutMove(state: {
  readonly anchored: boolean;
  readonly fitted: boolean;
  readonly moved: boolean;
}): LayoutMove {
  if (state.anchored && state.fitted) return "anchor";
  if (!state.fitted) return "fit-first";
  return "keep";
}

export interface CameraHooks {
  readonly onContext: (
    point: { readonly x: number; readonly y: number },
    target: EventTarget | null,
  ) => void;
  readonly onDismiss: () => void;
  readonly onViewChange?: (view: View) => void;
}

export type EdgeScroll = (pointer: () => Point | null, onTick: () => void) => () => void;

export interface MemoryKey {
  readonly section: string;
  readonly scope: string;
}

export interface Camera {
  readonly view: View;
  readonly live: RefObject<View>;
  readonly edgeScroll: EdgeScroll;
  readonly panning: boolean;
  readonly onPointerDown: (event: ReactPointerEvent) => void;
  readonly fit: () => void;
  readonly fitRect: (rect: Rect) => void;
  readonly reveal: (rect: Rect) => void;
  readonly centerOn: (rect: Rect, minZoom?: number) => void;
  readonly pin: (path: string) => void;
  readonly hold: () => void;
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly resetZoom: () => void;
  readonly panTo: (point: Point) => void;
  readonly panBy: (dx: number, dy: number) => void;
  readonly viewTo: (view: View) => void;
}

function frameSize(frame: RefObject<HTMLDivElement | null>) {
  const element = frame.current;
  if (!element || element.clientWidth <= 0 || element.clientHeight <= 0) return null;
  return frameDims(element.clientWidth, element.clientHeight);
}

interface Motion {
  readonly current: RefObject<View>;
  readonly jump: (view: View) => void;
  readonly glide: (view: View) => void;
  readonly tween: (view: View, timing: Timing) => void;
  readonly target: () => View;
}

function useMotion(setView: (view: View) => void): Motion {
  const current = useRef<View>({ x: 0, y: 0, k: 1 });
  const target = useRef<View>(current.current);
  const frameId = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (frameId.current !== null) cancelAnimationFrame(frameId.current);
    frameId.current = null;
  }, []);
  const jump = useCallback(
    (view: View) => {
      cancel();
      current.current = view;
      target.current = view;
      setView(view);
    },
    [cancel, setView],
  );
  const timed = useRef(false);
  const tween = useCallback(
    (view: View, timing: Timing) => {
      if (prefersReducedMotion() || timing.durationMs <= 0) return jump(view);
      cancel();
      timed.current = true;
      target.current = view;
      const from = current.current;
      const start = performance.now();
      const tick = (now: number) => {
        const progress = Math.min((now - start) / timing.durationMs, 1);
        const next = progress >= 1 ? view : timedStep(from, view, timing.ease(progress));
        current.current = next;
        setView(next);
        frameId.current = progress >= 1 ? null : requestAnimationFrame(tick);
      };
      frameId.current = requestAnimationFrame(tick);
    },
    [cancel, jump, setView],
  );
  const glide = useCallback(
    (view: View) => {
      target.current = view;
      if (prefersReducedMotion()) return jump(view);
      if (frameId.current !== null && timed.current) cancel();
      timed.current = false;
      if (frameId.current !== null) return;
      let last = performance.now();
      const tick = (now: number) => {
        const next = easeStep(current.current, target.current, now - last);
        last = now;
        current.current = next;
        setView(next);
        frameId.current = next === target.current ? null : requestAnimationFrame(tick);
      };
      frameId.current = requestAnimationFrame(tick);
    },
    [cancel, jump, setView],
  );
  useEffect(() => cancel, [cancel]);
  return useMemo(
    () => ({ current, jump, glide, tween, target: () => target.current }),
    [jump, glide, tween],
  );
}

function useWheel(
  frame: RefObject<HTMLDivElement | null>,
  motion: Motion,
  moved: RefObject<boolean>,
  hooks: RefObject<CameraHooks>,
  bounds: ZoomBounds,
) {
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest("[data-float-card], [role='dialog'], [data-wheel-own]")
      ) {
        return;
      }
      event.preventDefault();
      hooks.current.onDismiss();
      const rect = element.getBoundingClientRect();
      const at = { x: event.clientX - rect.left, y: event.clientY - rect.top };
      const move = wheelMove(event);
      moved.current = true;
      const base = motion.target();
      motion.glide(
        move.kind === "zoom"
          ? zoomAt(base, move.factor, at, bounds)
          : panView(base, move.dx, move.dy),
      );
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [frame, motion, moved, hooks, bounds]);
}

function usePan(
  motion: Motion,
  moved: RefObject<boolean>,
  setPanning: (on: boolean) => void,
  hooks: RefObject<CameraHooks>,
) {
  return useCallback(
    (event: ReactPointerEvent) => {
      if (event.button === 1) event.preventDefault();
      const origin = motion.current.current;
      const startX = event.clientX;
      const startY = event.clientY;
      const button = event.button;
      const pressTarget = event.target;
      let active = false;
      const queue = frameQueue((at: Point) => motion.jump(panView(origin, at.x, at.y)));
      const move = (next: PointerEvent) => {
        const dx = next.clientX - startX;
        const dy = next.clientY - startY;
        if (!active && !panStarted(dx, dy)) return;
        if (!active) hooks.current.onDismiss();
        active = true;
        moved.current = true;
        setPanning(true);
        queue.push({ x: dx, y: dy });
      };
      const stop = () => {
        queue.flush();
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", stop);
        setPanning(false);
      };
      const end = (up: PointerEvent) => {
        stop();
        if (button === 2 && !active) {
          hooks.current.onContext({ x: up.clientX, y: up.clientY }, pressTarget);
        }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", stop);
    },
    [motion, moved, setPanning, hooks],
  );
}

function useEdgeScroll(
  frame: RefObject<HTMLDivElement | null>,
  motion: Motion,
  moved: RefObject<boolean>,
): EdgeScroll {
  return useCallback(
    (pointer, onTick) => {
      const element = frame.current;
      if (!element) return () => undefined;
      let id: number | null = null;
      let last = performance.now();
      const stop = () => {
        if (id !== null) cancelAnimationFrame(id);
        id = null;
        window.removeEventListener("keydown", onKey);
      };
      const onKey = (press: KeyboardEvent) => {
        if (press.key === "Escape") stop();
      };
      const tick = (now: number) => {
        const elapsed = Math.min(now - last, 50);
        last = now;
        const at = pointer();
        if (at) {
          const rect = element.getBoundingClientRect();
          const speed = edgeVelocity(
            { x: at.x - rect.left, y: at.y - rect.top },
            { width: rect.width, height: rect.height },
          );
          if (speed.x !== 0 || speed.y !== 0) {
            moved.current = true;
            const step = elapsed / 1000;
            motion.jump(panView(motion.current.current, speed.x * step, speed.y * step));
            onTick();
          }
        }
        id = requestAnimationFrame(tick);
      };
      window.addEventListener("keydown", onKey);
      id = requestAnimationFrame(tick);
      return stop;
    },
    [frame, motion, moved],
  );
}

export interface Tweened<T> {
  readonly value: T;
  readonly glide: boolean;
}

export function useTweened<T>(
  target: T,
  mix: (from: T, to: T, t: number) => T,
  same: (a: T, b: T) => boolean,
  hold: boolean,
  epoch: string,
): Tweened<T> {
  const shown = useRef(target);
  const goal = useRef(target);
  const seen = useRef(epoch);
  const frameId = useRef<number | null>(null);
  const [, redraw] = useReducer((count: number) => count + 1, 0);
  const changed = goal.current !== target;
  const instant = hold || seen.current !== epoch || (changed && same(shown.current, target));
  const timing = changed && !instant && !prefersReducedMotion() ? tweenTiming() : null;
  const glide = timing !== null && timing.durationMs > 0;
  const plan = useRef(timing);
  plan.current = glide ? timing : null;
  const value = changed ? (glide ? mix(shown.current, target, 0) : target) : shown.current;
  useLayoutEffect(() => {
    if (frameId.current !== null) cancelAnimationFrame(frameId.current);
    frameId.current = null;
    seen.current = epoch;
    goal.current = target;
    const active = plan.current;
    if (!active) {
      shown.current = target;
      return;
    }
    const from = shown.current;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min((now - start) / active.durationMs, 1);
      shown.current = progress >= 1 ? target : mix(from, target, active.ease(progress));
      redraw();
      frameId.current = progress >= 1 ? null : requestAnimationFrame(tick);
    };
    frameId.current = requestAnimationFrame(tick);
  }, [target, epoch, mix]);
  useEffect(
    () => () => {
      if (frameId.current !== null) cancelAnimationFrame(frameId.current);
    },
    [],
  );
  return { value, glide };
}

export function useCamera(
  frame: RefObject<HTMLDivElement | null>,
  scene: Scene,
  hooks: RefObject<CameraHooks>,
  viewKey: string,
  bounds: ZoomBounds = DEFAULT_ZOOM_BOUNDS,
  memory: MemoryKey | null = null,
): Camera {
  const memoryRef = useRef(memory);
  memoryRef.current = memory;
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const [panning, setPanning] = useState(false);
  const settleTimer = useRef<number | null>(null);
  const applyView = useCallback(
    (next: View) => {
      const key = memoryRef.current;
      if (key) cameraMemory.remember(key.section, key.scope, next);
      const onViewChange = hooks.current.onViewChange;
      if (!onViewChange) {
        setView(next);
        return;
      }
      onViewChange(next);
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
      settleTimer.current = window.setTimeout(() => {
        settleTimer.current = null;
        setView(next);
      }, 140);
    },
    [hooks],
  );
  useEffect(
    () => () => {
      if (settleTimer.current !== null) window.clearTimeout(settleTimer.current);
    },
    [],
  );
  const motion = useMotion(applyView);
  useEffect(() => {
    setView(motion.current.current);
  }, [motion]);
  const moved = useRef(false);
  const fitted = useRef(false);
  const latest = useRef({ scene });
  latest.current = { scene };
  const pinned = useRef<{ path: string; rect: Rect } | null>(null);
  const pin = useCallback((path: string) => {
    const rect = latest.current.scene.nodes.get(path)?.rect;
    pinned.current = rect ? { path, rect } : null;
  }, []);

  const hold = useCallback(() => {
    moved.current = true;
  }, []);

  const fit = useCallback(() => {
    const size = frameSize(frame);
    if (!size) return;
    moved.current = false;
    const target = fitView(latest.current.scene.bounds, size, CANVAS_FIT_INSET, bounds);
    const timing = tweenTiming();
    if (timing) motion.tween(target, timing);
    else motion.jump(target);
  }, [frame, motion, bounds]);

  const fitRect = useCallback(
    (rect: Rect) => {
      const size = frameSize(frame);
      if (!size) return;
      moved.current = true;
      const target = fitView(rect, size, CANVAS_FIT_INSET, bounds);
      const timing = tweenTiming();
      if (timing) motion.tween(target, timing);
      else motion.jump(target);
    },
    [frame, motion, bounds],
  );

  const reveal = useCallback(
    (rect: Rect) => {
      const size = frameSize(frame);
      if (!size) return;
      const from = motion.target();
      const target = revealView(from, rect, size);
      if (target === from) return;
      moved.current = true;
      const timing = tweenTiming();
      if (timing) motion.tween(target, timing);
      else motion.jump(target);
    },
    [frame, motion],
  );

  const centerOn = useCallback(
    (rect: Rect, minZoom?: number) => {
      const size = frameSize(frame);
      if (!size) return;
      moved.current = true;
      const target = centerView(motion.target(), rect, size, minZoom, bounds);
      const timing = tweenTiming();
      if (timing) motion.tween(target, timing);
      else motion.jump(target);
    },
    [frame, motion, bounds],
  );

  const initial = useRef<View | null | undefined>(undefined);
  if (initial.current === undefined) {
    initial.current = memory ? cameraMemory.recall(memory.section, memory.scope) : null;
  }
  const seenKey = useRef(viewKey);
  useLayoutEffect(() => {
    if (seenKey.current !== viewKey) {
      seenKey.current = viewKey;
      fitted.current = false;
      moved.current = false;
      pinned.current = null;
    }
    const size = frameSize(frame);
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
      motion.jump(anchorView(motion.current.current, anchor.rect, after));
    } else if (move === "fit-first") {
      fitted.current = true;
      const remembered = initial.current ?? null;
      initial.current = null;
      motion.jump(remembered ?? fitView(scene.bounds, size, CANVAS_FIT_INSET, bounds));
    }
  }, [frame, scene, motion, viewKey, bounds]);

  useWheel(frame, motion, moved, hooks, bounds);
  const onPointerDown = usePan(motion, moved, setPanning, hooks);
  const edgeScroll = useEdgeScroll(frame, motion, moved);

  const zoomBy = useCallback(
    (factor: number) => {
      const size = frameSize(frame);
      if (!size) return;
      moved.current = true;
      const target = zoomAt(
        motion.target(),
        factor,
        { x: size.width / 2, y: size.height / 2 },
        bounds,
      );
      const timing = tweenTiming();
      if (timing) motion.tween(target, timing);
      else motion.jump(target);
    },
    [frame, motion, bounds],
  );
  const zoomIn = useCallback(() => zoomBy(ZOOM_IN), [zoomBy]);
  const zoomOut = useCallback(() => zoomBy(ZOOM_OUT), [zoomBy]);
  const resetZoom = useCallback(() => zoomBy(1 / motion.target().k), [zoomBy, motion]);
  const panTo = useCallback(
    (point: Point) => {
      const size = frameSize(frame);
      if (!size) return;
      moved.current = true;
      motion.jump(
        centerView(
          motion.current.current,
          { ...point, width: 0, height: 0 },
          size,
          undefined,
          bounds,
        ),
      );
    },
    [frame, motion, bounds],
  );
  const panBy = useCallback(
    (dx: number, dy: number) => {
      if (dx === 0 && dy === 0) return;
      moved.current = true;
      const target = panView(motion.target(), dx, dy);
      const timing = tweenTiming();
      if (timing) motion.tween(target, timing);
      else motion.jump(target);
    },
    [motion],
  );
  const viewTo = useCallback(
    (target: View) => {
      moved.current = true;
      const timing = tweenTiming();
      if (timing) motion.tween(target, timing);
      else motion.jump(target);
    },
    [motion],
  );
  useZoomKeys({ zoomIn, zoomOut, fit, reset: resetZoom });
  useRunners({
    "camera.zoom-in": { run: zoomIn },
    "camera.zoom-out": { run: zoomOut },
    "camera.zoom-reset": { run: resetZoom },
    "camera.fit": { run: fit },
  });
  return {
    view,
    live: motion.current,
    edgeScroll,
    panning,
    onPointerDown,
    fit,
    fitRect,
    reveal,
    centerOn,
    pin,
    hold,
    zoomIn,
    zoomOut,
    resetZoom,
    panTo,
    panBy,
    viewTo,
  };
}

interface ZoomKeyActions {
  readonly zoomIn: () => void;
  readonly zoomOut: () => void;
  readonly fit: () => void;
  readonly reset: () => void;
}

function useZoomKeys(actions: ZoomKeyActions) {
  const latest = useRef(actions);
  latest.current = actions;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextTarget(event.target)) return;
      const action = zoomKey(event);
      if (action === null) return;
      event.preventDefault();
      const handlers = latest.current;
      if (action === "in") handlers.zoomIn();
      else if (action === "out") handlers.zoomOut();
      else if (action === "fit") handlers.fit();
      else handlers.reset();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
