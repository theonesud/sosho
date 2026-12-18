import { describe, expect, it } from "vitest";
import {
  AMBIENT_FRAME_INTERVAL_MS,
  atlasZoomBounds,
  effectiveCanvasDpr,
  LARGE_GRAPH_HULL_THRESHOLD,
  LARGE_MAX_ACTIVE_WAVES,
  LARGE_WAVE_FRAME_INTERVAL_MS,
  maxActiveWavesForGraph,
  nextIdleTickDelayMs,
  SMALL_MAX_ACTIVE_WAVES,
  shouldRunAmbientMotion,
  shouldUseStaticCache,
  WAVE_FRAME_INTERVAL_MS,
} from "./atlas-canvas-perf";

describe("atlas canvas performance policy", () => {
  it("runs ambient motion only when visible, focused, motion-allowed, and within hull threshold", () => {
    expect(
      shouldRunAmbientMotion({
        reducedMotion: false,
        documentVisible: true,
        windowFocused: true,
        hullCount: LARGE_GRAPH_HULL_THRESHOLD,
      }),
    ).toBe(true);

    expect(
      shouldRunAmbientMotion({
        reducedMotion: false,
        documentVisible: true,
        windowFocused: true,
        hullCount: LARGE_GRAPH_HULL_THRESHOLD + 1,
      }),
    ).toBe(false);

    expect(
      shouldRunAmbientMotion({
        reducedMotion: false,
        documentVisible: true,
        windowFocused: false,
        hullCount: 50,
      }),
    ).toBe(false);

    expect(
      shouldRunAmbientMotion({
        reducedMotion: false,
        documentVisible: false,
        windowFocused: true,
        hullCount: 50,
      }),
    ).toBe(false);

    expect(
      shouldRunAmbientMotion({
        reducedMotion: true,
        documentVisible: true,
        windowFocused: true,
        hullCount: 50,
      }),
    ).toBe(false);
  });

  it("caps DPR to 1 on large graphs and 2 on smaller graphs", () => {
    expect(effectiveCanvasDpr(2, LARGE_GRAPH_HULL_THRESHOLD + 1)).toBe(1);
    expect(effectiveCanvasDpr(1, LARGE_GRAPH_HULL_THRESHOLD + 1)).toBe(1);
    expect(effectiveCanvasDpr(2, LARGE_GRAPH_HULL_THRESHOLD)).toBe(2);
    expect(effectiveCanvasDpr(3, LARGE_GRAPH_HULL_THRESHOLD)).toBe(2);
    expect(effectiveCanvasDpr(1, 50)).toBe(1);
    expect(effectiveCanvasDpr(0, 50)).toBe(1);
  });

  it("enables static scene cache for large non-ambient frames including waves", () => {
    expect(shouldUseStaticCache(LARGE_GRAPH_HULL_THRESHOLD + 1, false)).toBe(true);
    expect(shouldUseStaticCache(LARGE_GRAPH_HULL_THRESHOLD, false)).toBe(false);
    expect(shouldUseStaticCache(LARGE_GRAPH_HULL_THRESHOLD + 1, true)).toBe(false);
  });

  it("selects frame tick delay for waves, ambient motion, or idle stop", () => {
    expect(nextIdleTickDelayMs(true, false, LARGE_GRAPH_HULL_THRESHOLD + 1)).toBe(
      LARGE_WAVE_FRAME_INTERVAL_MS,
    );
    expect(nextIdleTickDelayMs(true, false, LARGE_GRAPH_HULL_THRESHOLD)).toBe(
      WAVE_FRAME_INTERVAL_MS,
    );
    expect(nextIdleTickDelayMs(true, true, 50)).toBe(WAVE_FRAME_INTERVAL_MS);
    expect(nextIdleTickDelayMs(false, true, 50)).toBe(AMBIENT_FRAME_INTERVAL_MS);
    expect(nextIdleTickDelayMs(false, false, 50)).toBeNull();
  });

  it("caps active waves based on graph size", () => {
    expect(maxActiveWavesForGraph(LARGE_GRAPH_HULL_THRESHOLD + 1)).toBe(LARGE_MAX_ACTIVE_WAVES);
    expect(maxActiveWavesForGraph(LARGE_GRAPH_HULL_THRESHOLD)).toBe(SMALL_MAX_ACTIVE_WAVES);
  });

  it("computes dynamic minimum zoom bounds from scene bounds", () => {
    expect(atlasZoomBounds({ width: 3000, height: 2000 })).toEqual({ min: 0.03, max: 3 });
    expect(atlasZoomBounds({ width: 40000, height: 30000 })).toEqual({ min: 0.01, max: 3 });
    expect(atlasZoomBounds({ width: 500000, height: 500000 })).toEqual({ min: 0.002, max: 3 });
    expect(atlasZoomBounds({ width: 0, height: 0 })).toEqual({ min: 0.03, max: 3 });
  });
});
