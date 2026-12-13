import { type RefObject, useEffect, useMemo, useRef, useState } from "react";
import {
  type CameraHooks,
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
import type { BlastResult } from "../scene/blast";
import { buildAtlasGraphFromSim, PhysicsSimulation, type RawNode } from "../scene/physics";
import type { WorkerRequest, WorkerResponse } from "../scene/physics-worker";
import type {
  AtlasGraph,
  AtlasGraphNode,
  AtlasLocalOverrides,
  AtlasNodeKind,
  AtlasZoomScale,
} from "../scene/types";
import {
  type CanvasPalette,
  drawAtlasScene,
  hitTestEdge,
  hitTestHull,
  hitTestNode,
  readCanvasPalette,
  scaleForZoom,
} from "./atlas-canvas-draw";
import { AtlasContextMenu, type AtlasMenuState } from "./atlas-context-menu";

export interface AtlasCanvasProbe {
  readonly centerOn: (rect: Rect, minZoom?: number) => void;
  readonly jumpToScale: (scale: AtlasZoomScale, focusRect?: Rect) => void;
}

interface AtlasCanvasProps {
  readonly probe?: RefObject<AtlasCanvasProbe | null>;
  readonly graph: AtlasGraph;
  readonly layoutKey: string;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly hoveredNodeId: string | null;
  readonly traceLensId: string | null;
  readonly selectedEdgeId: string | null;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly blast: BlastResult | null;
  readonly panelOpen: boolean;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly localOverrides: AtlasLocalOverrides;
  readonly childKindCounts: ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>>;
  readonly blastEnabled: boolean;
  readonly onHoverNode: (id: string | null) => void;
  readonly onToggleTraceLens: (id: string) => void;
  readonly onScaleChange: (scale: AtlasZoomScale) => void;
  readonly onToggleBlast: () => void;
  readonly onToggleLocalKind: (nodeId: string, kind: AtlasNodeKind, fallback: boolean) => void;
  readonly onClearLocalOverrides: (nodeId?: string) => void;
  readonly onTidy: () => void;
  readonly onClearFilters: () => void;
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
  { action: "Exit lens", keys: ["escape"] },
  { action: "Pan canvas", keys: ["space"] },
];

const ATLAS_ZOOM: ZoomBounds = { min: 0.12, max: 3 };
const CENTER_MIN_ZOOM = 1.15;

function AtlasLegend() {
  return (
    <div className="atlas-legend float" data-no-pan="" role="note" aria-label="Canvas legend">
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="folder" />
        Folder
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="file" />
        File
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-shape atlas-shape-class" />
        Class
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-shape atlas-shape-fn" />
        Function
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-shape atlas-shape-var" />
        Variable
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-tone="danger" />
        Error
      </span>
    </div>
  );
}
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

function toRawNodes(nodes: readonly AtlasGraphNode[]): RawNode[] {
  return nodes.map(({ rect: _r, ...rest }) => rest);
}

function usePhysicsGraph(graph: AtlasGraph) {
  const [liveGraph, setLiveGraph] = useState<AtlasGraph>(graph);
  const simRef = useRef<PhysicsSimulation | null>(null);
  const workerRef = useRef<Worker | null>(null);

  useEffect(() => {
    setLiveGraph(graph);
    const rawNodes = toRawNodes(graph.nodes);
    const sim = new PhysicsSimulation(rawNodes, graph.depEdges);
    const initialBuf = new Float32Array(rawNodes.length * 2);
    for (let i = 0; i < graph.nodes.length; i += 1) {
      const n = graph.nodes[i];
      if (!n) continue;
      initialBuf[i * 2] = n.rect.x + n.rect.width / 2;
      initialBuf[i * 2 + 1] = n.rect.y + n.rect.height / 2;
    }
    sim.applyPositionsBuffer(initialBuf);
    sim.settled = true;
    simRef.current = sim;

    if (typeof Worker === "undefined") return;
    const worker = new Worker(new URL("../scene/physics-worker.ts", import.meta.url), {
      type: "module",
    });
    workerRef.current = worker;
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      if (event.data.type !== "positions" || !simRef.current) return;
      simRef.current.applyPositionsBuffer(event.data.buffer);
      setLiveGraph(buildAtlasGraphFromSim(simRef.current));
    };
    const initMsg: WorkerRequest = {
      type: "init",
      rawNodes,
      depEdges: graph.depEdges,
      initialPositions: initialBuf,
    };
    worker.postMessage(initMsg);
    return () => {
      worker.postMessage({ type: "stop" } satisfies WorkerRequest);
      worker.terminate();
      workerRef.current = null;
    };
  }, [graph]);

  const send = (msg: WorkerRequest) => {
    if (workerRef.current) {
      workerRef.current.postMessage(msg);
      return;
    }
    const sim = simRef.current;
    if (!sim) return;
    if (msg.type === "dragNode") sim.dragNode(msg.id, msg.x, msg.y);
    else if (msg.type === "dragContainer") sim.dragContainer(msg.id, msg.dx, msg.dy);
    else if (msg.type === "releaseDrag") sim.releaseDrag(msg.id);
    else if (msg.type === "tidy") sim.settle(60);
    sim.step(0.28);
    setLiveGraph(buildAtlasGraphFromSim(sim));
  };

  return { liveGraph, send };
}
function useAtlasDraw(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  palette: CanvasPalette | null,
  size: { readonly width: number; readonly height: number },
  state: Omit<Parameters<typeof drawAtlasScene>[1], "width" | "height" | "palette">,
) {
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !palette || size.width <= 0 || size.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const targetWidth = Math.round(size.width * dpr);
    const targetHeight = Math.round(size.height * dpr);
    if (canvas.width !== targetWidth) canvas.width = targetWidth;
    if (canvas.height !== targetHeight) canvas.height = targetHeight;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawAtlasScene(ctx, { ...state, width: size.width, height: size.height, palette });
  }, [canvasRef, palette, size.width, size.height, state]);
}

type DragState =
  | { readonly kind: "node"; readonly id: string; readonly origin: Point }
  | { readonly kind: "container"; readonly id: string; readonly origin: Point; lastWorld: Point };

interface TooltipState {
  readonly x: number;
  readonly y: number;
  readonly node: AtlasGraphNode;
}

function useAtlasPointer(
  liveView: RefObject<View>,
  panning: boolean,
  graph: AtlasGraph,
  visibleEdgeIds: ReadonlySet<string>,
  sendPhysics: (msg: WorkerRequest) => void,
  onHoverNode: (id: string | null) => void,
  onSelectNode: (id: string) => void,
  onSelectEdge: (id: string) => void,
  onClear: () => void,
) {
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [hoverCursor, setHoverCursor] = useState(false);
  const [tooltip, setTooltip] = useState<TooltipState | null>(null);
  const pressRef = useRef<{ readonly x: number; readonly y: number } | null>(null);
  const dragRef = useRef<DragState | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const worldPt = toWorld(liveView.current, rect, event.clientX, event.clientY);
    const hitSym = hitTestNode(graph.nodes, worldPt);
    if (hitSym) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        kind: "node",
        id: hitSym.id,
        origin: { x: event.clientX, y: event.clientY },
      };
      return;
    }
    const hitHull = hitTestHull(graph.hulls, worldPt);
    if (hitHull) {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
      dragRef.current = {
        kind: "container",
        id: hitHull.id,
        origin: { x: event.clientX, y: event.clientY },
        lastWorld: worldPt,
      };
      return;
    }
    pressRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const view = liveView.current;
    const pt = toWorld(view, rect, event.clientX, event.clientY);
    const drag = dragRef.current;
    if (drag) {
      if (drag.kind === "node") {
        sendPhysics({ type: "dragNode", id: drag.id, x: pt.x, y: pt.y });
      } else {
        const dx = pt.x - drag.lastWorld.x;
        const dy = pt.y - drag.lastWorld.y;
        drag.lastWorld = pt;
        sendPhysics({ type: "dragContainer", id: drag.id, dx, dy });
      }
      setTooltip(null);
      return;
    }
    if (panning) return;
    const hitSym = hitTestNode(graph.nodes, pt);
    if (hitSym) {
      setHoveredEdgeId(null);
      setHoverCursor(true);
      onHoverNode(hitSym.id);
      setTooltip({
        x: event.clientX - rect.left + 12,
        y: event.clientY - rect.top + 12,
        node: hitSym,
      });
      return;
    }
    const hitEdge = hitTestEdge(graph, visibleEdgeIds, pt, 8 / view.k);
    if (hitEdge) {
      onHoverNode(null);
      setHoveredEdgeId(hitEdge.id);
      setHoverCursor(true);
      setTooltip(null);
      return;
    }
    const hitHull = hitTestHull(graph.hulls, pt);
    onHoverNode(hitHull?.id ?? null);
    setHoveredEdgeId(null);
    setHoverCursor(hitHull !== null);
    if (hitHull) {
      const hullNode = graph.nodes.find((n) => n.id === hitHull.id);
      setTooltip(
        hullNode
          ? { x: event.clientX - rect.left + 12, y: event.clientY - rect.top + 12, node: hullNode }
          : null,
      );
      return;
    }
    setTooltip(null);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag) {
      dragRef.current = null;
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId);
      }
      sendPhysics(
        drag.kind === "node" ? { type: "releaseDrag", id: drag.id } : { type: "releaseDrag" },
      );
      if (!panStarted(event.clientX - drag.origin.x, event.clientY - drag.origin.y)) {
        onSelectNode(drag.id);
      }
      return;
    }
    const origin = pressRef.current;
    pressRef.current = null;
    if (event.button !== 0 || !origin) return;
    if (panStarted(event.clientX - origin.x, event.clientY - origin.y)) return;
    const view = liveView.current;
    const pt = toWorld(
      view,
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    const hitSym = hitTestNode(graph.nodes, pt);
    if (hitSym) return onSelectNode(hitSym.id);
    const hitHull = hitTestHull(graph.hulls, pt);
    if (hitHull) return onSelectNode(hitHull.id);
    const hitEdge = hitTestEdge(graph, visibleEdgeIds, pt, 8 / view.k);
    if (hitEdge) return onSelectEdge(hitEdge.id);
    onClear();
  };

  const onPointerCancel = () => {
    pressRef.current = null;
    if (dragRef.current) {
      dragRef.current = null;
      sendPhysics({ type: "releaseDrag" });
    }
  };

  return {
    hoveredEdgeId,
    hoverCursor,
    tooltip,
    onPointerDown,
    onPointerMove,
    onPointerUp,
    onPointerCancel,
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
  const { probe, graph, layoutKey, panelOpen, onScaleChange } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(wrapRef);
  const palette = useCanvasPalette(wrapRef);
  const [menu, setMenu] = useState<AtlasMenuState | null>(null);
  const { liveGraph, send } = usePhysicsGraph(graph);
  const hooks = useRef<CameraHooks>({ onContext: () => undefined, onDismiss: () => undefined });
  const camera = useCamera(wrapRef, liveGraph.scene, panelOpen, hooks, layoutKey, ATLAS_ZOOM);

  const liveScale = scaleForZoom(camera.view.k);
  useEffect(() => {
    onScaleChange(liveScale);
  }, [liveScale, onScaleChange]);

  hooks.current = {
    onDismiss: () => setMenu(null),
    onContext: (point) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const worldPt = toWorld(camera.live.current, rect, point.x, point.y);
      const hitSym = hitTestNode(liveGraph.nodes, worldPt);
      const hitHull = hitSym ? null : hitTestHull(liveGraph.hulls, worldPt);
      const targetNode =
        hitSym ?? (hitHull ? (liveGraph.nodes.find((n) => n.id === hitHull.id) ?? null) : null);
      if (targetNode) props.onSelectNode(targetNode.id);
      setMenu({ x: point.x - rect.left, y: point.y - rect.top, node: targetNode });
    },
  };

  const boundsCenter = useMemo<Rect>(
    () => ({
      x: liveGraph.scene.bounds.x + liveGraph.scene.bounds.width / 2 - 40,
      y: liveGraph.scene.bounds.y + liveGraph.scene.bounds.height / 2 - 40,
      width: 80,
      height: 80,
    }),
    [liveGraph.scene.bounds],
  );

  useEffect(() => {
    if (!probe) return;
    probe.current = {
      centerOn: (rect, minZoom = CENTER_MIN_ZOOM) => camera.centerOn(rect, minZoom),
      jumpToScale: (scale, focusRect) => {
        if (scale === "overview") {
          camera.fit();
          return;
        }
        const target = focusRect ?? boundsCenter;
        camera.centerOn(target, scale === "files" ? 0.65 : 1.25);
      },
    };
    return () => {
      probe.current = null;
    };
  }, [probe, camera.centerOn, camera.fit, boundsCenter]);

  useAtlasShortcuts({
    onTidy: () => {
      send({ type: "tidy" });
      props.onTidy();
    },
    onEscape: () => (menu ? setMenu(null) : props.onClear()),
  });

  const pointer = useAtlasPointer(
    camera.live,
    camera.panning,
    liveGraph,
    props.visibleEdgeIds,
    send,
    props.onHoverNode,
    props.onSelectNode,
    props.onSelectEdge,
    () => {
      setMenu(null);
      props.onClear();
    },
  );

  useAtlasDraw(canvasRef, palette, size, {
    graph: liveGraph,
    view: camera.view,
    highlightedNodes: props.highlightedNodes,
    selectedNodeId: props.selectedNodeId,
    hoveredNodeId: props.hoveredNodeId,
    traceLensId: props.traceLensId,
    selectedEdgeId: props.selectedEdgeId,
    hoveredEdgeId: pointer.hoveredEdgeId,
    visibleEdgeIds: props.visibleEdgeIds,
    blast: props.blast,
  });

  const handleDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const pt = toWorld(camera.live.current, rect, event.clientX, event.clientY);
    const hitSym = hitTestNode(liveGraph.nodes, pt);
    if (hitSym) {
      props.onToggleTraceLens(hitSym.id);
      camera.centerOn(hitSym.rect, CENTER_MIN_ZOOM);
      return;
    }
    const hitHull = hitTestHull(liveGraph.hulls, pt);
    if (hitHull) {
      props.onToggleTraceLens(hitHull.id);
      camera.centerOn(hitHull.bounds, 0.72);
    }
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
        setMenu(null);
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
        style={{ cursor: pointer.hoverCursor ? "pointer" : "grab" }}
        onPointerDown={pointer.onPointerDown}
        onPointerMove={pointer.onPointerMove}
        onPointerUp={pointer.onPointerUp}
        onPointerCancel={pointer.onPointerCancel}
        onDoubleClick={handleDoubleClick}
      />
      {pointer.tooltip && (
        <div
          className="atlas-tooltip float"
          style={{ left: pointer.tooltip.x, top: pointer.tooltip.y }}
          role="status"
        >
          <div className="atlas-tooltip-title">{pointer.tooltip.node.title}</div>
          <div className="atlas-tooltip-meta">
            <span>{pointer.tooltip.node.subtitle || pointer.tooltip.node.kind}</span>
            {pointer.tooltip.node.issues.size > 0 && (
              <span className="atlas-tooltip-issue">
                {pointer.tooltip.node.issues.size}{" "}
                {pointer.tooltip.node.issues.size === 1 ? "issue" : "issues"}
              </span>
            )}
          </div>
        </div>
      )}
      <AtlasContextMenu
        menu={menu}
        visibleKinds={props.visibleKinds}
        localOverrides={props.localOverrides}
        childKindCounts={props.childKindCounts}
        blastEnabled={props.blastEnabled}
        onToggleBlast={props.onToggleBlast}
        onToggleLocalKind={props.onToggleLocalKind}
        onClearLocalOverrides={props.onClearLocalOverrides}
        onCenterNode={(node) => camera.centerOn(node.rect, CENTER_MIN_ZOOM)}
        onTidy={() => {
          send({ type: "tidy" });
          props.onTidy();
        }}
        onFit={camera.fit}
        onClearFilters={props.onClearFilters}
        onClose={() => setMenu(null)}
      />
      <ZoomBar camera={camera} />
      <HelpBox rows={ATLAS_HELP_ROWS} />
      <AtlasLegend />
    </div>
  );
}
