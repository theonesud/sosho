import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import type { Point, Rect } from "../../../shell/canvas/scene";
import { IconTip } from "../../../shell/ui/primitives";
import type { BlastResult } from "../scene/blast";
import type { AtlasGraph } from "../scene/types";
import {
  type CameraView,
  type CanvasPalette,
  drawAtlasScene,
  hitTestEdge,
  hitTestNode,
  readCanvasPalette,
} from "./atlas-canvas-draw";

export interface AtlasCanvasProbe {
  readonly centerOn: (rect: Rect) => void;
}

interface AtlasCanvasProps {
  readonly probe?: RefObject<AtlasCanvasProbe | null>;
  readonly graph: AtlasGraph;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly blast: BlastResult | null;
  readonly panelOpen: boolean;
  readonly onSelectNode: (id: string) => void;
  readonly onSelectEdge: (id: string) => void;
  readonly onClear: () => void;
}

const MIN_ZOOM = 0.04;
const MAX_ZOOM = 3;

function fitCamera(bounds: Rect, width: number, height: number): CameraView {
  if (width <= 0 || height <= 0 || bounds.width <= 0 || bounds.height <= 0) {
    return { x: 0, y: 0, k: 1 };
  }
  const pad = 32;
  const k = Math.max(
    MIN_ZOOM,
    Math.min(1, (width - pad * 2) / bounds.width, (height - pad * 2) / bounds.height),
  );
  return {
    x: Math.round((width - bounds.width * k) / 2),
    y: Math.round((height - bounds.height * k) / 2),
    k,
  };
}

function toWorldPoint(view: CameraView, rect: DOMRect, clientX: number, clientY: number): Point {
  return {
    x: (clientX - rect.left - view.x) / view.k,
    y: (clientY - rect.top - view.y) / view.k,
  };
}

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
        <span className="atlas-dot" data-kind="class" />
        Class
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="function" />
        Function
      </span>
      <span className="atlas-legend-item">
        <span className="atlas-dot" data-kind="variable" />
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
    canvas.width = Math.round(size.width * dpr);
    canvas.height = Math.round(size.height * dpr);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawAtlasScene(ctx, { ...state, width: size.width, height: size.height, palette });
  }, [canvasRef, palette, size.width, size.height, state]);
}

function useAtlasPointer(
  view: CameraView,
  setView: React.Dispatch<React.SetStateAction<CameraView>>,
  graph: AtlasGraph,
  visibleEdgeIds: ReadonlySet<string>,
  onSelectNode: (id: string) => void,
  onSelectEdge: (id: string) => void,
  onClear: () => void,
) {
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [hoverCursor, setHoverCursor] = useState(false);
  const dragRef = useRef<{
    readonly startX: number;
    readonly startY: number;
    readonly baseX: number;
    readonly baseY: number;
    moved: boolean;
  } | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      startX: event.clientX,
      startY: event.clientY,
      baseX: view.x,
      baseY: view.y,
      moved: false,
    };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    if (drag) {
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) drag.moved = true;
      if (drag.moved) setView((prev) => ({ ...prev, x: drag.baseX + dx, y: drag.baseY + dy }));
      return;
    }
    const pt = toWorldPoint(
      view,
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    if (hitTestNode(graph.nodes, pt)) {
      setHoveredEdgeId(null);
      setHoverCursor(true);
      return;
    }
    const hitEdge = hitTestEdge(graph, visibleEdgeIds, pt, 8 / view.k);
    setHoveredEdgeId(hitEdge?.id ?? null);
    setHoverCursor(hitEdge !== null);
  };

  const onPointerUp = (event: React.PointerEvent<HTMLCanvasElement>) => {
    const drag = dragRef.current;
    dragRef.current = null;
    if (drag?.moved) return;
    const pt = toWorldPoint(
      view,
      event.currentTarget.getBoundingClientRect(),
      event.clientX,
      event.clientY,
    );
    const hitNode = hitTestNode(graph.nodes, pt);
    if (hitNode) return onSelectNode(hitNode.id);
    const hitEdge = hitTestEdge(graph, visibleEdgeIds, pt, 8 / view.k);
    if (hitEdge) return onSelectEdge(hitEdge.id);
    onClear();
  };

  return { hoveredEdgeId, hoverCursor, onPointerDown, onPointerMove, onPointerUp };
}

export function AtlasCanvas(props: AtlasCanvasProps) {
  const {
    probe,
    graph,
    highlightedNodes,
    selectedNodeId,
    selectedEdgeId,
    visibleEdgeIds,
    blast,
    panelOpen,
  } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const size = useCanvasSize(wrapRef);
  const palette = useCanvasPalette(wrapRef);
  const [view, setView] = useState<CameraView>({ x: 0, y: 0, k: 0.25 });
  const fittedRef = useRef(false);

  const fitGraph = useCallback(() => {
    setView(fitCamera(graph.scene.bounds, size.width, size.height));
  }, [graph.scene.bounds, size.width, size.height]);

  useEffect(() => {
    if (!fittedRef.current && size.width > 0 && size.height > 0) {
      fittedRef.current = true;
      fitGraph();
    }
  }, [size.width, size.height, fitGraph]);

  useEffect(() => {
    if (!probe) return;
    probe.current = {
      centerOn: (rect: Rect) => {
        const panelOffset = panelOpen ? 180 : 0;
        const targetK = Math.max(view.k, 0.85);
        setView({
          k: targetK,
          x: Math.round((size.width - panelOffset) / 2 - (rect.x + rect.width / 2) * targetK),
          y: Math.round(size.height / 2 - (rect.y + rect.height / 2) * targetK),
        });
      },
    };
    return () => {
      probe.current = null;
    };
  }, [probe, panelOpen, size.width, size.height, view.k]);

  const pointer = useAtlasPointer(
    view,
    setView,
    graph,
    visibleEdgeIds,
    props.onSelectNode,
    props.onSelectEdge,
    props.onClear,
  );
  useAtlasDraw(canvasRef, palette, size, {
    graph,
    view,
    highlightedNodes,
    selectedNodeId,
    selectedEdgeId,
    hoveredEdgeId: pointer.hoveredEdgeId,
    visibleEdgeIds,
    blast,
  });

  const zoomAt = (factor: number, cx: number, cy: number) => {
    setView((prev) => {
      const nextK = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.k * factor));
      const ratio = nextK / prev.k;
      return { k: nextK, x: cx - (cx - prev.x) * ratio, y: cy - (cy - prev.y) * ratio };
    });
  };

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: canvas wrapper handles Escape to clear selection
    <div
      ref={wrapRef}
      className="atlas-canvas-wrap"
      data-press="none"
      onKeyDown={(event) => {
        if (event.key === "Escape") props.onClear();
      }}
    >
      <canvas
        ref={canvasRef}
        className="atlas-canvas"
        style={{ cursor: pointer.hoverCursor ? "pointer" : "grab" }}
        onWheel={(event) => {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          zoomAt(
            event.deltaY < 0 ? 1.12 : 1 / 1.12,
            event.clientX - rect.left,
            event.clientY - rect.top,
          );
        }}
        onPointerDown={pointer.onPointerDown}
        onPointerMove={pointer.onPointerMove}
        onPointerUp={pointer.onPointerUp}
      />
      <div className="cv-zoom" data-no-pan="" role="toolbar" aria-label="Zoom">
        <IconTip
          icon="plus"
          label="Zoom in"
          side="top"
          onClick={() => zoomAt(1.25, size.width / 2, size.height / 2)}
        />
        <IconTip
          icon="minus"
          label="Zoom out"
          side="top"
          onClick={() => zoomAt(0.8, size.width / 2, size.height / 2)}
        />
        <IconTip icon="fit" label="Fit graph" side="top" onClick={fitGraph} />
      </div>
      <AtlasLegend />
    </div>
  );
}
