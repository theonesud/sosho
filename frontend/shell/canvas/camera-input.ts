import type { View } from "./camera";

export type WheelMove =
  | { readonly kind: "zoom"; readonly factor: number }
  | { readonly kind: "pan"; readonly dx: number; readonly dy: number };

export interface WheelInput {
  readonly deltaX: number;
  readonly deltaY: number;
  readonly deltaMode: number;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
}

const LINE_PIXELS = 16;
const PAGE_PIXELS = 800;
const ZOOM_RATE = 0.004;
const ZOOM_DELTA_CAP = 60;
const WHEEL_GLIDE_RATE = 14;
const SETTLE_POS = 0.1;
const SETTLE_ZOOM = 0.0005;

function pixels(delta: number, mode: number): number {
  if (mode === 1) return delta * LINE_PIXELS;
  return mode === 2 ? delta * PAGE_PIXELS : delta;
}

export const wheelFactor = (deltaY: number): number =>
  Math.exp(-Math.max(-ZOOM_DELTA_CAP, Math.min(ZOOM_DELTA_CAP, deltaY)) * ZOOM_RATE);

export function wheelMove(wheel: WheelInput): WheelMove {
  const dx = pixels(wheel.deltaX, wheel.deltaMode);
  const dy = pixels(wheel.deltaY, wheel.deltaMode);
  if (wheel.ctrlKey || wheel.metaKey) return { kind: "zoom", factor: wheelFactor(dy) };
  if (wheel.shiftKey) return { kind: "pan", dx: -(Math.abs(dx) > Math.abs(dy) ? dx : dy), dy: 0 };
  return { kind: "pan", dx: -dx, dy: -dy };
}

export function viewSettled(a: View, b: View): boolean {
  return (
    Math.abs(a.x - b.x) < SETTLE_POS &&
    Math.abs(a.y - b.y) < SETTLE_POS &&
    Math.abs(a.k - b.k) < SETTLE_ZOOM
  );
}

export function easeStep(current: View, target: View, elapsedMs: number): View {
  const alpha = 1 - Math.exp((-WHEEL_GLIDE_RATE * Math.max(elapsedMs, 0)) / 1000);
  const next = {
    x: current.x + (target.x - current.x) * alpha,
    y: current.y + (target.y - current.y) * alpha,
    k: current.k + (target.k - current.k) * alpha,
  };
  return viewSettled(next, target) ? target : next;
}

export type ZoomKey = "in" | "out" | "reset" | "fit";

export interface ZoomKeyInput {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly shiftKey: boolean;
  readonly altKey: boolean;
}

export function zoomKey(press: ZoomKeyInput): ZoomKey | null {
  if (press.altKey) return null;
  if (press.ctrlKey || press.metaKey) {
    if (press.key === "=" || press.key === "+") return "in";
    if (press.key === "-" || press.key === "_") return "out";
    return press.key === "0" ? "reset" : null;
  }
  const one = press.key === "!" || (press.shiftKey && press.code === "Digit1");
  return one ? "fit" : null;
}

const TEXT_TARGET = "input, textarea, select, [contenteditable=''], [contenteditable='true']";

export function isTextTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(TEXT_TARGET) !== null;
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export interface Timing {
  readonly durationMs: number;
  readonly ease: (progress: number) => number;
}

export function parseDuration(text: string): number | null {
  const match = /^\s*(\d+(?:\.\d+)?)(ms|s)\s*$/.exec(text);
  const value = match?.[1];
  if (!match || value === undefined) return null;
  return match[2] === "s" ? Number(value) * 1000 : Number(value);
}

export function parseBezier(text: string): readonly [number, number, number, number] | null {
  const match = /^\s*cubic-bezier\(([^)]*)\)\s*$/.exec(text);
  const parts = match?.[1]?.split(",").map((part) => Number(part.trim())) ?? [];
  const [a, b, c, d] = parts;
  if (parts.length !== 4 || [a, b, c, d].some((n) => n === undefined || Number.isNaN(n))) {
    return null;
  }
  return a === undefined || b === undefined || c === undefined || d === undefined
    ? null
    : [a, b, c, d];
}

export function bezierEase(x1: number, y1: number, x2: number, y2: number) {
  const axis = (p1: number, p2: number, s: number) =>
    3 * (1 - s) ** 2 * s * p1 + 3 * (1 - s) * s ** 2 * p2 + s ** 3;
  return (progress: number): number => {
    if (progress <= 0) return 0;
    if (progress >= 1) return 1;
    let low = 0;
    let high = 1;
    for (let step = 0; step < 24; step += 1) {
      const mid = (low + high) / 2;
      if (axis(x1, x2, mid) < progress) low = mid;
      else high = mid;
    }
    return axis(y1, y2, (low + high) / 2);
  };
}

export function timedStep(from: View, to: View, eased: number): View {
  return {
    x: from.x + (to.x - from.x) * eased,
    y: from.y + (to.y - from.y) * eased,
    k: from.k + (to.k - from.k) * eased,
  };
}

export function tokenTiming(durationToken: string, easeToken: string): Timing | null {
  const style = getComputedStyle(document.documentElement);
  const duration = parseDuration(style.getPropertyValue(durationToken));
  const curve = parseBezier(style.getPropertyValue(easeToken));
  if (duration === null || curve === null) return null;
  return { durationMs: duration, ease: bezierEase(...curve) };
}

export function panelTiming(open: boolean): Timing | null {
  return open
    ? tokenTiming("--duration-enter", "--ease-out")
    : tokenTiming("--duration-exit", "--ease-in");
}

export const tweenTiming = (): Timing | null => tokenTiming("--duration-tween", "--ease-out");

export const EDGE_ZONE = 40;
export const EDGE_MAX_SPEED = 900;

function edgePush(position: number, extent: number, zone: number): number {
  if (position < zone) return Math.min((zone - position) / zone, 1);
  const far = extent - position;
  if (far < zone) return -Math.min((zone - far) / zone, 1);
  return 0;
}

export function edgeVelocity(
  at: { readonly x: number; readonly y: number },
  size: { readonly width: number; readonly height: number },
  zone: number = EDGE_ZONE,
  maxSpeed: number = EDGE_MAX_SPEED,
): { readonly x: number; readonly y: number } {
  return {
    x: edgePush(at.x, size.width, zone) * maxSpeed,
    y: edgePush(at.y, size.height, zone) * maxSpeed,
  };
}
