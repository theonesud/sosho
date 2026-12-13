import { type RefObject, useCallback, useEffect, useRef, useState } from "react";
import { isTextTarget, zoomKey } from "../../../shell/canvas/camera-input";
import { HelpBox, type HelpRow } from "../../../shell/canvas/help-box";
import type { Point, Rect } from "../../../shell/canvas/scene";
import { IconTip } from "../../../shell/ui/primitives";
import type { BlastResult } from "../scene/blast";
import type { AtlasGraph, AtlasLocalOverrides, AtlasNodeKind } from "../scene/types";
import {
  type CameraView,
  type CanvasPalette,
  drawAtlasScene,
  hitTestEdge,
  hitTestNode,
  readCanvasPalette,
} from "./atlas-canvas-draw";
import { AtlasContextMenu, type AtlasMenuState } from "./atlas-context-menu";

export interface AtlasCanvasProbe {
  readonly centerOn: (rect: Rect) => void;
}

interface AtlasCanvasProps {
  readonly probe?: RefObject<AtlasCanvasProbe | null>;
  readonly graph: AtlasGraph;
  readonly layoutKey: string;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly visibleEdgeIds: ReadonlySet<string>;
  readonly blast: BlastResult | null;
  readonly panelOpen: boolean;
  readonly visibleKinds: ReadonlySet<AtlasNodeKind>;
  readonly localOverrides: AtlasLocalOverrides;
  readonly childKindCounts: ReadonlyMap<string, Readonly<Record<AtlasNodeKind, number>>>;
  readonly blastEnabled: boolean;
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
  { action: "Fit all", keys: ["shift+1"] },
  { action: "Tidy layout", keys: ["t"] },
  { action: "Clear selection", keys: ["escape"] },
  { action: "Pan canvas", keys: ["space"] },
];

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

function useAtlasShortcuts(options: {
  readonly onZoomIn: () => void;
  readonly onZoomOut: () => void;
  readonly onResetZoom: () => void;
  readonly onFit: () => void;
  readonly onTidy: () => void;
  readonly onEscape: () => void;
  readonly onSpaceChange: (held: boolean) => void;
}) {
  const latest = useRef(options);
  latest.current = options;

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isTextTarget(event.target)) return;
      if (event.code === "Space") return latest.current.onSpaceChange(true);
      if (event.key === "Escape") return latest.current.onEscape();
      const zoom = zoomKey(event);
      if (zoom) {
        event.preventDefault();
        if (zoom === "in") return latest.current.onZoomIn();
        if (zoom === "out") return latest.current.onZoomOut();
        return zoom === "reset" ? latest.current.onResetZoom() : latest.current.onFit();
      }
      if (!event.metaKey && !event.ctrlKey && !event.altKey && event.key.toLowerCase() === "t") {
        event.preventDefault();
        latest.current.onTidy();
      }
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === "Space") latest.current.onSpaceChange(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, []);
}

export function AtlasCanvas(props: AtlasCanvasProps) {
  const {
    probe,
    graph,
    layoutKey,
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
  const [menu, setMenu] = useState<AtlasMenuState | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const lastLayoutKeyRef = useRef<string | null>(null);

  const fitGraph = useCallback(() => {
    setView(fitCamera(graph.scene.bounds, size.width, size.height));
  }, [graph.scene.bounds, size.width, size.height]);

  useEffect(() => {
    if (size.width <= 0 || size.height <= 0) return;
    if (lastLayoutKeyRef.current !== layoutKey) {
      lastLayoutKeyRef.current = layoutKey;
      fitGraph();
    }
  }, [size.width, size.height, layoutKey, fitGraph]);

  const centerOnRect = useCallback(
    (rect: Rect) => {
      const panelOffset = panelOpen ? 180 : 0;
      const targetK = Math.max(view.k, 0.85);
      setView({
        k: targetK,
        x: Math.round((size.width - panelOffset) / 2 - (rect.x + rect.width / 2) * targetK),
        y: Math.round(size.height / 2 - (rect.y + rect.height / 2) * targetK),
      });
    },
    [panelOpen, size.width, size.height, view.k],
  );

  useEffect(() => {
    if (!probe) return;
    probe.current = { centerOn: centerOnRect };
    return () => {
      probe.current = null;
    };
  }, [probe, centerOnRect]);

  const zoomAt = useCallback((factor: number, cx: number, cy: number) => {
    setView((prev) => {
      const nextK = Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, prev.k * factor));
      const ratio = nextK / prev.k;
      return { k: nextK, x: cx - (cx - prev.x) * ratio, y: cy - (cy - prev.y) * ratio };
    });
  }, []);

  useAtlasShortcuts({
    onZoomIn: () => zoomAt(1.25, size.width / 2, size.height / 2),
    onZoomOut: () => zoomAt(0.8, size.width / 2, size.height / 2),
    onResetZoom: () => zoomAt(1 / view.k, size.width / 2, size.height / 2),
    onFit: fitGraph,
    onTidy: props.onTidy,
    onEscape: () => (menu ? setMenu(null) : props.onClear()),
    onSpaceChange: setSpaceHeld,
  });

  const pointer = useAtlasPointer(
    view,
    setView,
    graph,
    visibleEdgeIds,
    props.onSelectNode,
    props.onSelectEdge,
    () => {
      setMenu(null);
      props.onClear();
    },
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

  return (
    <div ref={wrapRef} className="atlas-canvas-wrap" data-press="none">
      <canvas
        ref={canvasRef}
        className="atlas-canvas"
        style={{ cursor: spaceHeld ? "grab" : pointer.hoverCursor ? "pointer" : "grab" }}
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
        onContextMenu={(event) => {
          event.preventDefault();
          const rect = event.currentTarget.getBoundingClientRect();
          const hitNode = hitTestNode(
            graph.nodes,
            toWorldPoint(view, rect, event.clientX, event.clientY),
          );
          if (hitNode) props.onSelectNode(hitNode.id);
          setMenu({ x: event.clientX - rect.left, y: event.clientY - rect.top, node: hitNode });
        }}
      />
      <AtlasContextMenu
        menu={menu}
        visibleKinds={props.visibleKinds}
        localOverrides={props.localOverrides}
        childKindCounts={props.childKindCounts}
        blastEnabled={props.blastEnabled}
        onToggleBlast={props.onToggleBlast}
        onToggleLocalKind={props.onToggleLocalKind}
        onClearLocalOverrides={props.onClearLocalOverrides}
        onCenterNode={(node) => centerOnRect(node.rect)}
        onTidy={props.onTidy}
        onFit={fitGraph}
        onClearFilters={props.onClearFilters}
        onClose={() => setMenu(null)}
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
      <div className="atlas-bottom-left" data-no-pan="">
        <HelpBox rows={ATLAS_HELP_ROWS} />
        <AtlasLegend />
      </div>
    </div>
  );
}
