import type { View } from "../../../shell/canvas/camera";
import type { Rect } from "../../../shell/canvas/scene";
import { edgeRoleTags, plainEdgeLabel } from "../model/business-copy";
import {
  edgeCurve,
  evalBezier,
  type GraphRenderIndex,
  isSymbolVisibleAtScale,
  scaleForZoom,
} from "../scene/hit-index";
import type {
  AtlasGraph,
  AtlasGraphEdge,
  AtlasGraphNode,
  AtlasIssueKey,
  AtlasSeverity,
  AtlasZoomScale,
} from "../scene/types";
import { getHullPath, type StaticSceneCache } from "./atlas-canvas-cache";
import {
  activeIssueAccent,
  type CanvasPalette,
  drawDiagonalHatch,
  drawEdgeRoleTag,
  drawEdgeVisual,
  drawFileNucleus,
  drawHullLod,
  drawSymbolDetail,
  drawSymbolShape,
  focusStrokeColor,
  healthColor,
  LabelPlacer,
  paintFileCellVisual,
  paintMembraneDepth,
  primaryCellVisual,
  readCanvasPalette,
  visualFillColor,
  visualStrokeColor,
} from "./atlas-canvas-visuals";
import {
  type ActiveFluidWave,
  type CellJiggle,
  evaluateWaveForItem,
  type MembraneBreath,
  seedFromId,
  traceSmoothContainer,
  zoomAlpha,
} from "./atlas-membrane-motion";

export {
  type ActiveFluidWave,
  type CanvasPalette,
  type CellJiggle,
  readCanvasPalette,
  scaleForZoom,
};

export interface DrawState {
  readonly graph: AtlasGraph;
  readonly index: GraphRenderIndex;
  readonly view: View;
  readonly width: number;
  readonly height: number;
  readonly palette: CanvasPalette;
  readonly highlightedNodes: ReadonlySet<string> | null;
  readonly directMatchedNodes: ReadonlySet<string> | null;
  readonly selectedNodeId: string | null;
  readonly hoveredNodeId: string | null;
  readonly selectedEdgeId: string | null;
  readonly hoveredEdgeId: string | null;
  readonly visibleEdges: readonly AtlasGraphEdge[];
  readonly activeIssues?: ReadonlySet<AtlasIssueKey> | undefined;
  readonly showTechnical?: boolean | undefined;
  readonly storyNodeIds?: ReadonlySet<string> | null | undefined;
  readonly pulsePhase?: number | undefined;
  readonly motionTime?: number | undefined;
  readonly waves?: readonly ActiveFluidWave[] | undefined;
  readonly staticCache?: StaticSceneCache | undefined;
  readonly cacheKey?: string | undefined;
  readonly cameraMoving?: boolean | undefined;
  readonly dpr?: number | undefined;
}

const NEUTRAL_STROKE = "oklch(0.72 0.01 260)";
const NEUTRAL_FILL = "oklch(0.30 0.01 260)";
interface WorldViewport {
  readonly minX: number;
  readonly minY: number;
  readonly maxX: number;
  readonly maxY: number;
}

function worldViewport(view: View, width: number, height: number, pad: number): WorldViewport {
  return {
    minX: -view.x / view.k - pad,
    minY: -view.y / view.k - pad,
    maxX: (width - view.x) / view.k + pad,
    maxY: (height - view.y) / view.k + pad,
  };
}

function rectInViewport(rect: Rect, vp: WorldViewport): boolean {
  return (
    rect.x + rect.width >= vp.minX &&
    rect.x <= vp.maxX &&
    rect.y + rect.height >= vp.minY &&
    rect.y <= vp.maxY
  );
}

function wireStroke(
  edge: AtlasGraphEdge,
  state: DrawState,
): {
  readonly color: string;
  readonly width: number;
  readonly alpha: number;
} {
  const { palette } = state;
  const width = 1.4 + Math.min(1.8, Math.log2(edge.count ?? 1) * 0.5);
  const color = edge.severity === "danger" ? palette.statusFailed : palette.statusWaiting;
  return { color, width, alpha: edge.severity === "danger" ? 0.92 : 0.88 };
}

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 8) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}...`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, end)}...`;
}

function addAncestors(id: string, index: GraphRenderIndex, active: Set<string>): void {
  let cur = index.nodeById.get(id)?.parentId ?? null;
  while (cur) {
    active.add(cur);
    cur = index.nodeById.get(cur)?.parentId ?? null;
  }
}

function computeSpotlightSet(state: DrawState): ReadonlySet<string> | null {
  const {
    selectedNodeId,
    selectedEdgeId,
    highlightedNodes,
    visibleEdges,
    graph,
    index,
    storyNodeIds,
  } = state;
  if (storyNodeIds && storyNodeIds.size > 0) {
    const active = new Set<string>();
    for (const id of storyNodeIds) {
      active.add(id);
      addAncestors(id, index, active);
    }
    for (const edge of visibleEdges) {
      active.add(edge.from);
      active.add(edge.to);
      addAncestors(edge.from, index, active);
      addAncestors(edge.to, index, active);
    }
    return active;
  }
  if (!selectedNodeId && !selectedEdgeId && highlightedNodes === null) return null;

  const active = new Set<string>();
  if (highlightedNodes) {
    for (const id of highlightedNodes) active.add(id);
  }
  if (selectedEdgeId) {
    const edge =
      visibleEdges.find((e) => e.id === selectedEdgeId) ??
      graph.depEdges.find((e) => e.id === selectedEdgeId);
    if (edge) {
      active.add(edge.from);
      active.add(edge.to);
      addAncestors(edge.from, index, active);
      addAncestors(edge.to, index, active);
    }
  }
  if (selectedNodeId) {
    active.add(selectedNodeId);
    addAncestors(selectedNodeId, index, active);
    for (const neighbor of index.neighborsById.get(selectedNodeId) ?? []) {
      active.add(neighbor);
      addAncestors(neighbor, index, active);
    }
    const hull = index.hullById.get(selectedNodeId);
    if (hull) {
      for (const m of hull.memberIds) active.add(m);
    }
    for (const edge of visibleEdges) {
      active.add(edge.from);
      active.add(edge.to);
      addAncestors(edge.from, index, active);
      addAncestors(edge.to, index, active);
    }
  }
  return active;
}

function cellFillColor(severity: AtlasSeverity, alpha: number): string {
  if (severity === "danger") return `oklch(0.35 0.11 22 / ${alpha})`;
  if (severity === "warning") return `oklch(0.38 0.09 80 / ${alpha})`;
  return `oklch(0.32 0.06 215 / ${alpha})`;
}

function cellMembraneColor(severity: AtlasSeverity, alpha: number): string {
  if (severity === "danger") return `oklch(0.70 0.19 22 / ${alpha})`;
  if (severity === "warning") return `oklch(0.80 0.15 80 / ${alpha})`;
  return `oklch(0.68 0.10 210 / ${alpha})`;
}

function strokeCellMembrane(
  ctx: CanvasRenderingContext2D,
  stroke: string,
  lineWidth: number,
  isSelected: boolean,
  isSoft: boolean,
  path?: Path2D | null,
): void {
  if (isSelected || isSoft) {
    const prevAlpha = ctx.globalAlpha;
    ctx.globalAlpha = prevAlpha * (isSelected ? 0.18 : 0.06);
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth * 2.8;
    if (path) ctx.stroke(path);
    else ctx.stroke();
    ctx.globalAlpha = prevAlpha;
  }
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  if (path) ctx.stroke(path);
  else ctx.stroke();
}

function breathForHull(
  hull: AtlasGraph["hulls"][number],
  screenSize: number,
  isGod: boolean,
  state: DrawState,
): MembraneBreath | undefined {
  if (state.motionTime === undefined || screenSize < 14) return undefined;
  const minSpan = Math.min(hull.bounds.width, hull.bounds.height);
  return {
    time: state.motionTime,
    seed: seedFromId(hull.id),
    amp: Math.min(4.2, Math.max(0.8, minSpan * 0.016)),
    speed: hull.kind === "folder" ? 0.85 : 1.35,
    tremor: isGod ? 0.85 : 0,
  };
}

function drawFolderHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  screenSize: number,
  state: DrawState,
): void {
  const depth = hull.depth ?? 1;
  if (depth === 0 && !isSelected && !isSoft) return;
  const invK = 1 / Math.max(0.15, state.view.k);
  const sev = state.index.nodeById.get(hull.id)?.severity ?? hull.severity;
  const jiggle = evaluateWaveForItem(hull.id, hull.parentId, hull.center, hull.bounds.width, {
    index: state.index,
    waves: state.waves,
  });
  const breath = breathForHull(hull, screenSize, false, state);
  const path = jiggle || breath ? null : getHullPath(hull);
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);

  const fillAlpha = depth <= 1 ? 0.14 : 0.1;
  const filterVisual = isSoft || isSelected ? activeIssueAccent(state.activeIssues) : null;
  ctx.fillStyle = `oklch(0.15 0.008 255 / ${fillAlpha})`;
  if (path) ctx.fill(path);
  else ctx.fill();
  const tintAlpha = isSelected ? 0.06 : isSoft ? 0.04 : sev === "danger" ? 0.03 : 0;
  if (tintAlpha > 0) {
    ctx.fillStyle = filterVisual
      ? visualFillColor(filterVisual, tintAlpha)
      : cellFillColor(sev, tintAlpha);
    if (path) ctx.fill(path);
    else ctx.fill();
  }

  const stroke = filterVisual
    ? visualStrokeColor(filterVisual)
    : isSelected || isSoft
      ? focusStrokeColor(sev, state.palette)
      : cellMembraneColor(sev, sev === "ok" ? (depth <= 1 ? 0.42 : 0.3) : 0.55);
  paintMembraneDepth(
    ctx,
    hull.bounds,
    hull.center,
    stroke,
    invK,
    screenSize,
    true,
    isSelected,
    state.pulsePhase ?? 0,
  );
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);
  const lw = (isSelected ? 2.3 : isSoft ? 1.45 : depth === 1 ? 1.3 : 1.05) * invK;
  strokeCellMembrane(ctx, stroke, lw, isSelected, isSoft, path);
}

function drawSymbolContainerHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  screenSize: number,
  state: DrawState,
): void {
  const invK = 1 / Math.max(0.25, state.view.k);
  const sev = state.index.nodeById.get(hull.id)?.severity ?? "ok";
  const jiggle = evaluateWaveForItem(hull.id, hull.parentId, hull.center, hull.bounds.width, {
    index: state.index,
    waves: state.waves,
  });
  const breath = breathForHull(hull, screenSize, false, state);
  const path = jiggle || breath ? null : getHullPath(hull);
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);
  ctx.fillStyle = cellFillColor(sev, 0.38);
  if (path) ctx.fill(path);
  else ctx.fill();
  const stroke =
    isSelected || isSoft
      ? focusStrokeColor(sev, state.palette)
      : cellMembraneColor(sev, sev === "ok" ? 0.55 : 0.85);
  strokeCellMembrane(
    ctx,
    stroke,
    (isSelected ? 2.2 : isSoft ? 1.7 : 1.1) * invK,
    isSelected,
    isSoft,
    path,
  );
}

function drawFileHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  screenSize: number,
  state: DrawState,
): void {
  const invK = 1 / Math.max(0.15, state.view.k);
  const node = state.index.nodeById.get(hull.id);
  const sev = node?.severity ?? "ok";
  const visual = primaryCellVisual(node, state.activeIssues, state.showTechnical);
  const pulse = state.pulsePhase ?? 0;
  const jiggle = evaluateWaveForItem(hull.id, hull.parentId, hull.center, hull.bounds.width, {
    index: state.index,
    waves: state.waves,
  });
  const breath = breathForHull(hull, screenSize, visual === "god_modules", state);
  traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);

  const focusStroke = visual ? visualStrokeColor(visual) : focusStrokeColor(sev, state.palette);
  const defaultStroke =
    isSelected || isSoft
      ? focusStroke
      : visual
        ? visualStrokeColor(visual)
        : cellMembraneColor(sev, sev === "ok" ? 0.62 : 0.9);
  const defaultWidth = (isSelected ? 2.2 : isSoft ? 1.4 : sev === "ok" ? 1.1 : 1.4) * invK;
  const defaultFill = visual
    ? visualFillColor(visual, isSelected ? 0.34 : isSoft ? 0.28 : 0.22)
    : cellFillColor(sev, sev === "ok" ? 0.36 : 0.44);

  paintFileCellVisual(
    ctx,
    hull.bounds,
    hull.center,
    () => traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath),
    {
      visual,
      score: node?.hotspotScore ?? 20,
      invK,
      pulse,
      isSelected,
      isSoft,
      defaultStroke,
      defaultWidth,
      focusStroke,
      defaultFill,
      canvasBg: state.palette.canvasBg,
    },
    (stroke, lw) => {
      if (visual !== "unused_code") {
        paintMembraneDepth(
          ctx,
          hull.bounds,
          hull.center,
          stroke,
          invK,
          screenSize,
          false,
          isSelected,
          pulse,
        );
        traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);
      }
      strokeCellMembrane(ctx, stroke, lw, isSelected, isSoft);
    },
  );

  if (visual !== "unused_code") {
    const nucleusAlpha = 1 - zoomAlpha(state.view.k, 0.55, 0.85);
    const nucleusColor = visual
      ? visualStrokeColor(visual)
      : cellMembraneColor(sev, sev === "ok" ? 0.65 : 0.85);
    drawFileNucleus(ctx, hull.center, hull.bounds.width, nucleusColor, jiggle, nucleusAlpha);
  }
}

function hullVisibilityAlpha(
  hull: AtlasGraph["hulls"][number],
  state: DrawState,
  scale: AtlasZoomScale,
): number {
  const isSymbolContainer = hull.kind === "type" || hull.kind === "function";
  if (!isSymbolContainer) return 1;
  const hullNode = state.index.nodeById.get(hull.id);
  if (hullNode && !isSymbolVisibleAtScale(hullNode, state.index, scale)) return 0;
  const parent = hullNode?.parentId ? state.index.nodeById.get(hullNode.parentId) : undefined;
  return parent?.kind === "file"
    ? zoomAlpha(state.view.k, 0.36, 0.52)
    : zoomAlpha(state.view.k, 0.76, 0.92);
}

function drawHulls(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
): void {
  const { graph, index, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;

  for (const hull of graph.hulls) {
    if (!rectInViewport(hull.bounds, vp)) continue;
    const isFolder = hull.kind === "folder";
    const isSymbolContainer = hull.kind === "type" || hull.kind === "function";
    const zoomFade = hullVisibilityAlpha(hull, state, scale);
    if (zoomFade <= 0.01) continue;

    const isActive = spotlight === null || spotlight.has(hull.id);
    const isSelected = hull.id === selectedNodeId;
    const isSoft = hull.id === hoveredNodeId || (directMatchedNodes?.has(hull.id) ?? false);
    const screenSize = Math.max(hull.bounds.width, hull.bounds.height) * state.view.k;

    if (!isSelected && screenSize < (isFolder ? 8 : 9)) {
      const node = index.nodeById.get(hull.id);
      const sev = node?.severity ?? hull.severity;
      const stroke = isFolder
        ? cellMembraneColor(sev, sev === "ok" ? 0.32 : 0.55)
        : cellMembraneColor(sev, sev === "ok" ? 0.45 : 0.85);
      drawHullLod(
        ctx,
        hull.bounds,
        node,
        sev,
        isFolder,
        isActive,
        isSoft,
        screenSize,
        state.view.k,
        state.activeIssues,
        state.showTechnical,
        stroke,
      );
      continue;
    }

    ctx.globalAlpha = (isActive ? 1 : 0.28) * zoomFade;

    if (isFolder) drawFolderHull(ctx, hull, isSelected, isSoft, screenSize, state);
    else if (isSymbolContainer)
      drawSymbolContainerHull(ctx, hull, isSelected, isSoft, screenSize, state);
    else drawFileHull(ctx, hull, isSelected, isSoft, screenSize, state);
  }
  ctx.globalAlpha = 1;
}
function drawDepEdges(ctx: CanvasRenderingContext2D, state: DrawState, vp: WorldViewport): void {
  const {
    index,
    visibleEdges,
    selectedEdgeId,
    hoveredEdgeId,
    palette,
    view,
    pulsePhase = 0,
  } = state;
  if (visibleEdges.length === 0) return;
  const edgeInvK = 1 / Math.max(0.25, view.k);

  for (const edge of visibleEdges) {
    const fromNode = index.nodeById.get(edge.from);
    const toNode = index.nodeById.get(edge.to);
    if (!fromNode || !toNode) continue;
    const minX = Math.min(fromNode.rect.x, toNode.rect.x) - 100;
    const maxX =
      Math.max(fromNode.rect.x + fromNode.rect.width, toNode.rect.x + toNode.rect.width) + 100;
    const minY = Math.min(fromNode.rect.y, toNode.rect.y) - 100;
    const maxY =
      Math.max(fromNode.rect.y + fromNode.rect.height, toNode.rect.y + toNode.rect.height) + 100;
    if (maxX < vp.minX || minX > vp.maxX || maxY < vp.minY || minY > vp.maxY) continue;

    const curve = index.curveByEdgeId.get(edge.id) ?? edgeCurve(fromNode.rect, toNode.rect);
    const style = wireStroke(edge, state);
    const isSelected = edge.id === selectedEdgeId;
    const isHovered = edge.id === hoveredEdgeId;
    const active = isSelected || isHovered;
    const lw =
      (isSelected ? style.width + 1.2 : isHovered ? style.width + 0.6 : style.width) * edgeInvK;

    ctx.globalAlpha = active ? 1 : style.alpha;
    const badgeColor = drawEdgeVisual(
      ctx,
      edge,
      curve,
      lw,
      edgeInvK,
      pulsePhase,
      active,
      style.color,
    );

    if (active) {
      const labelText = plainEdgeLabel(edge);
      const mid = evalBezier(curve, 0.5);
      ctx.save();
      ctx.translate(mid.x, mid.y);
      ctx.scale(edgeInvK, edgeInvK);
      ctx.font = "500 11px Inter, sans-serif";
      const tw = ctx.measureText(labelText).width + 14;
      ctx.fillStyle = palette.surface1;
      ctx.beginPath();
      ctx.roundRect(-tw / 2, -10, tw, 20, 6);
      ctx.fill();
      ctx.strokeStyle = badgeColor;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = palette.text1;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(labelText, 0, 0);
      ctx.restore();

      const roles = edgeRoleTags(edge.kind);
      drawEdgeRoleTag(
        ctx,
        evalBezier(curve, 0.14),
        roles.from,
        badgeColor,
        palette.surface1,
        edgeInvK,
      );
      drawEdgeRoleTag(
        ctx,
        evalBezier(curve, 0.84),
        roles.to,
        badgeColor,
        palette.surface1,
        edgeInvK,
      );
    }
  }
  ctx.globalAlpha = 1;
}

function symbolZoomFade(node: AtlasGraphNode, index: GraphRenderIndex, k: number): number {
  if (node.isLocal) return zoomAlpha(k, 1.24, 1.42);
  const parent = node.parentId ? index.nodeById.get(node.parentId) : undefined;
  const isTop = (node.kind === "type" || node.kind === "function") && parent?.kind === "file";
  return isTop ? zoomAlpha(k, 0.36, 0.52) : zoomAlpha(k, 0.76, 0.92);
}

function drawSymbols(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
): void {
  if (scale === "overview") return;
  const { index, palette, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;
  const invK = 1 / Math.max(0.25, state.view.k);

  for (const node of index.symbolNodes) {
    if (!isSymbolVisibleAtScale(node, index, scale)) continue;
    if (!rectInViewport(node.rect, vp)) continue;
    const fade = symbolZoomFade(node, index, state.view.k);
    if (fade <= 0.01) continue;
    const cx = node.rect.x + node.rect.width / 2;
    const cy = node.rect.y + node.rect.height / 2;
    const r = node.radius ?? 8;
    const isSelected = node.id === selectedNodeId;
    const isSoft = node.id === hoveredNodeId || (directMatchedNodes?.has(node.id) ?? false);
    const isActive = spotlight === null || spotlight.has(node.id);
    const jiggle = evaluateWaveForItem(node.id, node.parentId, { x: cx, y: cy }, r * 2, {
      index,
      waves: state.waves,
    });

    const visual = primaryCellVisual(node, state.activeIssues, state.showTechnical);

    ctx.globalAlpha = (isActive ? 1 : 0.28) * fade;

    drawSymbolShape(ctx, cx, cy, r, jiggle);
    if (visual === "unused_code") {
      ctx.fillStyle = "#0d0e11";
      ctx.fill();
      drawDiagonalHatch(ctx, { x: cx - r, y: cy - r, width: r * 2, height: r * 2 }, invK);
      drawSymbolShape(ctx, cx, cy, r, jiggle);
      ctx.save();
      ctx.setLineDash([3, 2]);
      ctx.strokeStyle = isSelected || isSoft ? focusStrokeColor(node.severity, palette) : "#555b66";
      ctx.lineWidth = isSelected ? 2.6 : isSoft ? 2.0 : 1.4;
      ctx.stroke();
      ctx.restore();
    } else {
      ctx.fillStyle = NEUTRAL_FILL;
      ctx.fill();
      const stroke =
        isSelected || isSoft
          ? focusStrokeColor(node.severity, palette)
          : visual === "orphan_endpoint"
            ? "#9b87f5"
            : visual === "broken_call"
              ? "#f06a5a"
              : healthColor(node.severity, palette, NEUTRAL_STROKE);
      ctx.strokeStyle = stroke;
      ctx.lineWidth = isSelected ? 2.6 : isSoft ? 2.0 : 1.4;
      ctx.stroke();
      drawSymbolDetail(ctx, node.kind, cx, cy, r, stroke, invK, state.view.k, jiggle);
    }
  }
  ctx.globalAlpha = 1;
}

export interface PlacedFolderLabel {
  readonly id: string;
  readonly rect: Rect;
  readonly bounds: Rect;
}

function drawLabelPill(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  text: string,
  sx: number,
  sy: number,
  font: string,
  color: string,
  align: "center" | "left",
  widthLimit: number,
  skipDraw = false,
): Rect | null {
  ctx.font = font;
  const display = fitText(ctx, text, widthLimit);
  if (!display) return null;
  const w = ctx.measureText(display).width + 10;
  const h = 18;
  const rx = align === "center" ? sx - w / 2 : sx;
  const ry = sy - h / 2;
  if (!placer.tryPlace(rx, ry, w, h)) return null;

  if (!skipDraw) {
    ctx.fillStyle = "oklch(0.145 0.006 260 / 0.86)";
    ctx.beginPath();
    ctx.roundRect(rx, ry, w, h, 4);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = "left";
    ctx.textBaseline = "middle";
    ctx.fillText(display, rx + 5, sy);
  }
  return { x: rx, y: ry, width: w, height: h };
}

function inScreenViewport(sx: number, sy: number, width: number, height: number): boolean {
  return sx >= -80 && sx <= width + 80 && sy >= -40 && sy <= height + 40;
}

function drawFolderLabels(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): PlacedFolderLabel[] {
  const { index, view, width, height, palette, selectedNodeId, hoveredNodeId } = state;
  const maxDepth = scale === "overview" ? 1 : scale === "mid" ? 4 : 99;
  const placedLabels: PlacedFolderLabel[] = [];
  const sortedHulls = [...index.folderHulls].sort((a, b) => (a.depth ?? 1) - (b.depth ?? 1));
  for (const hull of sortedHulls) {
    const depth = hull.depth ?? 1;
    const isHovered = hull.id === hoveredNodeId;
    const isFocused = hull.id === selectedNodeId;
    if (depth === 0 && scale === "overview" && !isFocused) continue;
    if (depth > maxDepth && !isFocused) continue;
    const isActive = spotlight === null || spotlight.has(hull.id);
    const faintDim = !isActive && !isFocused && depth === 1;
    if (!isActive && !isFocused && !faintDim) continue;
    const sx = view.x + (scale === "overview" ? hull.center.x : hull.bounds.x + 8) * view.k;
    const sy = view.y + hull.bounds.y * view.k - 10;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    const font =
      depth === 0
        ? "700 14px Inter, sans-serif"
        : depth === 1
          ? "600 13px Inter, sans-serif"
          : "600 11px Inter, sans-serif";
    if (faintDim) ctx.globalAlpha = 0.35;
    const rect = drawLabelPill(
      ctx,
      placer,
      hull.title,
      sx,
      sy,
      font,
      palette.text1,
      scale === "overview" ? "center" : "left",
      220,
      isHovered,
    );
    if (faintDim) ctx.globalAlpha = 1;
    if (rect) placedLabels.push({ id: hull.id, rect, bounds: hull.bounds });
  }
  return placedLabels;
}

function drawFileLabels(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
): void {
  const { index, view, width, height, palette, selectedNodeId, hoveredNodeId } = state;
  const visibleFiles: { hull: (typeof index.fileHulls)[number]; sx: number; sy: number }[] = [];
  for (const hull of index.fileHulls) {
    if (hull.id === hoveredNodeId) continue;
    const isFocused = hull.id === selectedNodeId;
    const isActive = spotlight === null || spotlight.has(hull.id);
    if (!isActive && !isFocused) continue;
    const sx = view.x + hull.center.x * view.k;
    const sy = view.y + hull.bounds.y * view.k - 8;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    visibleFiles.push({ hull, sx, sy });
  }
  visibleFiles.sort((a, b) => {
    const af = a.hull.id === selectedNodeId ? 1 : 0;
    const bf = b.hull.id === selectedNodeId ? 1 : 0;
    if (af !== bf) return bf - af;
    const as = a.hull.severity === "danger" ? 2 : a.hull.severity === "warning" ? 1 : 0;
    const bs = b.hull.severity === "danger" ? 2 : b.hull.severity === "warning" ? 1 : 0;
    if (as !== bs) return bs - as;
    return b.hull.bounds.width * b.hull.bounds.height - a.hull.bounds.width * a.hull.bounds.height;
  });
  const labelFade = zoomAlpha(view.k, 0.38, 0.54);
  if (labelFade <= 0.02) return;
  ctx.save();
  ctx.globalAlpha *= labelFade;
  for (const { hull, sx, sy } of visibleFiles) {
    drawLabelPill(
      ctx,
      placer,
      hull.title,
      sx,
      sy,
      "500 11px Inter, sans-serif",
      hull.severity === "ok" ? palette.text2 : palette.text1,
      "center",
      180,
    );
  }
  ctx.restore();
}

function drawSymbolLabels(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): void {
  if (scale === "overview") return;
  const { index, view, width, height, palette, selectedNodeId, hoveredNodeId, directMatchedNodes } =
    state;
  const visibleSymbols: { node: AtlasGraphNode; sx: number; sy: number; isFocused: boolean }[] = [];
  for (const hull of index.symbolContainerHulls) {
    if (hull.id === hoveredNodeId) continue;
    const hullNode = index.nodeById.get(hull.id);
    if (hullNode && !isSymbolVisibleAtScale(hullNode, index, scale)) continue;
    const isFocused = hull.id === selectedNodeId;
    const isDirect = directMatchedNodes?.has(hull.id) ?? false;
    if (!isFocused && !isDirect) continue;
    const sx = view.x + hull.center.x * view.k;
    const sy = view.y + hull.bounds.y * view.k - 8;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    drawLabelPill(
      ctx,
      placer,
      hull.title,
      sx,
      sy,
      `${isFocused ? 600 : 500} 11px Inter, sans-serif`,
      isFocused ? palette.text1 : palette.text2,
      "center",
      160,
    );
  }
  for (const node of index.symbolNodes) {
    if (node.id === hoveredNodeId) continue;
    if (!isSymbolVisibleAtScale(node, index, scale)) continue;
    const isFocused = node.id === selectedNodeId;
    const isDirect = directMatchedNodes?.has(node.id) ?? false;
    if (!isFocused && !isDirect) continue;
    const sx = view.x + (node.rect.x + node.rect.width / 2) * view.k;
    const sy = view.y + (node.rect.y + node.rect.height / 2 + (node.radius ?? 8)) * view.k + 11;
    if (!inScreenViewport(sx, sy, width, height)) continue;
    visibleSymbols.push({ node, sx, sy, isFocused });
  }
  visibleSymbols.sort((a, b) => {
    if (a.isFocused !== b.isFocused) return a.isFocused ? -1 : 1;
    const aa = spotlight?.has(a.node.id) ? 1 : 0;
    const ba = spotlight?.has(b.node.id) ? 1 : 0;
    if (aa !== ba) return ba - aa;
    return (b.node.fanIn ?? 0) - (a.node.fanIn ?? 0);
  });
  for (const { node, sx, sy, isFocused } of visibleSymbols) {
    drawLabelPill(
      ctx,
      placer,
      node.title,
      sx,
      sy,
      `${isFocused ? 600 : 500} 11px Inter, sans-serif`,
      isFocused ? palette.text1 : palette.text2,
      "center",
      150,
    );
  }
}

function drawScreenLabels(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): readonly PlacedFolderLabel[] {
  const placer = new LabelPlacer();
  const folderLabels = drawFolderLabels(ctx, placer, state, spotlight, scale);
  if (scale !== "overview") {
    drawFileLabels(ctx, placer, state, spotlight);
  }
  drawSymbolLabels(ctx, placer, state, spotlight, scale);
  return folderLabels;
}

function drawWorldLayer(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  view: View,
  width: number,
  height: number,
): void {
  const vp = worldViewport(view, width, height, 60 / Math.max(0.1, view.k));
  const localState = view === state.view ? state : { ...state, view };
  ctx.save();
  ctx.fillStyle = state.palette.canvasBg;
  ctx.fillRect(0, 0, width, height);
  ctx.translate(view.x, view.y);
  ctx.scale(view.k, view.k);
  drawHulls(ctx, localState, spotlight, scale, vp);
  drawDepEdges(ctx, localState, vp);
  drawSymbols(ctx, localState, spotlight, scale, vp);
  ctx.restore();
}

export function drawAtlasScene(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
): readonly PlacedFolderLabel[] {
  const { view, width, height, palette, staticCache, cacheKey, cameraMoving, dpr } = state;
  const scale = scaleForZoom(view.k);
  const spotlight = computeSpotlightSet(state);

  if (staticCache && cacheKey && state.graph.hulls.length > 300) {
    if (cameraMoving && staticCache.tryBlit(ctx, view, width, height, cacheKey)) {
      return drawScreenLabels(ctx, state, spotlight, scale);
    }
    if (!cameraMoving) {
      staticCache.capture(
        view,
        width,
        height,
        dpr ?? 1,
        cacheKey,
        (offCtx, offView, offW, offH) => {
          drawWorldLayer(offCtx, state, spotlight, scaleForZoom(offView.k), offView, offW, offH);
        },
      );
    }
  } else if (staticCache) {
    staticCache.clear();
  }

  ctx.save();
  ctx.fillStyle = palette.canvasBg;
  ctx.fillRect(0, 0, width, height);
  ctx.restore();
  drawWorldLayer(ctx, state, spotlight, scale, view, width, height);

  return drawScreenLabels(ctx, state, spotlight, scale);
}
