import { type RefObject, useEffect, useRef, useState } from "react";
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
import type { Rect } from "../../../shell/canvas/scene";
import type { BlastResult } from "../scene/blast";
import type { AtlasGraph, AtlasLocalOverrides, AtlasNodeKind } from "../scene/types";
import {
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

const ATLAS_ZOOM: ZoomBounds = { min: 0.04, max: 3 };
const CENTER_MIN_ZOOM = 0.85;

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

function useAtlasPointer(
  liveView: RefObject<View>,
  panning: boolean,
  graph: AtlasGraph,
  visibleEdgeIds: ReadonlySet<string>,
  onSelectNode: (id: string) => void,
  onSelectEdge: (id: string) => void,
  onClear: () => void,
) {
  const [hoveredEdgeId, setHoveredEdgeId] = useState<string | null>(null);
  const [hoverCursor, setHoverCursor] = useState(false);
  const pressRef = useRef<{ readonly x: number; readonly y: number } | null>(null);

  const onPointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (event.button === 0) pressRef.current = { x: event.clientX, y: event.clientY };
  };

  const onPointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (panning) return;
    const view = liveView.current;
    const pt = toWorld(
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
    const hitNode = hitTestNode(graph.nodes, pt);
    if (hitNode) return onSelectNode(hitNode.id);
    const hitEdge = hitTestEdge(graph, visibleEdgeIds, pt, 8 / view.k);
    if (hitEdge) return onSelectEdge(hitEdge.id);
    onClear();
  };

  const onPointerCancel = () => {
    pressRef.current = null;
  };

  return { hoveredEdgeId, hoverCursor, onPointerDown, onPointerMove, onPointerUp, onPointerCancel };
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
  const size = useCanvasSize(wrapRef);
  const palette = useCanvasPalette(wrapRef);
  const [menu, setMenu] = useState<AtlasMenuState | null>(null);
  const hooks = useRef<CameraHooks>({ onContext: () => undefined, onDismiss: () => undefined });
  const camera = useCamera(wrapRef, graph.scene, panelOpen, hooks, layoutKey, ATLAS_ZOOM);

  hooks.current = {
    onDismiss: () => setMenu(null),
    onContext: (point) => {
      const rect = wrapRef.current?.getBoundingClientRect();
      if (!rect) return;
      const hitNode = hitTestNode(
        graph.nodes,
        toWorld(camera.live.current, rect, point.x, point.y),
      );
      if (hitNode) props.onSelectNode(hitNode.id);
      setMenu({ x: point.x - rect.left, y: point.y - rect.top, node: hitNode });
    },
  };

  useEffect(() => {
    if (!probe) return;
    probe.current = { centerOn: (rect) => camera.centerOn(rect, CENTER_MIN_ZOOM) };
    return () => {
      probe.current = null;
    };
  }, [probe, camera.centerOn]);

  useAtlasShortcuts({
    onTidy: props.onTidy,
    onEscape: () => (menu ? setMenu(null) : props.onClear()),
  });

  const pointer = useAtlasPointer(
    camera.live,
    camera.panning,
    graph,
    props.visibleEdgeIds,
    props.onSelectNode,
    props.onSelectEdge,
    () => {
      setMenu(null);
      props.onClear();
    },
  );

  useAtlasDraw(canvasRef, palette, size, {
    graph,
    view: camera.view,
    highlightedNodes: props.highlightedNodes,
    selectedNodeId: props.selectedNodeId,
    selectedEdgeId: props.selectedEdgeId,
    hoveredEdgeId: pointer.hoveredEdgeId,
    visibleEdgeIds: props.visibleEdgeIds,
    blast: props.blast,
  });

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
        style={{ cursor: pointer.hoverCursor ? "pointer" : "grab" }}
        onPointerDown={pointer.onPointerDown}
        onPointerMove={pointer.onPointerMove}
        onPointerUp={pointer.onPointerUp}
        onPointerCancel={pointer.onPointerCancel}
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
        onCenterNode={(node) => camera.centerOn(node.rect, CENTER_MIN_ZOOM)}
        onTidy={props.onTidy}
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
