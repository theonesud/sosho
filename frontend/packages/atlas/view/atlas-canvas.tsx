import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  type CameraHooks,
  frameQueue,
  panStarted,
  toWorld,
  useCamera,
  type View,
  type ZoomBounds,
} from "../../../shell/canvas/camera";
import { isTextTarget } from "../../../shell/canvas/camera-input";
import { ZoomBar } from "../../../shell/canvas/canvas-host";
import { HelpBox, type HelpRow } from "../../../shell/canvas/help-box";
import type { Point, Rect } from "../../../shell/canvas/scene";
import { plainEdgeLabel } from "../model/business-copy";
import { type FindingsIndex, issueBreakdownForNode } from "../model/findings-index";
import { canonicalKindLabel } from "../model/labels";
import { type GraphRenderIndex, hitTestScene } from "../scene/hit-index";
import { ROOT_ID } from "../scene/layout";
import type { PhysicsSimulation } from "../scene/physics";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { AbyssBackdropCache } from "./atlas-abyss-bg";
import { LabelLayerCache, StaticSceneCache } from "./atlas-canvas-cache";
import {
  type ActiveFluidWave,
  type CanvasPalette,
  type DrawState,
  drawAtlasScene,
  type PlacedFolderLabel,
  readCanvasPalette,
} from "./atlas-canvas-draw";

export interface AtlasCanvasProbe {
  readonly centerOn: (rect: Rect, minZoom?: number) => void;
  readonly fitRect: (rect: Rect) => void;
  readonly frameTourRect: (rect: Rect) => void;
  readonly fit: () => void;
}

interface AtlasCanvasProps {
  readonly probe?: RefObject<AtlasCanvasProbe | null>;
  readonly graph: AtlasGraph;
  readonly sim: PhysicsSimulation;
  readonly index: GraphRenderIndex;
  readonly findingsIndex?: FindingsIndex | undefined;
  readonly layoutKey: string;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly directMatchedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly visibleEdges: readonly AtlasGraphEdge[];
  readonly activeIssues?: ReadonlySet<AtlasIssueKey> | undefined;
  readonly showTechnical?: boolean | undefined;
  readonly storyNodeIds?: ReadonlySet<string> | null | undefined;
  readonly panelOpen: boolean;
  readonly onWakePhysics: () => void;
  readonly onTidy: () => void;
  readonly onSelectNode: (id: string) => void;
  readonly onSelectEdge: (id: string) => void;
  readonly onClear: () => void;
}

const ATLAS_HELP_ROWS: readonly HelpRow[] = [
  { action: "Zoom in", keys: ["mod+="] },
  { action: "Zoom out", keys: ["mod+-"] },
  { action: "Reset zoom", keys: ["mod+0"] },
  { action: "Fit overview", keys: ["shift+1"] },
  { action: "Next issue", keys: ["j"] },
  { action: "Previous issue", keys: ["k"] },
  { action: "Tidy layout", keys: ["t"] },
  { action: "Clear selection", keys: ["escape"] },
  { action: "Pan canvas", keys: ["space"] },
];

const ATLAS_ZOOM: ZoomBounds = { min: 0.03, max: 3 };
const CENTER_MIN_ZOOM = 1.15;

function useCanvasSize(wrapRef: RefObject<HTMLDivElement | null>): {
  readonly width: number;
  readonly height: number;
} {
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const update = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [wrapRef]);
  return size;
}

function useCanvasPalette(wrapRef: RefObject<HTMLDivElement | null>): CanvasPalette | null {
  const [palette, setPalette] = useState<CanvasPalette | null>(null);
  useEffect(() => {
    const el = wrapRef.current;
    if (el) setPalette(readCanvasPalette(el));
  }, [wrapRef]);
  return palette;
}

function hitTestFolderLabel(
  labels: readonly PlacedFolderLabel[],
  sx: number,
  sy: number,
): PlacedFolderLabel | null {
  for (let i = labels.length - 1; i >= 0; i -= 1) {
    const label = labels[i];
    if (
      label &&
      sx >= label.rect.x &&
      sx <= label.rect.x + label.rect.width &&
      sy >= label.rect.y &&
      sy <= label.rect.y + label.rect.height
    ) {
      return label;
    }
  }
  return null;
}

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

function useJellyCanvas(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  folderLabelsRef: RefObject<readonly PlacedFolderLabel[]>,
  liveView: RefObject<View>,
  palette: CanvasPalette | null,
  size: { readonly width: number; readonly height: number },
  state: Omit<
    DrawState,
    "view" | "width" | "height" | "palette" | "waves" | "pulsePhase" | "motionTime"
  >,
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
  const latestRef = useRef({ palette, size, state });
  latestRef.current = { palette, size, state };
  const animQueueRef = useRef<ReturnType<typeof frameQueue<number>> | null>(null);

  const paintFrame = useCallback(
    (now: number) => {
      const canvas = canvasRef.current;
      const { palette: pal, size: sz, state: st } = latestRef.current;
      const curView = liveView.current;
      if (!canvas || !pal || sz.width <= 0 || sz.height <= 0) return;
      const dpr = window.devicePixelRatio || 1;
      const tw = Math.round(sz.width * dpr);
      const th = Math.round(sz.height * dpr);
      if (canvas.width !== tw) canvas.width = tw;
      if (canvas.height !== th) canvas.height = th;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      const invK = Math.min(3.0, 1 / Math.max(0.22, curView.k));
      const kept: RawFluidWave[] = [];
      const activeWaves: ActiveFluidWave[] = [];
      for (const w of wavesRef.current) {
        w.stirX += (w.targetStirX - w.stirX) * 0.1;
        w.stirY += (w.targetStirY - w.stirY) * 0.1;
        w.targetStirX *= 0.82;
        w.targetStirY *= 0.82;
        const dt = Math.max(0, (now - w.start) / 1000);
        if (w.amp * Math.exp(-dt * 2.2) < 0.005 && Math.hypot(w.stirX, w.stirY) < 0.05) continue;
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
      wavesRef.current = kept;

      const reduced =
        typeof window !== "undefined" &&
        window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
      const visible = typeof document === "undefined" || document.visibilityState === "visible";
      const liveMotion = !reduced && visible;
      const pulsePhase = liveMotion ? (now / 1000) * 0.45 : 0;
      const motionTime = liveMotion ? now / 1000 : undefined;

      const cacheKey = [
        refId(st.graph),
        refId(pal),
        st.selectedNodeId ?? "",
        st.hoveredNodeId ?? "",
        st.selectedEdgeId ?? "",
        st.hoveredEdgeId ?? "",
        refId(st.activeIssues),
        refId(st.storyNodeIds),
        refId(st.directMatchedNodes),
        refId(st.highlightedNodes),
        refId(st.visibleEdges),
      ].join(":");

      folderLabelsRef.current = drawAtlasScene(ctx, {
        ...st,
        view: curView,
        width: sz.width,
        height: sz.height,
        palette: pal,
        waves: activeWaves.length > 0 ? activeWaves : undefined,
        pulsePhase,
        motionTime,
        staticCache:
          cameraMovingRef.current && activeWaves.length === 0
            ? (staticCacheRef.current ?? undefined)
            : undefined,
        labelCache: labelCacheRef.current ?? undefined,
        abyssBg: abyssBgRef.current ?? undefined,
        cacheKey,
        cameraMoving: cameraMovingRef.current,
        dpr,
      });

      if (activeWaves.length > 0 || liveMotion) {
        animQueueRef.current?.push(performance.now());
      }
    },
    [canvasRef, folderLabelsRef, liveView],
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
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      animQueueRef.current?.cancel();
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current);
    };
  }, [paintFrame]);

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
      wavesRef.current = next.slice(-5);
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

function clampTooltipPos(
  px: number,
  py: number,
  wrapW: number,
  wrapH: number,
  tipEl: HTMLDivElement | null,
): Point {
  const tipW = tipEl?.offsetWidth ?? 220;
  const tipH = tipEl?.offsetHeight ?? 96;
  const gap = 12;
  const margin = 8;
  let tx = px + gap;
  if (tx + tipW > wrapW - margin) tx = px - tipW - gap;
  let ty = py + gap;
  if (ty + tipH > wrapH - margin) ty = py - tipH - gap;
  return {
    x: Math.max(margin, Math.min(tx, Math.max(margin, wrapW - tipW - margin))),
    y: Math.max(margin, Math.min(ty, Math.max(margin, wrapH - tipH - margin))),
  };
}

function useAtlasPointer(options: {
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly folderLabelsRef: RefObject<readonly PlacedFolderLabel[]>;
  readonly liveView: RefObject<View>;
  readonly panning: boolean;
  readonly graph: AtlasGraph;
  readonly sim: PhysicsSimulation;
  readonly index: GraphRenderIndex;
  readonly visibleEdges: readonly AtlasGraphEdge[];
  readonly onWakePhysics: () => void;
  readonly onJiggle: (
    id: string,
    amp?: number,
    dirX?: number,
    dirY?: number,
    impactX?: number,
    impactY?: number,
  ) => void;
  readonly onStir: (id: string, vx: number, vy: number) => void;
  readonly onSelectNode: (id: string) => void;
  readonly onSelectEdge: (id: string) => void;
  readonly onClear: () => void;
}) {
  const { canvasRef, folderLabelsRef, liveView, panning, graph, sim, index, visibleEdges } =
    options;
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);
  const [tooltipNode, setTooltipNode] = useState<AtlasGraphNode | null>(null);
  const [tooltipEdge, setTooltipEdge] = useState<AtlasGraphEdge | null>(null);
  const tooltipElRef = useRef<HTMLDivElement>(null);
  const tooltipPosRef = useRef<Point>({ x: 0, y: 0 });
  const rawPointerRef = useRef<Point>({ x: 0, y: 0 });
  const pressRef = useRef<Point | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; active: boolean } | null>(
    null,
  );
  const applyHoverRef = useRef<(pt: Point) => void>(() => undefined);

  const hoverQueue = useMemo(() => frameQueue<Point>((pt) => applyHoverRef.current(pt)), []);

  const clearHover = useCallback(() => {
    hoverQueue.cancel();
    setHoveredNodeId((prev) => (prev === null ? prev : null));
    setHoveredEdgeId((prev) => (prev === null ? prev : null));
    setTooltipNode((prev) => (prev === null ? prev : null));
    setTooltipEdge((prev) => (prev === null ? prev : null));
  }, [hoverQueue]);

  useEffect(() => {
    if (panning) clearHover();
  }, [panning, clearHover]);

  useEffect(() => {
    return () => hoverQueue.cancel();
  }, [hoverQueue]);

  const lastHoverRef = useRef<string | null>(null);
  const lastScreenPtRef = useRef<Point | null>(null);
  const lastSweepNudgeRef = useRef<Map<string, number>>(new Map());
  const pointerDirRef = useRef<Point>({ x: 0.65, y: -0.75 });

  const setHoverNode = useCallback(
    (node: AtlasGraphNode | null, worldPt?: Point) => {
      const nextId = node?.id ?? null;
      if (nextId && nextId !== lastHoverRef.current && nextId !== ROOT_ID) {
        lastHoverRef.current = nextId;
        const dir = pointerDirRef.current;
        options.onJiggle(nextId, 0.68, dir.x, dir.y, worldPt?.x, worldPt?.y);
      } else if (!nextId) {
        lastHoverRef.current = null;
      }
      setHoveredNodeId((prev) => (prev === nextId ? prev : nextId));
      setHoveredEdgeId((prev) => (prev === null ? prev : null));
      setTooltipNode((prev) => (prev?.id === nextId ? prev : node));
      setTooltipEdge((prev) => (prev === null ? prev : null));
    },
    [options],
  );

  applyHoverRef.current = (screenPt: Point) => {
    const prevPt = lastScreenPtRef.current;
    let moveVx = 0;
    let moveVy = 0;
    if (prevPt) {
      moveVx = screenPt.x - prevPt.x;
      moveVy = screenPt.y - prevPt.y;
      const vLen = Math.hypot(moveVx, moveVy);
      if (vLen > 1.5) pointerDirRef.current = { x: moveVx / vLen, y: moveVy / vLen };
    }
    lastScreenPtRef.current = screenPt;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const view = liveView.current;
    const pt = toWorld(view, rect, screenPt.x, screenPt.y);
    const labelHit = hitTestFolderLabel(
      folderLabelsRef.current,
      screenPt.x - rect.left,
      screenPt.y - rect.top,
    );
    const labelNode = labelHit ? index.nodeById.get(labelHit.id) : undefined;
    if (labelNode) {
      if (lastHoverRef.current === labelNode.id && (moveVx !== 0 || moveVy !== 0)) {
        options.onStir(labelNode.id, moveVx, moveVy);
      }
      setHoverNode(labelNode, pt);
      return;
    }
    const hit = hitTestScene(graph, index, visibleEdges, pt, view.k);
    if (hit?.kind === "node") {
      if (lastHoverRef.current === hit.node.id && (moveVx !== 0 || moveVy !== 0)) {
        options.onStir(hit.node.id, moveVx, moveVy);
        const vLen = Math.hypot(moveVx, moveVy);
        const now = performance.now();
        const prevNudge = lastSweepNudgeRef.current.get(hit.node.id) ?? 0;
        if (vLen > 14 && now - prevNudge > 180) {
          lastSweepNudgeRef.current.set(hit.node.id, now);
          const dir = pointerDirRef.current;
          options.onJiggle(
            hit.node.id,
            Math.min(1.05, 0.55 + vLen * 0.025),
            dir.x,
            dir.y,
            pt.x,
            pt.y,
          );
        }
      }
      setHoverNode(hit.node, pt);
      return;
    }
    if (hit?.kind === "edge") {
      lastHoverRef.current = null;
      setHoveredNodeId((prev) => (prev === null ? prev : null));
      setHoveredEdgeId((prev) => (prev === hit.edge.id ? prev : hit.edge.id));
      setTooltipNode((prev) => (prev === null ? prev : null));
      setTooltipEdge((prev) => (prev?.id === hit.edge.id ? prev : hit.edge));
      return;
    }
    setHoverNode(null);
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    pressRef.current = { x: event.clientX, y: event.clientY };
    const rect = event.currentTarget.getBoundingClientRect();
    const labelHit = hitTestFolderLabel(
      folderLabelsRef.current,
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    if (labelHit && labelHit.id !== ROOT_ID) {
      dragRef.current = {
        id: labelHit.id,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
      };
      event.stopPropagation();
      return;
    }
    const view = liveView.current;
    const pt = toWorld(view, rect, event.clientX, event.clientY);
    const hit = hitTestScene(graph, index, visibleEdges, pt, view.k);
    if (hit?.kind === "node" && hit.node.kind !== "folder" && hit.node.id !== ROOT_ID) {
      dragRef.current = {
        id: hit.node.id,
        startX: event.clientX,
        startY: event.clientY,
        active: false,
      };
      event.stopPropagation();
    }
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag) {
      const rect = event.currentTarget.getBoundingClientRect();
      const view = liveView.current;
      const pt = toWorld(view, rect, event.clientX, event.clientY);
      const prevPt = lastScreenPtRef.current;
      const moveVx = prevPt ? event.clientX - prevPt.x : 0;
      const moveVy = prevPt ? event.clientY - prevPt.y : 0;
      lastScreenPtRef.current = { x: event.clientX, y: event.clientY };
      if (!drag.active && panStarted(event.clientX - drag.startX, event.clientY - drag.startY)) {
        drag.active = true;
        setDragging(true);
        clearHover();
        event.currentTarget.setPointerCapture(event.pointerId);
        sim.pinNode(drag.id, pt.x, pt.y);
        options.onJiggle(
          drag.id,
          0.55,
          pointerDirRef.current.x,
          pointerDirRef.current.y,
          pt.x,
          pt.y,
        );
        options.onWakePhysics();
      } else if (drag.active) {
        sim.movePinnedNode(pt.x, pt.y);
        options.onStir(drag.id, moveVx * 0.6, moveVy * 0.6);
        options.onWakePhysics();
      }
      return;
    }
    if (panning) {
      clearHover();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const px = event.clientX - rect.left;
    const py = event.clientY - rect.top;
    rawPointerRef.current = { x: px, y: py };
    const pos = clampTooltipPos(px, py, rect.width, rect.height, tooltipElRef.current);
    tooltipPosRef.current = pos;
    if (tooltipElRef.current) {
      tooltipElRef.current.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
    }
    hoverQueue.push({ x: event.clientX, y: event.clientY });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const origin = pressRef.current;
    pressRef.current = null;
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.active) {
      setDragging(false);
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      sim.releasePinnedNode();
      const rect = event.currentTarget.getBoundingClientRect();
      const pt = toWorld(liveView.current, rect, event.clientX, event.clientY);
      options.onJiggle(drag.id, 0.9, pointerDirRef.current.x, pointerDirRef.current.y, pt.x, pt.y);
      options.onWakePhysics();
      return;
    }
    if (event.button !== 0 || !origin) return;
    if (panStarted(event.clientX - origin.x, event.clientY - origin.y)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const view = liveView.current;
    const pt = toWorld(view, rect, event.clientX, event.clientY);
    const labelHit = hitTestFolderLabel(
      folderLabelsRef.current,
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    if (labelHit) {
      const dir = pointerDirRef.current;
      options.onJiggle(labelHit.id, 1.15, dir.x, dir.y, pt.x, pt.y);
      options.onSelectNode(labelHit.id);
      return;
    }
    const hit = hitTestScene(graph, index, visibleEdges, pt, view.k);
    if (hit?.kind === "node") {
      const dir = pointerDirRef.current;
      options.onJiggle(hit.node.id, 1.15, dir.x, dir.y, pt.x, pt.y);
      options.onSelectNode(hit.node.id);
      return;
    }
    if (hit?.kind === "edge") return options.onSelectEdge(hit.edge.id);
    options.onClear();
  };

  const onPointerCancel = () => {
    pressRef.current = null;
    if (dragRef.current?.active) {
      setDragging(false);
      sim.releasePinnedNode();
      options.onWakePhysics();
    }
    dragRef.current = null;
    clearHover();
  };

  return {
    hoveredNodeId,
    hoveredEdgeId,
    dragging,
    hoverCursor: hoveredNodeId !== null || hoveredEdgeId !== null,
    tooltipNode,
    tooltipEdge,
    tooltipElRef,
    tooltipPosRef,
    rawPointerRef,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
    onPointerLeave: clearHover,
  };
}
function useAtlasShortcuts(options: {
  readonly onTidy: () => void;
  readonly onEscape: () => void;
}) {
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextTarget(event.target)) return;
      if (event.key === "Escape") return latest.current.onEscape();
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "t") {
        event.preventDefault();
        latest.current.onTidy();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}

export function AtlasCanvas(props: AtlasCanvasProps) {
  const { probe, graph, index, findingsIndex, layoutKey, panelOpen } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const folderLabelsRef = useRef<readonly PlacedFolderLabel[]>([]);
  const size = useCanvasSize(wrapRef);
  const palette = useCanvasPalette(wrapRef);
  const hooks = useRef<CameraHooks>({
    onContext: () => undefined,
    onDismiss: () => undefined,
    onViewChange: (nextView) => jellyRef.current.paintWithView(nextView),
  });
  const camera = useCamera(wrapRef, graph.scene, panelOpen, hooks, layoutKey, ATLAS_ZOOM);
  const jellyRef = useRef<{
    triggerJiggle: (
      id: string,
      amp?: number,
      dirX?: number,
      dirY?: number,
      impactX?: number,
      impactY?: number,
    ) => void;
    stirCell: (id: string, vx: number, vy: number) => void;
    paintWithView: (nextView: View) => void;
  }>({
    triggerJiggle: () => undefined,
    stirCell: () => undefined,
    paintWithView: () => undefined,
  });

  useEffect(() => {
    if (!probe) return;
    probe.current = {
      centerOn: (rect, minZoom = CENTER_MIN_ZOOM) => camera.centerOn(rect, minZoom),
      fitRect: (rect) => camera.fitRect(rect),
      frameTourRect: (rect) => {
        const view = camera.live.current;
        const panelW = panelOpen ? 360 : 0;
        const visibleW = Math.max(200, size.width - panelW);
        const marginX = visibleW * 0.1;
        const marginY = size.height * 0.1;
        const sx1 = view.x + rect.x * view.k;
        const sy1 = view.y + rect.y * view.k;
        const sx2 = view.x + (rect.x + rect.width) * view.k;
        const sy2 = view.y + (rect.y + rect.height) * view.k;
        if (
          sx1 >= marginX &&
          sx2 <= visibleW - marginX &&
          sy1 >= marginY &&
          sy2 <= size.height - marginY &&
          view.k >= 0.04 &&
          view.k <= 0.85
        ) {
          return;
        }
        const span = Math.max(rect.width, rect.height);
        const pad = Math.max(480, span * 0.35);
        const paddedW = rect.width + pad * 2;
        const paddedH = rect.height + pad * 2;
        const sceneW = graph.scene.bounds.width;
        const sceneH = graph.scene.bounds.height;
        if (sceneW > 0 && sceneH > 0 && paddedW >= sceneW * 0.95 && paddedH >= sceneH * 0.95) {
          camera.fit();
          return;
        }
        camera.fitRect({
          x: rect.x - pad,
          y: rect.y - pad,
          width: paddedW,
          height: paddedH,
        });
      },
      fit: () => camera.fit(),
    };
    return () => {
      probe.current = null;
    };
  }, [
    probe,
    camera.centerOn,
    camera.fitRect,
    camera.fit,
    camera.live,
    panelOpen,
    size.width,
    size.height,
    graph.scene.bounds.width,
    graph.scene.bounds.height,
  ]);

  const activateNode = useCallback(
    (id: string, rect: Rect) => {
      props.onSelectNode(id);
      if (index.hullById.has(id)) camera.fitRect(rect);
      else camera.centerOn(rect, CENTER_MIN_ZOOM);
    },
    [props.onSelectNode, index, camera.fitRect, camera.centerOn],
  );

  useAtlasShortcuts({
    onTidy: () => {
      props.onTidy();
      camera.fit();
    },
    onEscape: props.onClear,
  });

  const pointer = useAtlasPointer({
    canvasRef,
    folderLabelsRef,
    liveView: camera.live,
    panning: camera.panning,
    graph,
    sim: props.sim,
    index,
    visibleEdges: props.visibleEdges,
    onWakePhysics: props.onWakePhysics,
    onJiggle: (id, amp, dirX, dirY, impactX, impactY) =>
      jellyRef.current.triggerJiggle(id, amp, dirX, dirY, impactX, impactY),
    onStir: (id, vx, vy) => jellyRef.current.stirCell(id, vx, vy),
    onSelectNode: props.onSelectNode,
    onSelectEdge: props.onSelectEdge,
    onClear: props.onClear,
  });

  const tooltipKey = pointer.tooltipNode?.id ?? pointer.tooltipEdge?.id ?? null;
  useLayoutEffect(() => {
    const tipEl = pointer.tooltipElRef.current;
    const canvas = canvasRef.current;
    if (!tooltipKey || !tipEl || !canvas) return;
    const rect = canvas.getBoundingClientRect();
    const { x: px, y: py } = pointer.rawPointerRef.current;
    const pos = clampTooltipPos(px, py, rect.width, rect.height, tipEl);
    pointer.tooltipPosRef.current = pos;
    tipEl.style.transform = `translate3d(${pos.x}px, ${pos.y}px, 0)`;
  }, [tooltipKey, pointer.tooltipElRef, pointer.rawPointerRef, pointer.tooltipPosRef]);

  jellyRef.current = useJellyCanvas(canvasRef, folderLabelsRef, camera.live, palette, size, {
    graph,
    index,
    highlightedNodes: props.highlightedNodes,
    directMatchedNodes: props.directMatchedNodes,
    selectedNodeId: props.selectedNodeId,
    hoveredNodeId: pointer.hoveredNodeId,
    selectedEdgeId: props.selectedEdgeId,
    hoveredEdgeId: pointer.hoveredEdgeId,
    visibleEdges: props.visibleEdges,
    activeIssues: props.activeIssues,
    showTechnical: props.showTechnical,
    storyNodeIds: props.storyNodeIds,
  });

  const handleDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const labelHit = hitTestFolderLabel(
      folderLabelsRef.current,
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    if (labelHit) {
      activateNode(labelHit.id, labelHit.bounds);
      return;
    }
    const view = camera.live.current;
    const pt = toWorld(view, rect, event.clientX, event.clientY);
    const hit = hitTestScene(graph, index, props.visibleEdges, pt, view.k);
    if (hit?.kind !== "node") return;
    activateNode(hit.node.id, hit.node.rect);
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the background pans and clears the selection
    <div
      ref={wrapRef}
      className="atlas-canvas-wrap"
      data-press="none"
      data-panning={camera.panning ? "" : undefined}
      onMouseDown={(event) => {
        if (event.button === 1) event.preventDefault();
      }}
      onAuxClick={(event) => event.preventDefault()}
      onContextMenu={(event) => {
        if (!isTextTarget(event.target)) event.preventDefault();
      }}
      onPointerDown={(event) => {
        const target = event.target instanceof Element ? event.target : null;
        if (target?.closest("[data-no-pan]")) return;
        if ((event.button === 1 || event.button === 2) && !isTextTarget(target)) {
          camera.onPointerDown(event);
          return;
        }
        if (event.button === 0) camera.onPointerDown(event);
      }}
    >
      <canvas
        ref={canvasRef}
        className="atlas-canvas"
        data-press="none"
        style={{ cursor: pointer.dragging ? "grabbing" : pointer.hoverCursor ? "pointer" : "grab" }}
        onPointerDown={pointer.onPointerDown}
        onPointerMove={pointer.onPointerMove}
        onPointerUp={pointer.onPointerUp}
        onPointerCancel={pointer.onPointerCancel}
        onPointerLeave={pointer.onPointerLeave}
        onDoubleClick={handleDoubleClick}
      />
      {pointer.tooltipNode ? (
        (() => {
          const breakdown = findingsIndex
            ? issueBreakdownForNode(findingsIndex, pointer.tooltipNode)
            : [];
          const visibleRows = breakdown.slice(0, 6);
          const extraRows = breakdown.length - visibleRows.length;
          return (
            <div
              ref={pointer.tooltipElRef}
              className="atlas-tooltip float"
              style={{
                transform: `translate3d(${pointer.tooltipPosRef.current.x}px, ${pointer.tooltipPosRef.current.y}px, 0)`,
              }}
              role="status"
            >
              <div className="atlas-tooltip-title">{pointer.tooltipNode.title}</div>
              <div className="atlas-tooltip-meta">
                <span>{canonicalKindLabel(pointer.tooltipNode.kind)}</span>
                {breakdown.length === 0 && pointer.tooltipNode.issues.size > 0 ? (
                  <span className="atlas-tooltip-issue">
                    {pointer.tooltipNode.issues.size}{" "}
                    {pointer.tooltipNode.issues.size === 1 ? "issue" : "issues"}
                  </span>
                ) : null}
              </div>
              {visibleRows.length > 0 ? (
                <div className="atlas-tooltip-breakdown">
                  {visibleRows.map((item) => (
                    <div key={item.key} className="atlas-tooltip-row" data-issue={item.key}>
                      <span className="atlas-tooltip-row-dot" aria-hidden="true" />
                      <span>
                        {item.count} {item.label}
                      </span>
                    </div>
                  ))}
                  {extraRows > 0 ? (
                    <div className="atlas-tooltip-more">+{extraRows} more types</div>
                  ) : null}
                </div>
              ) : null}
            </div>
          );
        })()
      ) : pointer.tooltipEdge ? (
        <div
          ref={pointer.tooltipElRef}
          className="atlas-tooltip float"
          style={{
            transform: `translate3d(${pointer.tooltipPosRef.current.x}px, ${pointer.tooltipPosRef.current.y}px, 0)`,
          }}
          role="status"
        >
          <div className="atlas-tooltip-title">{plainEdgeLabel(pointer.tooltipEdge)}</div>
          <div className="atlas-tooltip-meta">
            <span>
              {index.nodeById.get(pointer.tooltipEdge.from)?.title ?? pointer.tooltipEdge.from} →{" "}
              {index.nodeById.get(pointer.tooltipEdge.to)?.title ?? pointer.tooltipEdge.to}
            </span>
          </div>
        </div>
      ) : null}
      <ZoomBar camera={camera} />
      <HelpBox rows={ATLAS_HELP_ROWS} />
    </div>
  );
}
