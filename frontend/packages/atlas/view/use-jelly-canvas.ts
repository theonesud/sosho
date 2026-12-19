import { type RefObject, useCallback, useEffect, useRef } from "react";
import { frameQueue, type View } from "../../../shell/canvas/camera";
import type { Rect } from "../../../shell/canvas/scene";
import { ROOT_ID } from "../scene/layout";
import { AbyssBackdropCache } from "./atlas-abyss-bg";
import { LabelLayerCache, StaticSceneCache } from "./atlas-canvas-cache";
import {
  type ActiveFluidWave,
  type CanvasPalette,
  type DrawState,
  drawAtlasScene,
  type PlacedFolderLabel,
} from "./atlas-canvas-draw";
import {
  effectiveCanvasDpr,
  maxActiveWavesForGraph,
  nextIdleTickDelayMs,
  shouldRunAmbientMotion,
  shouldUseStaticCache,
} from "./atlas-canvas-perf";

interface RawFluidWave {
  readonly targetId: string;
  readonly parentId: string | null;
  readonly ancestorIds: ReadonlySet<string>;
  readonly originX: number;
  readonly originY: number;
  readonly impactX: number;
  readonly impactY: number;
  readonly start: number;
  readonly amp: number;
  readonly dirX: number;
  readonly dirY: number;
  stirX: number;
  stirY: number;
  targetStirX: number;
  targetStirY: number;
}

type JellyDrawState = Omit<
  DrawState,
  "view" | "width" | "height" | "palette" | "waves" | "pulsePhase" | "motionTime"
>;

const objIds = new WeakMap<object, number>();
let nextObjId = 1;

function refId(obj: object | null | undefined): number {
  if (!obj) return 0;
  let id = objIds.get(obj);
  if (!id) {
    id = nextObjId;
    nextObjId += 1;
    objIds.set(obj, id);
  }
  return id;
}

function advanceWaves(
  waves: readonly RawFluidWave[],
  now: number,
  invK: number,
): { readonly kept: RawFluidWave[]; readonly activeWaves: ActiveFluidWave[] } {
  const kept: RawFluidWave[] = [];
  const activeWaves: ActiveFluidWave[] = [];
  for (const w of waves) {
    w.stirX += (w.targetStirX - w.stirX) * 0.1;
    w.stirY += (w.targetStirY - w.stirY) * 0.1;
    w.targetStirX *= 0.82;
    w.targetStirY *= 0.82;
    const dt = Math.max(0, (now - w.start) / 1000);
    if (w.amp * Math.exp(-dt * 2.8) < 0.035 && Math.hypot(w.stirX, w.stirY) < 0.12) continue;
    kept.push(w);
    activeWaves.push({
      targetId: w.targetId,
      parentId: w.parentId,
      ancestorIds: w.ancestorIds,
      originX: w.originX,
      originY: w.originY,
      impactX: w.impactX,
      impactY: w.impactY,
      dt,
      amp: w.amp,
      dirX: w.dirX,
      dirY: w.dirY,
      stirX: w.stirX,
      stirY: w.stirY,
      invK,
    });
  }
  return { kept, activeWaves };
}

function buildWorldCacheKey(st: JellyDrawState, pal: CanvasPalette): string {
  return [
    refId(st.graph),
    refId(pal),
    st.selectedNodeId ?? "",
    st.selectedEdgeId ?? "",
    refId(st.activeIssues),
    refId(st.storyNodeIds),
    refId(st.directMatchedNodes),
    refId(st.highlightedNodes),
    refId(st.visibleEdges),
  ].join(":");
}

function buildLabelCacheKey(worldKey: string, st: JellyDrawState): string {
  return `${worldKey}:${st.hoveredNodeId ?? ""}:${st.hoveredEdgeId ?? ""}`;
}

function screenObstacles(canvas: HTMLCanvasElement): readonly Rect[] {
  const origin = canvas.getBoundingClientRect();
  const out: Rect[] = [];
  for (const el of document.querySelectorAll(".rail, .side-panel, .node-card, [data-no-pan]")) {
    if (el === canvas || el.contains(canvas)) continue;
    const box = el.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    out.push({
      x: box.left - origin.left,
      y: box.top - origin.top,
      width: box.width,
      height: box.height,
    });
  }
  return out;
}

export function useJellyCanvas(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  folderLabelsRef: RefObject<readonly PlacedFolderLabel[]>,
  liveView: RefObject<View>,
  palette: CanvasPalette | null,
  size: { readonly width: number; readonly height: number },
  state: JellyDrawState,
): {
  readonly triggerJiggle: (
    nodeId: string,
    amp?: number,
    dirX?: number,
    dirY?: number,
    impactX?: number,
    impactY?: number,
  ) => void;
  readonly stirCell: (nodeId: string, vx: number, vy: number) => void;
  readonly paintWithView: () => void;
} {
  const wavesRef = useRef<RawFluidWave[]>([]);
  const staticCacheRef = useRef<StaticSceneCache | null>(null);
  if (!staticCacheRef.current) staticCacheRef.current = new StaticSceneCache();
  const labelCacheRef = useRef<LabelLayerCache<PlacedFolderLabel> | null>(null);
  if (!labelCacheRef.current) labelCacheRef.current = new LabelLayerCache<PlacedFolderLabel>();
  const abyssBgRef = useRef<AbyssBackdropCache | null>(null);
  if (!abyssBgRef.current) abyssBgRef.current = new AbyssBackdropCache();
  const cameraMovingRef = useRef(false);
  const settleTimerRef = useRef<number | null>(null);
  const frameTimerRef = useRef<number | null>(null);
  const windowFocusedRef = useRef(typeof document === "undefined" || document.hasFocus());
  const latestRef = useRef({ palette, size, state });
  latestRef.current = { palette, size, state };
  const animQueueRef = useRef<ReturnType<typeof frameQueue<number>> | null>(null);

  const clearFrameTimer = useCallback(() => {
    if (frameTimerRef.current !== null) {
      window.clearTimeout(frameTimerRef.current);
      frameTimerRef.current = null;
    }
  }, []);

  const cancelScheduledFrame = useCallback(() => {
    animQueueRef.current?.cancel();
    clearFrameTimer();
  }, [clearFrameTimer]);

  const paintFrame = useCallback(
    (now: number) => {
      clearFrameTimer();
      const canvas = canvasRef.current;
      const { palette: pal, size: sz, state: st } = latestRef.current;
      const curView = liveView.current;
      if (!canvas || !pal || sz.width <= 0 || sz.height <= 0) return;

      const hullCount = st.graph.hulls.length;
      const dpr = effectiveCanvasDpr(window.devicePixelRatio || 1, hullCount);
      const tw = Math.round(sz.width * dpr);
      const th = Math.round(sz.height * dpr);
      if (canvas.width !== tw) canvas.width = tw;
      if (canvas.height !== th) canvas.height = th;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const invK = Math.min(3.0, 1 / Math.max(0.22, curView.k));
      const { kept, activeWaves } = advanceWaves(wavesRef.current, now, invK);
      wavesRef.current = kept;

      const reduced =
        typeof window !== "undefined" &&
        Boolean(window.matchMedia?.("(prefers-reduced-motion: reduce)").matches);
      const visible = typeof document === "undefined" || document.visibilityState === "visible";
      const ambientMotion = shouldRunAmbientMotion({
        reducedMotion: reduced,
        documentVisible: visible,
        windowFocused: windowFocusedRef.current,
        hullCount,
      });
      const pulsePhase = ambientMotion ? (now / 1000) * 0.45 : 0;
      const motionTime = ambientMotion ? now / 1000 : undefined;
      const worldKey = buildWorldCacheKey(st, pal);

      const obstacles = screenObstacles(canvas);
      const obstacleKey = obstacles
        .map(
          (o) =>
            `${Math.round(o.x)},${Math.round(o.y)},${Math.round(o.width)},${Math.round(o.height)}`,
        )
        .join(";");
      folderLabelsRef.current = drawAtlasScene(ctx, {
        ...st,
        view: curView,
        width: sz.width,
        height: sz.height,
        palette: pal,
        waves: activeWaves.length > 0 ? activeWaves : undefined,
        pulsePhase,
        motionTime,
        staticCache: shouldUseStaticCache(hullCount, ambientMotion)
          ? (staticCacheRef.current ?? undefined)
          : undefined,
        labelCache: labelCacheRef.current ?? undefined,
        abyssBg: abyssBgRef.current ?? undefined,
        cacheKey: worldKey,
        labelCacheKey: `${buildLabelCacheKey(worldKey, st)}:${obstacleKey}`,
        cameraMoving: cameraMovingRef.current,
        obstacles,
        dpr,
      });

      const delay = nextIdleTickDelayMs(activeWaves.length > 0, ambientMotion, hullCount);
      if (delay !== null) {
        frameTimerRef.current = window.setTimeout(() => {
          frameTimerRef.current = null;
          animQueueRef.current?.push(performance.now());
        }, delay);
      }
    },
    [canvasRef, clearFrameTimer, folderLabelsRef, liveView],
  );

  if (!animQueueRef.current) {
    animQueueRef.current = frameQueue<number>((now) => paintFrame(now));
  }

  useEffect(() => {
    paintFrame(performance.now());
  });

  useEffect(() => {
    const onVisibility = () => {
      if (document.visibilityState === "visible") paintFrame(performance.now());
      else cancelScheduledFrame();
    };
    const onFocus = () => {
      windowFocusedRef.current = true;
      paintFrame(performance.now());
    };
    const onBlur = () => {
      windowFocusedRef.current = false;
      clearFrameTimer();
      if (wavesRef.current.length === 0) animQueueRef.current?.cancel();
    };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("blur", onBlur);
      cancelScheduledFrame();
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, [cancelScheduledFrame, clearFrameTimer, paintFrame]);

  const paintWithView = useCallback(() => {
    cameraMovingRef.current = true;
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null;
      cameraMovingRef.current = false;
      paintFrame(performance.now());
    }, 110);
    paintFrame(performance.now());
  }, [paintFrame]);

  const triggerJiggle = useCallback(
    (nodeId: string, amp = 1, dirX = 0.65, dirY = -0.75, impactX?: number, impactY?: number) => {
      if (typeof window === "undefined" || nodeId === ROOT_ID) return;
      if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
      const now = performance.now();
      const { index } = latestRef.current.state;
      const targetNode = index.nodeById.get(nodeId);
      const targetHull = index.hullById.get(nodeId);
      const ox = targetHull
        ? targetHull.center.x
        : targetNode
          ? targetNode.rect.x + targetNode.rect.width / 2
          : 0;
      const oy = targetHull
        ? targetHull.center.y
        : targetNode
          ? targetNode.rect.y + targetNode.rect.height / 2
          : 0;
      const ancestorIds = new Set<string>();
      let cur = targetNode?.parentId ?? targetHull?.parentId ?? null;
      while (cur && cur !== ROOT_ID) {
        ancestorIds.add(cur);
        cur = index.nodeById.get(cur)?.parentId ?? null;
      }
      const len = Math.hypot(dirX, dirY) || 1;
      const wave: RawFluidWave = {
        targetId: nodeId,
        parentId: targetNode?.parentId ?? targetHull?.parentId ?? null,
        ancestorIds,
        originX: ox,
        originY: oy,
        impactX: impactX ?? ox,
        impactY: impactY ?? oy,
        start: now,
        amp,
        dirX: dirX / len,
        dirY: dirY / len,
        stirX: 0,
        stirY: 0,
        targetStirX: 0,
        targetStirY: 0,
      };
      const next = wavesRef.current.filter((w) => w.targetId !== nodeId);
      next.push(wave);
      wavesRef.current = next.slice(
        -maxActiveWavesForGraph(latestRef.current.state.graph.hulls.length),
      );
      animQueueRef.current?.push(now);
    },
    [],
  );

  const stirCell = useCallback((nodeId: string, vx: number, vy: number) => {
    if (typeof window === "undefined" || nodeId === ROOT_ID) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    const w = wavesRef.current.find((item) => item.targetId === nodeId);
    if (!w) return;
    w.targetStirX = Math.max(-4.5, Math.min(4.5, w.targetStirX + vx * 0.16));
    w.targetStirY = Math.max(-4.5, Math.min(4.5, w.targetStirY + vy * 0.16));
    animQueueRef.current?.push(performance.now());
  }, []);

  return { triggerJiggle, stirCell, paintWithView };
}
