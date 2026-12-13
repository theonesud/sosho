import { type RefObject, useCallback, useEffect, useMemo, useRef, useState } from "react";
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
import type { BlastResult } from "../scene/blast";
import { buildGraphRenderIndex, type GraphRenderIndex, hitTestScene } from "../scene/hit-index";
import type { AtlasGraph, AtlasGraphNode } from "../scene/types";
import {
  type CanvasPalette,
  type DrawState,
  drawAtlasScene,
  type PlacedFolderLabel,
  readCanvasPalette,
} from "./atlas-canvas-draw";

export interface AtlasCanvasProbe {
  readonly centerOn: (rect: Rect, minZoom?: number) => void;
}

interface AtlasCanvasProps {
  readonly probe?: RefObject<AtlasCanvasProbe | null>;
  readonly graph: AtlasGraph;
  readonly layoutKey: string;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly traceLensId: string | null;
  readonly selectedEdgeId: string | null;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly blast: BlastResult | null;
  readonly panelOpen: boolean;
  readonly onToggleTraceLens: (id: string) => void;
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
  { action: "Exit lens", keys: ["escape"] },
  { action: "Pan canvas", keys: ["space"] },
];

const ATLAS_ZOOM: ZoomBounds = { min: 0.03, max: 3 };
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

function useAtlasDraw(
  canvasRef: RefObject<HTMLCanvasElement | null>,
  folderLabelsRef: RefObject<readonly PlacedFolderLabel[]>,
  palette: CanvasPalette | null,
  size: { readonly width: number; readonly height: number },
  state: Omit<DrawState, "width" | "height" | "palette">,
) {
  const {
    graph,
    index,
    view,
    highlightedNodes,
    selectedNodeId,
    hoveredNodeId,
    traceLensId,
    selectedEdgeId,
    hoveredEdgeId,
    visibleEdgeIds,
    blast,
  } = state;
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
    folderLabelsRef.current = drawAtlasScene(ctx, {
      graph,
      index,
      view,
      highlightedNodes,
      selectedNodeId,
      hoveredNodeId,
      traceLensId,
      selectedEdgeId,
      hoveredEdgeId,
      visibleEdgeIds,
      blast,
      width: size.width,
      height: size.height,
      palette,
    });
  }, [
    canvasRef,
    folderLabelsRef,
    palette,
    size.width,
    size.height,
    graph,
    index,
    view,
    highlightedNodes,
    selectedNodeId,
    hoveredNodeId,
    traceLensId,
    selectedEdgeId,
    hoveredEdgeId,
    visibleEdgeIds,
    blast,
  ]);
}

function useAtlasPointer(options: {
  readonly canvasRef: RefObject<HTMLCanvasElement | null>;
  readonly folderLabelsRef: RefObject<readonly PlacedFolderLabel[]>;
  readonly liveView: RefObject<View>;
  readonly panning: boolean;
  readonly graph: AtlasGraph;
  readonly index: GraphRenderIndex;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly onSelectNode: (id: string) => void;
  readonly onSelectEdge: (id: string) => void;
  readonly onFitRect: (rect: Rect) => void;
  readonly onClear: () => void;
}) {
  const { canvasRef, folderLabelsRef, liveView, panning, graph, index, visibleEdgeIds } = options;
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [tooltipNode, setTooltipNode] = useState<AtlasGraphNode | null>(null);
  const tooltipElRef = useRef<HTMLDivElement>(null);
  const tooltipPosRef = useRef<Point>({ x: 0, y: 0 });
  const pressRef = useRef<Point | null>(null);
  const applyHoverRef = useRef<(pt: Point) => void>(() => undefined);

  const hoverQueue = useMemo(() => frameQueue<Point>((pt) => applyHoverRef.current(pt)), []);

  const clearHover = useCallback(() => {
    hoverQueue.cancel();
    setHoveredNodeId((prev) => (prev === null ? prev : null));
    setHoveredEdgeId((prev) => (prev === null ? prev : null));
    setTooltipNode((prev) => (prev === null ? prev : null));
  }, [hoverQueue]);

  useEffect(() => {
    if (panning) clearHover();
  }, [panning, clearHover]);

  useEffect(() => {
    return () => hoverQueue.cancel();
  }, [hoverQueue]);

  applyHoverRef.current = (screenPt: Point) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const labelHit = hitTestFolderLabel(
      folderLabelsRef.current,
      screenPt.x - rect.left,
      screenPt.y - rect.top,
    );
    const labelNode = labelHit ? index.nodeById.get(labelHit.id) : undefined;
    if (labelNode) {
      setHoveredNodeId((prev) => (prev === labelNode.id ? prev : labelNode.id));
      setHoveredEdgeId((prev) => (prev === null ? prev : null));
      setTooltipNode((prev) => (prev?.id === labelNode.id ? prev : labelNode));
      return;
    }
    const view = liveView.current;
    const pt = toWorld(view, rect, screenPt.x, screenPt.y);
    const hit = hitTestScene(graph, index, visibleEdgeIds, pt, view.k);
    if (hit?.kind === "node") {
      setHoveredNodeId((prev) => (prev === hit.node.id ? prev : hit.node.id));
      setHoveredEdgeId((prev) => (prev === null ? prev : null));
      setTooltipNode((prev) => (prev?.id === hit.node.id ? prev : hit.node));
      return;
    }
    if (hit?.kind === "edge") {
      setHoveredNodeId((prev) => (prev === null ? prev : null));
      setHoveredEdgeId((prev) => (prev === hit.edge.id ? prev : hit.edge.id));
      setTooltipNode((prev) => (prev === null ? prev : null));
      return;
    }
    setHoveredNodeId((prev) => (prev === null ? prev : null));
    setHoveredEdgeId((prev) => (prev === null ? prev : null));
    setTooltipNode((prev) => (prev === null ? prev : null));
  };

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0) return;
    pressRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (panning) {
      clearHover();
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const tx = event.clientX - rect.left + 12;
    const ty = event.clientY - rect.top + 12;
    tooltipPosRef.current = { x: tx, y: ty };
    if (tooltipElRef.current) {
      tooltipElRef.current.style.transform = `translate3d(${tx}px, ${ty}px, 0)`;
    }
    hoverQueue.push({ x: event.clientX, y: event.clientY });
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const origin = pressRef.current;
    pressRef.current = null;
    if (event.button !== 0 || !origin) return;
    if (panStarted(event.clientX - origin.x, event.clientY - origin.y)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const labelHit = hitTestFolderLabel(
      folderLabelsRef.current,
      event.clientX - rect.left,
      event.clientY - rect.top,
    );
    if (labelHit) {
      options.onSelectNode(labelHit.id);
      options.onFitRect(labelHit.bounds);
      return;
    }
    const view = liveView.current;
    const pt = toWorld(view, rect, event.clientX, event.clientY);
    const hit = hitTestScene(graph, index, visibleEdgeIds, pt, view.k);
    if (hit?.kind === "node") {
      options.onSelectNode(hit.node.id);
      if (hit.node.kind === "folder") options.onFitRect(hit.node.rect);
      return;
    }
    if (hit?.kind === "edge") return options.onSelectEdge(hit.edge.id);
    options.onClear();
  };

  const onPointerCancel = () => {
    pressRef.current = null;
    clearHover();
  };

  return {
    hoveredNodeId,
    hoveredEdgeId,
    hoverCursor: hoveredNodeId !== null || hoveredEdgeId !== null,
    tooltipNode,
    tooltipElRef,
    tooltipPosRef,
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
  const { probe, graph, layoutKey, panelOpen } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const folderLabelsRef = useRef<readonly PlacedFolderLabel[]>([]);
  const size = useCanvasSize(wrapRef);
  const palette = useCanvasPalette(wrapRef);
  const index = useMemo(() => buildGraphRenderIndex(graph), [graph]);
  const hooks = useRef<CameraHooks>({ onContext: () => undefined, onDismiss: () => undefined });
  const camera = useCamera(wrapRef, graph.scene, panelOpen, hooks, layoutKey, ATLAS_ZOOM);

  useEffect(() => {
    if (!probe) return;
    probe.current = {
      centerOn: (rect, minZoom = CENTER_MIN_ZOOM) => camera.centerOn(rect, minZoom),
    };
    return () => {
      probe.current = null;
    };
  }, [probe, camera.centerOn]);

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
    index,
    visibleEdgeIds: props.visibleEdgeIds,
    onSelectNode: props.onSelectNode,
    onSelectEdge: props.onSelectEdge,
    onFitRect: camera.fitRect,
    onClear: props.onClear,
  });

  useAtlasDraw(canvasRef, folderLabelsRef, palette, size, {
    graph,
    index,
    view: camera.view,
    highlightedNodes: props.highlightedNodes,
    selectedNodeId: props.selectedNodeId,
    hoveredNodeId: pointer.hoveredNodeId,
    traceLensId: props.traceLensId,
    selectedEdgeId: props.selectedEdgeId,
    hoveredEdgeId: pointer.hoveredEdgeId,
    visibleEdgeIds: props.visibleEdgeIds,
    blast: props.blast,
  });

  const handleDoubleClick = (event: React.MouseEvent<HTMLCanvasElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const view = camera.live.current;
    const pt = toWorld(view, rect, event.clientX, event.clientY);
    const hit = hitTestScene(graph, index, props.visibleEdgeIds, pt, view.k);
    if (hit?.kind !== "node") return;
    props.onToggleTraceLens(hit.node.id);
    camera.centerOn(
      hit.node.rect,
      hit.node.kind === "folder" || hit.node.kind === "file" ? 0.72 : CENTER_MIN_ZOOM,
    );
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
        style={{ cursor: pointer.hoverCursor ? "pointer" : "grab" }}
        onPointerDown={pointer.onPointerDown}
        onPointerMove={pointer.onPointerMove}
        onPointerUp={pointer.onPointerUp}
        onPointerCancel={pointer.onPointerCancel}
        onPointerLeave={pointer.onPointerLeave}
        onDoubleClick={handleDoubleClick}
      />
      {pointer.tooltipNode && (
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
            <span>{pointer.tooltipNode.subtitle || pointer.tooltipNode.kind}</span>
            {pointer.tooltipNode.issues.size > 0 && (
              <span className="atlas-tooltip-issue">
                {pointer.tooltipNode.issues.size}{" "}
                {pointer.tooltipNode.issues.size === 1 ? "issue" : "issues"}
              </span>
            )}
          </div>
        </div>
      )}
      <ZoomBar camera={camera} />
      <HelpBox rows={ATLAS_HELP_ROWS} />
      <AtlasLegend />
    </div>
  );
}
