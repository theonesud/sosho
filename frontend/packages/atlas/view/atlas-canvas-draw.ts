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
  AtlasHull,
  AtlasIssueKey,
  AtlasZoomScale,
} from "../scene/types";
import { getHullPath, type LabelLayerCache, type StaticSceneCache } from "./atlas-canvas-cache";
import {
  type CanvasPalette,
  drawBatchedLod,
  drawEdgeRoleTag,
  drawEdgeVisual,
  drawFileNucleus,
  drawHullLod,
  drawSymbolDetail,
  drawSymbolShape,
  flexEdgeCurve,
  LabelPlacer,
  readCanvasPalette,
} from "./atlas-canvas-visuals";
import {
  issueColorRgb,
  issueMotionBreath,
  primaryIssueKind,
  stampCellIssue,
  stampConnectionGlow,
} from "./atlas-issue-stamps";
import {
  type ActiveFluidWave,
  appendSmoothContainer,
  buildWaveLookup,
  type CellJiggle,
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
  readonly labelCache?: LabelLayerCache<PlacedFolderLabel> | undefined;
  readonly cacheKey?: string | undefined;
  readonly cameraMoving?: boolean | undefined;
  readonly dpr?: number | undefined;
}

const NEUTRAL_FILL = "oklch(0.24 0.005 260)";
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

function strokeCellMembrane(
  ctx: CanvasRenderingContext2D,
  stroke: string,
  lineWidth: number,
  path?: Path2D | null,
): void {
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  if (path) ctx.stroke(path);
  else ctx.stroke();
}

const MAX_BREATHING_HULLS = 70;

interface HullEntry {
  readonly hull: AtlasHull;
  readonly jiggle: CellJiggle | undefined;
  readonly breath: MembraneBreath | undefined;
  readonly isSelected: boolean;
  readonly isSoft: boolean;
  readonly isActive: boolean;
  readonly zoomFade: number;
  readonly depth: number;
}

function breathForHull(
  hull: AtlasHull,
  screenSize: number,
  state: DrawState,
): MembraneBreath | undefined {
  if (state.motionTime === undefined || state.cameraMoving || screenSize < 16) return undefined;
  const node = state.index.nodeById.get(hull.id);
  const issueKind = hull.kind === "file" ? primaryIssueKind(node, state.activeIssues) : null;
  return issueMotionBreath(issueKind, hull, node?.hotspotScore ?? 20, state.motionTime);
}

function drawHullBatch(
  ctx: CanvasRenderingContext2D,
  entries: readonly HullEntry[],
  fillStyle: string,
  strokeStyle: string,
  lineWidth: number,
): void {
  if (entries.length === 0) return;
  ctx.beginPath();
  for (const e of entries) {
    appendSmoothContainer(ctx, e.hull.points, e.hull.center, e.jiggle, e.breath);
  }
  ctx.fillStyle = fillStyle;
  ctx.fill();
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function drawSingleHull(ctx: CanvasRenderingContext2D, entry: HullEntry, viewK: number): void {
  const { hull, jiggle, breath, isSelected, isSoft, isActive, zoomFade, depth } = entry;
  const invK = 1 / Math.max(hull.kind === "type" || hull.kind === "function" ? 0.25 : 0.15, viewK);
  ctx.globalAlpha = (isActive ? 1 : 0.28) * zoomFade;
  const path = jiggle || breath ? null : getHullPath(hull);
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);
  const fillAlpha =
    hull.kind === "folder"
      ? isSelected
        ? 0.075
        : isSoft
          ? 0.055
          : depth <= 1
            ? 0.035
            : 0.025
      : isSelected
        ? 0.1
        : isSoft
          ? 0.075
          : 0.05;
  ctx.fillStyle = `rgba(255, 255, 255, ${fillAlpha})`;
  if (path) ctx.fill(path);
  else ctx.fill();
  const strokeAlpha =
    hull.kind === "folder"
      ? isSelected
        ? 0.78
        : isSoft
          ? 0.52
          : depth <= 1
            ? 0.24
            : 0.16
      : isSelected
        ? 0.88
        : isSoft
          ? 0.65
          : 0.32;
  const lw = (isSelected ? 2.0 : isSoft ? 1.5 : depth === 1 ? 1.25 : 1.05) * invK;
  strokeCellMembrane(ctx, `rgba(255, 255, 255, ${strokeAlpha})`, lw, path);
  if (hull.kind === "file") {
    const nucleusAlpha = 1 - zoomAlpha(viewK, 0.55, 0.85);
    drawFileNucleus(
      ctx,
      hull.center,
      hull.bounds.width,
      `rgba(255, 255, 255, ${isSelected ? 0.72 : 0.36})`,
      jiggle,
      nucleusAlpha,
    );
  }
}

function drawIssueStamps(
  ctx: CanvasRenderingContext2D,
  entries: readonly HullEntry[],
  state: DrawState,
  alphaScale: number,
): void {
  const time = state.motionTime ?? 0;
  for (const e of entries) {
    if (e.hull.kind !== "file") continue;
    const node = state.index.nodeById.get(e.hull.id);
    const kind = primaryIssueKind(node, state.activeIssues);
    if (!kind) continue;
    const cx = e.hull.center.x + (e.jiggle ? e.jiggle.dx * 1.4 + e.jiggle.nucleusLagX : 0);
    const cy = e.hull.center.y + (e.jiggle ? e.jiggle.dy * 1.4 + e.jiggle.nucleusLagY : 0);
    const r = Math.min(e.hull.bounds.width, e.hull.bounds.height) * 0.68;
    const seed = kind === "duplicates" ? 0 : seedFromId(e.hull.id);
    const fade = (e.isActive ? 1 : 0.28) * e.zoomFade * alphaScale;
    stampCellIssue(ctx, kind, cx, cy, r, time, seed, node?.hotspotScore ?? 20, fade);
  }
}

function drawBatchedNuclei(
  ctx: CanvasRenderingContext2D,
  filesNormal: readonly HullEntry[],
  viewK: number,
): void {
  const nucleusAlpha = 1 - zoomAlpha(viewK, 0.55, 0.85);
  if (nucleusAlpha <= 0.02 || filesNormal.length === 0) return;
  ctx.globalAlpha = nucleusAlpha;
  ctx.fillStyle = "rgba(255, 255, 255, 0.5)";
  ctx.beginPath();
  for (const e of filesNormal) {
    const r = Math.min(4.2, Math.max(2.0, e.hull.bounds.width * 0.075));
    const nx = e.hull.center.x + (e.jiggle ? e.jiggle.dx * 1.4 + e.jiggle.nucleusLagX : 0);
    const ny = e.hull.center.y + (e.jiggle ? e.jiggle.dy * 1.4 + e.jiggle.nucleusLagY : 0);
    ctx.moveTo(nx + r, ny);
    ctx.arc(nx, ny, r, 0, Math.PI * 2);
  }
  ctx.fill();
}

function hullVisibilityAlpha(hull: AtlasHull, state: DrawState, scale: AtlasZoomScale): number {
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
  waveMap: ReadonlyMap<string, CellJiggle> | null,
): void {
  const { graph, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;
  const lodFolders: AtlasHull[] = [];
  const lodFiles: AtlasHull[] = [];
  const folderD1: HullEntry[] = [];
  const folderDeep: HullEntry[] = [];
  const filesNormal: HullEntry[] = [];
  const symNormal: HullEntry[] = [];
  const special: HullEntry[] = [];
  let breathCount = 0;

  for (const hull of graph.hulls) {
    if (!rectInViewport(hull.bounds, vp)) continue;
    const isFolder = hull.kind === "folder";
    const depth = hull.depth ?? 1;
    const isSelected = hull.id === selectedNodeId;
    const isSoft = hull.id === hoveredNodeId || (directMatchedNodes?.has(hull.id) ?? false);
    if (isFolder && depth === 0 && !isSelected && !isSoft) continue;
    const zoomFade = hullVisibilityAlpha(hull, state, scale);
    if (zoomFade <= 0.01) continue;
    const isActive = spotlight === null || spotlight.has(hull.id);
    const screenSize = Math.max(hull.bounds.width, hull.bounds.height) * state.view.k;
    if (!isSelected && screenSize < (isFolder ? 8 : 9)) {
      if (isActive && !isSoft && (isFolder || screenSize >= 2.5)) {
        if (isFolder) lodFolders.push(hull);
        else lodFiles.push(hull);
      } else {
        drawHullLod(ctx, hull.bounds, isFolder, isActive, isSoft, screenSize, state.view.k);
      }
      continue;
    }
    const jiggle = waveMap?.get(hull.id);
    let breath: MembraneBreath | undefined;
    if (breathCount < MAX_BREATHING_HULLS) {
      breath = breathForHull(hull, screenSize, state);
      if (breath) breathCount += 1;
    }
    const entry: HullEntry = {
      hull,
      jiggle,
      breath,
      isSelected,
      isSoft,
      isActive,
      zoomFade,
      depth,
    };
    if (isSelected || isSoft || !isActive || zoomFade < 0.99) {
      special.push(entry);
    } else if (isFolder) {
      if (depth <= 1) folderD1.push(entry);
      else folderDeep.push(entry);
    } else if (hull.kind === "file") {
      filesNormal.push(entry);
    } else {
      symNormal.push(entry);
    }
  }

  drawBatchedLod(ctx, lodFolders, lodFiles, state.view.k);
  for (const h of lodFiles) {
    const kind = primaryIssueKind(state.index.nodeById.get(h.id), state.activeIssues);
    if (!kind) continue;
    const r = Math.max(4, Math.min(h.bounds.width, h.bounds.height) * 0.72);
    stampConnectionGlow(ctx, issueColorRgb(kind), h.center.x, h.center.y, r, 0.72);
  }
  ctx.globalAlpha = 1;
  const invK = 1 / Math.max(0.15, state.view.k);
  drawHullBatch(
    ctx,
    folderD1,
    "rgba(255, 255, 255, 0.04)",
    "rgba(255, 255, 255, 0.36)",
    1.25 * invK,
  );
  drawHullBatch(
    ctx,
    folderDeep,
    "rgba(255, 255, 255, 0.03)",
    "rgba(255, 255, 255, 0.24)",
    1.0 * invK,
  );
  drawHullBatch(
    ctx,
    filesNormal,
    "rgba(255, 255, 255, 0.055)",
    "rgba(255, 255, 255, 0.44)",
    1.1 * invK,
  );
  drawBatchedNuclei(ctx, filesNormal, state.view.k);
  ctx.globalAlpha = 1;
  drawIssueStamps(ctx, filesNormal, state, 1);
  drawHullBatch(
    ctx,
    symNormal,
    "rgba(255, 255, 255, 0.06)",
    "rgba(255, 255, 255, 0.34)",
    1.05 / Math.max(0.25, state.view.k),
  );
  for (const entry of special) drawSingleHull(ctx, entry, state.view.k);
  drawIssueStamps(ctx, special, state, 1);
  ctx.globalAlpha = 1;
}
function drawDepEdges(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  vp: WorldViewport,
  waveMap: ReadonlyMap<string, CellJiggle> | null,
): void {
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

    const baseCurve = index.curveByEdgeId.get(edge.id) ?? edgeCurve(fromNode.rect, toNode.rect);
    const curve = flexEdgeCurve(baseCurve, waveMap?.get(edge.from), waveMap?.get(edge.to));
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

interface SymbolDrawEntry {
  readonly node: AtlasGraphNode;
  readonly cx: number;
  readonly cy: number;
  readonly r: number;
  readonly jiggle: CellJiggle | undefined;
  readonly isSelected: boolean;
  readonly isSoft: boolean;
  readonly isActive: boolean;
  readonly fade: number;
}

function drawBatchedSymbols(
  ctx: CanvasRenderingContext2D,
  entries: readonly SymbolDrawEntry[],
  viewK: number,
  invK: number,
): void {
  if (entries.length === 0) return;
  ctx.globalAlpha = 1;
  ctx.beginPath();
  for (const e of entries) {
    const cx = e.cx + (e.jiggle ? e.jiggle.dx : 0);
    const cy = e.cy + (e.jiggle ? e.jiggle.dy : 0);
    const rx = e.jiggle ? Math.max(1, e.r * e.jiggle.sx) : e.r;
    const ry = e.jiggle ? Math.max(1, e.r * e.jiggle.sy) : e.r;
    ctx.moveTo(cx + rx, cy);
    if (e.jiggle) ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    else ctx.arc(cx, cy, rx, 0, Math.PI * 2);
  }
  ctx.fillStyle = NEUTRAL_FILL;
  ctx.fill();
  ctx.strokeStyle = "rgba(255, 255, 255, 0.42)";
  ctx.lineWidth = 1.25;
  ctx.stroke();

  ctx.globalAlpha = 0.23;
  ctx.strokeStyle = "rgba(255, 255, 255, 0.9)";
  ctx.lineWidth = Math.max(0.8, 0.95 * invK);
  ctx.beginPath();
  for (const e of entries) {
    if (e.node.kind !== "type" || e.r * viewK < 4.5) continue;
    const ox = e.cx + (e.jiggle ? e.jiggle.dx + e.jiggle.nucleusLagX * 0.5 : 0);
    const oy = e.cy + (e.jiggle ? e.jiggle.dy + e.jiggle.nucleusLagY * 0.5 : 0);
    const ir = Math.max(1.5, e.r * 0.55);
    ctx.moveTo(ox + ir, oy);
    ctx.arc(ox, oy, ir, 0, Math.PI * 2);
  }
  ctx.stroke();

  ctx.globalAlpha = 0.2;
  ctx.fillStyle = "rgba(255, 255, 255, 0.9)";
  ctx.beginPath();
  for (const e of entries) {
    if (e.node.kind !== "function" || e.r * viewK < 4.5) continue;
    const ox = e.cx + (e.jiggle ? e.jiggle.dx + e.jiggle.nucleusLagX * 0.5 : 0);
    const oy = e.cy + (e.jiggle ? e.jiggle.dy + e.jiggle.nucleusLagY * 0.5 : 0);
    const ir = Math.max(1.2, e.r * 0.34);
    ctx.moveTo(ox + ir, oy);
    ctx.arc(ox, oy, ir, 0, Math.PI * 2);
  }
  ctx.fill();
}

function drawSymbols(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
  waveMap: ReadonlyMap<string, CellJiggle> | null,
): void {
  if (scale === "overview") return;
  const { index, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;
  const invK = 1 / Math.max(0.25, state.view.k);
  const normalFull: SymbolDrawEntry[] = [];
  const special: SymbolDrawEntry[] = [];

  for (const node of index.symbolNodes) {
    if (!isSymbolVisibleAtScale(node, index, scale)) continue;
    if (!rectInViewport(node.rect, vp)) continue;
    const fade = symbolZoomFade(node, index, state.view.k);
    if (fade <= 0.01) continue;
    const entry: SymbolDrawEntry = {
      node,
      cx: node.rect.x + node.rect.width * 0.5,
      cy: node.rect.y + node.rect.height * 0.5,
      r: node.radius ?? 8,
      jiggle: waveMap?.get(node.id),
      isSelected: node.id === selectedNodeId,
      isSoft: node.id === hoveredNodeId || (directMatchedNodes?.has(node.id) ?? false),
      isActive: spotlight === null || spotlight.has(node.id),
      fade,
    };
    if (entry.isSelected || entry.isSoft || !entry.isActive || entry.fade < 0.99) {
      special.push(entry);
    } else {
      normalFull.push(entry);
    }
  }

  drawBatchedSymbols(ctx, normalFull, state.view.k, invK);
  for (const e of [...normalFull, ...special]) {
    if (e.r * state.view.k < 6) continue;
    const kind = primaryIssueKind(e.node, state.activeIssues);
    if (!kind) continue;
    const ox = e.cx + (e.jiggle ? e.jiggle.dx : 0);
    const oy = e.cy + (e.jiggle ? e.jiggle.dy : 0);
    ctx.globalAlpha = (e.isActive ? 1 : 0.28) * e.fade;
    stampConnectionGlow(ctx, issueColorRgb(kind), ox, oy, e.r * 2.4, 0.82);
  }
  for (const e of special) {
    ctx.globalAlpha = (e.isActive ? 1 : 0.28) * e.fade;
    drawSymbolShape(ctx, e.cx, e.cy, e.r, e.jiggle);
    ctx.fillStyle = NEUTRAL_FILL;
    ctx.fill();
    const stroke = `rgba(255, 255, 255, ${e.isSelected ? 0.92 : e.isSoft ? 0.72 : 0.42})`;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = e.isSelected ? 2.4 : e.isSoft ? 1.8 : 1.25;
    ctx.stroke();
    drawSymbolDetail(ctx, e.node.kind, e.cx, e.cy, e.r, stroke, invK, state.view.k, e.jiggle);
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
  const waveMap = buildWaveLookup(localState.waves, localState.index);
  ctx.save();
  ctx.fillStyle = state.palette.canvasBg;
  ctx.fillRect(0, 0, width, height);
  ctx.translate(view.x, view.y);
  ctx.scale(view.k, view.k);
  drawHulls(ctx, localState, spotlight, scale, vp, waveMap);
  drawDepEdges(ctx, localState, vp, waveMap);
  drawSymbols(ctx, localState, spotlight, scale, vp, waveMap);
  ctx.restore();
}

export function drawAtlasScene(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
): readonly PlacedFolderLabel[] {
  const { view, width, height, palette, staticCache, labelCache, cacheKey, cameraMoving, dpr } =
    state;
  const scale = scaleForZoom(view.k);
  const spotlight = computeSpotlightSet(state);
  const labelKey = `${cacheKey ?? ""}:${Math.round(view.x * 2)}:${Math.round(view.y * 2)}:${Math.round(view.k * 1000)}:${width}:${height}`;
  const renderLabels = (): readonly PlacedFolderLabel[] =>
    labelCache
      ? labelCache.draw(ctx, width, height, dpr ?? 1, labelKey, (offCtx) =>
          drawScreenLabels(offCtx, state, spotlight, scale),
        )
      : drawScreenLabels(ctx, state, spotlight, scale);

  if (staticCache && cacheKey && state.graph.hulls.length > 300) {
    if (cameraMoving && staticCache.tryBlit(ctx, view, width, height, cacheKey)) {
      return renderLabels();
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

  return renderLabels();
}
