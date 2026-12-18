import type { ZoomBounds } from "../../../shell/canvas/camera";

export const LARGE_GRAPH_HULL_THRESHOLD = 300;
export const AMBIENT_FRAME_INTERVAL_MS = 50;
export const WAVE_FRAME_INTERVAL_MS = 33;
export const LARGE_WAVE_FRAME_INTERVAL_MS = 45;
export const LARGE_MAX_ACTIVE_WAVES = 2;
export const SMALL_MAX_ACTIVE_WAVES = 5;
const ATLAS_MIN_ZOOM = 0.03;
const ATLAS_MAX_ZOOM = 3;
const ATLAS_MIN_ZOOM_FLOOR = 0.002;

export interface AmbientMotionInput {
  readonly reducedMotion: boolean;
  readonly documentVisible: boolean;
  readonly windowFocused: boolean;
  readonly hullCount: number;
}

export function shouldRunAmbientMotion(input: AmbientMotionInput): boolean {
  if (input.reducedMotion || !input.documentVisible || !input.windowFocused) {
    return false;
  }
  return input.hullCount <= LARGE_GRAPH_HULL_THRESHOLD;
}

export function effectiveCanvasDpr(rawDpr: number, hullCount: number): number {
  const safeDpr = Number.isFinite(rawDpr) && rawDpr > 0 ? rawDpr : 1;
  const maxDpr = hullCount > LARGE_GRAPH_HULL_THRESHOLD ? 1 : 2;
  return Math.max(1, Math.min(safeDpr, maxDpr));
}

export function shouldUseStaticCache(hullCount: number, ambientMotion: boolean): boolean {
  return hullCount > LARGE_GRAPH_HULL_THRESHOLD && !ambientMotion;
}

export function nextIdleTickDelayMs(
  hasActiveWaves: boolean,
  ambientMotion: boolean,
  hullCount: number,
): number | null {
  if (hasActiveWaves) {
    return hullCount > LARGE_GRAPH_HULL_THRESHOLD
      ? LARGE_WAVE_FRAME_INTERVAL_MS
      : WAVE_FRAME_INTERVAL_MS;
  }
  if (ambientMotion) return AMBIENT_FRAME_INTERVAL_MS;
  return null;
}

export function maxActiveWavesForGraph(hullCount: number): number {
  return hullCount > LARGE_GRAPH_HULL_THRESHOLD ? LARGE_MAX_ACTIVE_WAVES : SMALL_MAX_ACTIVE_WAVES;
}

export function atlasZoomBounds(bounds: {
  readonly width: number;
  readonly height: number;
}): ZoomBounds {
  const span = Math.max(bounds.width, bounds.height);
  if (!Number.isFinite(span) || span <= 0) {
    return { min: ATLAS_MIN_ZOOM, max: ATLAS_MAX_ZOOM };
  }
  return {
    min: Math.max(ATLAS_MIN_ZOOM_FLOOR, Math.min(ATLAS_MIN_ZOOM, 400 / span)),
    max: ATLAS_MAX_ZOOM,
  };
}
