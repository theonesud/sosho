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
const EASE_RATE = 14;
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
  const alpha = 1 - Math.exp((-EASE_RATE * Math.max(elapsedMs, 0)) / 1000);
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
