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
} from "../../../shell/canvas/camera";
import { CameraControls } from "../../../shell/canvas/camera-controls";
import { isTextTarget } from "../../../shell/canvas/camera-input";
import { HelpBox } from "../../../shell/canvas/help-box";
import type { Point, Rect } from "../../../shell/canvas/scene";
import { useRunners } from "../../../shell/commands/registry";
import { type CardSpec, NodeCard } from "../../../shell/inspector/node-card";
import { plainEdgeLabel } from "../model/business-copy";
import {
  type FindingsIndex,
  findingsLine,
  issueBreakdownForNode,
  nodeTotals,
} from "../model/findings-index";
import { canonicalKindLabel } from "../model/labels";
import { type GraphRenderIndex, hitTestScene } from "../scene/hit-index";
import { ROOT_ID } from "../scene/layout";
import type { PhysicsSimulation } from "../scene/physics";
import type { AtlasGraph, AtlasGraphEdge, AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { type CanvasPalette, type PlacedFolderLabel, readCanvasPalette } from "./atlas-canvas-draw";
import { atlasZoomBounds } from "./atlas-canvas-perf";
import { useJellyCanvas } from "./use-jelly-canvas";

export interface AtlasCanvasProbe {
  readonly centerOn: (rect: Rect, minZoom?: number) => void;
  readonly fitRect: (rect: Rect) => void;
  readonly frameTourRect: (rect: Rect) => void;
  readonly fit: () => void;
  readonly getView: () => View;
  readonly setView: (view: View) => void;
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
  readonly card: CardSpec | null;
  readonly onWakePhysics: () => void;
  readonly onTidy: () => void;
  readonly onSelectNode: (id: string) => void;
  readonly onSelectEdge: (id: string) => void;
  readonly onClear: () => void;
}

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

interface Avoid {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

function cardAvoid(canvas: HTMLElement): Avoid | null {
  const card = canvas.parentElement?.querySelector(".node-card");
  if (!card) return null;
  const wrap = canvas.getBoundingClientRect();
  const box = card.getBoundingClientRect();
  return {
    left: box.left - wrap.left,
    top: box.top - wrap.top,
    right: box.right - wrap.left,
    bottom: box.bottom - wrap.top,
  };
}

function clampTooltipPos(
  px: number,
  py: number,
  wrapW: number,
  wrapH: number,
  tipEl: HTMLDivElement | null,
  avoid: Avoid | null,
): Point {
  const tipW = tipEl?.offsetWidth ?? 220;
  const tipH = tipEl?.offsetHeight ?? 96;
  const gap = 12;
  const margin = 8;
  const clampX = (x: number) =>
    Math.max(margin, Math.min(x, Math.max(margin, wrapW - tipW - margin)));
  const clampY = (y: number) =>
    Math.max(margin, Math.min(y, Math.max(margin, wrapH - tipH - margin)));
  let tx = px + gap;
  if (tx + tipW > wrapW - margin) tx = px - tipW - gap;
  let ty = py + gap;
  if (ty + tipH > wrapH - margin) ty = py - tipH - gap;
  const pos = { x: clampX(tx), y: clampY(ty) };
  if (!avoid) return pos;
  const hits = (x: number, y: number) =>
    x < avoid.right && x + tipW > avoid.left && y < avoid.bottom && y + tipH > avoid.top;
  if (!hits(pos.x, pos.y)) return pos;
  const candidates = [
    { x: clampX(px - tipW - gap), y: pos.y },
    { x: pos.x, y: clampY(py - tipH - gap) },
    { x: clampX(px - tipW - gap), y: clampY(py - tipH - gap) },
    { x: clampX(avoid.left - tipW - margin), y: pos.y },
    { x: clampX(avoid.right + margin), y: pos.y },
  ];
  return candidates.find((c) => !hits(c.x, c.y)) ?? pos;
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
    const pos = clampTooltipPos(
      px,
      py,
      rect.width,
      rect.height,
      tooltipElRef.current,
      cardAvoid(event.currentTarget),
    );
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
function useAtlasShortcuts(options: { readonly onTidy: () => void }) {
  const latest = useRef(options);
  latest.current = options;
  useRunners({ "atlas.tidy": { run: options.onTidy } });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextTarget(event.target)) return;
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
  const { probe, graph, index, findingsIndex, layoutKey } = props;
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
  const zoomBounds = useMemo(() => atlasZoomBounds(graph.scene.bounds), [graph.scene.bounds]);
  const memory = useMemo(() => ({ section: "atlas", scope: layoutKey }), [layoutKey]);
  const camera = useCamera(wrapRef, graph.scene, hooks, layoutKey, zoomBounds, memory);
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
      getView: () => camera.live.current,
      setView: (target) => camera.viewTo(target),
      frameTourRect: (rect) => {
        const view = camera.live.current;
        const visibleW = Math.max(200, size.width);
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
    camera.viewTo,
    camera.fit,
    camera.live,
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
    const pos = clampTooltipPos(px, py, rect.width, rect.height, tipEl, cardAvoid(canvas));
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
          const totalsLine =
            findingsIndex && breakdown.length > 0
              ? findingsLine(nodeTotals(findingsIndex, pointer.tooltipNode))
              : null;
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
                {totalsLine ? <span>{totalsLine}</span> : null}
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
      <CameraControls camera={camera} scene={graph.scene} frame={wrapRef} />
      <HelpBox section="atlas" />
      {props.card ? <NodeCard frame={wrapRef} camera={camera} {...props.card} /> : null}
    </div>
  );
}
