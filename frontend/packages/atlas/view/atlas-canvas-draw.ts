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
import { type AbyssBackdropCache, drawAbyssParticles } from "./atlas-abyss-bg";
import { getHullPath, type LabelLayerCache, type StaticSceneCache } from "./atlas-canvas-cache";
import { drawScreenLabels, type PlacedFolderLabel } from "./atlas-canvas-labels";
import { LARGE_GRAPH_HULL_THRESHOLD } from "./atlas-canvas-perf";
import {
  type CanvasPalette,
  drawBatchedLod,
  drawBatchedNuclei,
  drawBatchedSymbols,
  drawEdgeRoleTag,
  drawEdgeVisual,
  drawFileNucleus,
  drawHullBatch,
  drawHullLod,
  drawSymbolDetail,
  drawSymbolShape,
  flexEdgeCurve,
  type HullEntry,
  readCanvasPalette,
  type SymbolDrawEntry,
} from "./atlas-canvas-visuals";
import {
  type BatchedCellIssueItem,
  type BatchedGlowItem,
  drawBatchedCellIssues,
  drawBatchedGlows,
  issueColorRgb,
  issueMotionBreath,
  primaryIssueKind,
} from "./atlas-issue-stamps";
import {
  type ActiveFluidWave,
  buildOverlayWaveLookup,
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
  type PlacedFolderLabel,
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
  readonly abyssBg?: AbyssBackdropCache | undefined;
  readonly cacheKey?: string | undefined;
  readonly labelCacheKey?: string | undefined;
  readonly cameraMoving?: boolean | undefined;
  readonly dpr?: number | undefined;
}

const NEUTRAL_FILL = "#0a1d28";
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

function addAncestors(id: string, index: GraphRenderIndex, active: Set<string>): void {
  let cur = index.nodeById.get(id)?.parentId ?? null;
  while (cur) {
    active.add(cur);
    cur = index.nodeById.get(cur)?.parentId ?? null;
  }
}

function addEdgeEndpoints(edgeId: string | null, state: DrawState, active: Set<string>): void {
  if (!edgeId) return;
  const edge =
    state.visibleEdges.find((e) => e.id === edgeId) ??
    state.graph.depEdges.find((e) => e.id === edgeId);
  if (!edge) return;
  active.add(edge.from);
  active.add(edge.to);
  addAncestors(edge.from, state.index, active);
  addAncestors(edge.to, state.index, active);
}

function computeSpotlightSet(state: DrawState): ReadonlySet<string> | null {
  const {
    selectedNodeId,
    selectedEdgeId,
    hoveredEdgeId,
    highlightedNodes,
    visibleEdges,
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
  if (!selectedNodeId && !selectedEdgeId && !hoveredEdgeId && highlightedNodes === null) {
    return null;
  }

  const active = new Set<string>();
  if (highlightedNodes) {
    for (const id of highlightedNodes) active.add(id);
  }
  addEdgeEndpoints(selectedEdgeId, state, active);
  addEdgeEndpoints(hoveredEdgeId, state, active);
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

function drawSingleHull(ctx: CanvasRenderingContext2D, entry: HullEntry, viewK: number): void {
  const { hull, jiggle, breath, isSelected, isSoft, isActive, zoomFade, depth } = entry;
  const invK = 1 / Math.max(hull.kind === "type" || hull.kind === "function" ? 0.25 : 0.15, viewK);
  ctx.globalAlpha = (isActive ? 1 : 0.28) * zoomFade;
  const path = jiggle || breath ? null : getHullPath(hull);
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle, breath);
  const fillAlpha =
    hull.kind === "folder"
      ? isSelected
        ? 0.13
        : isSoft
          ? 0.1
          : depth <= 1
            ? 0.08
            : 0.055
      : isSelected
        ? 0.16
        : isSoft
          ? 0.13
          : 0.11;
  ctx.fillStyle = `rgba(40, 136, 166, ${fillAlpha})`;
  if (path) ctx.fill(path);
  else ctx.fill();
  const strokeAlpha =
    hull.kind === "folder"
      ? isSelected
        ? 0.9
        : isSoft
          ? 0.68
          : depth <= 1
            ? 0.42
            : 0.28
      : isSelected
        ? 0.94
        : isSoft
          ? 0.74
          : 0.48;
  const lw = (isSelected ? 2.0 : isSoft ? 1.5 : depth === 1 ? 1.25 : 1.05) * invK;
  strokeCellMembrane(ctx, `rgba(165, 240, 252, ${strokeAlpha})`, lw, path);
  if (hull.kind === "file") {
    const nucleusAlpha = 1 - zoomAlpha(viewK, 0.55, 0.85);
    const seed = seedFromId(hull.id);
    const off = Math.min(hull.bounds.width, hull.bounds.height) * 0.1;
    const center = {
      x: hull.center.x + Math.cos(seed) * off,
      y: hull.center.y + Math.sin(seed) * off,
    };
    drawFileNucleus(
      ctx,
      center,
      hull.bounds.width,
      `rgba(175, 242, 252, ${isSelected ? 0.82 : 0.56})`,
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
  const items: BatchedCellIssueItem[] = [];
  for (const e of entries) {
    if (e.hull.kind !== "file") continue;
    const node = state.index.nodeById.get(e.hull.id);
    const kind = primaryIssueKind(node, state.activeIssues);
    if (!kind) continue;
    const seed = kind === "duplicates" ? 0 : seedFromId(e.hull.id);
    const minSpan = Math.min(e.hull.bounds.width, e.hull.bounds.height);
    const off = minSpan * 0.1;
    const cx =
      e.hull.center.x +
      Math.cos(seed) * off +
      (e.jiggle ? e.jiggle.dx * 1.4 + e.jiggle.nucleusLagX : 0);
    const cy =
      e.hull.center.y +
      Math.sin(seed) * off +
      (e.jiggle ? e.jiggle.dy * 1.4 + e.jiggle.nucleusLagY : 0);
    const r = minSpan * 0.68;
    const fade = (e.isActive ? 1 : 0.28) * e.zoomFade * alphaScale;
    items.push({
      kind,
      x: cx,
      y: cy,
      radius: r,
      seed,
      score: node?.hotspotScore ?? 20,
      alphaScale: fade,
    });
  }
  drawBatchedCellIssues(ctx, items, time);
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
  const lodGlows: BatchedGlowItem[] = [];
  for (const h of lodFiles) {
    const kind = primaryIssueKind(state.index.nodeById.get(h.id), state.activeIssues);
    if (!kind) continue;
    const r = Math.max(4, Math.min(h.bounds.width, h.bounds.height) * 0.72);
    lodGlows.push({
      rgb: issueColorRgb(kind),
      x: h.center.x,
      y: h.center.y,
      radius: r,
      alpha: 0.72,
    });
  }
  drawBatchedGlows(ctx, lodGlows);
  ctx.globalAlpha = 1;
  const invK = 1 / Math.max(0.15, state.view.k);
  drawHullBatch(
    ctx,
    folderD1,
    "rgba(34, 122, 152, 0.08)",
    "rgba(135, 226, 240, 0.42)",
    1.25 * invK,
    "rgba(82, 206, 228, 0.12)",
    4.0 * invK,
  );
  drawHullBatch(
    ctx,
    folderDeep,
    "rgba(26, 102, 134, 0.055)",
    "rgba(118, 212, 232, 0.28)",
    1.0 * invK,
    "rgba(76, 196, 220, 0.09)",
    3.0 * invK,
  );
  drawHullBatch(
    ctx,
    filesNormal,
    "rgba(42, 138, 168, 0.11)",
    "rgba(154, 234, 248, 0.48)",
    1.1 * invK,
    "rgba(92, 216, 238, 0.14)",
    3.2 * invK,
  );
  drawBatchedNuclei(ctx, filesNormal, state.view.k);
  ctx.globalAlpha = 1;
  drawIssueStamps(ctx, filesNormal, state, 1);
  drawHullBatch(
    ctx,
    symNormal,
    "rgba(50, 150, 180, 0.12)",
    "rgba(148, 232, 245, 0.42)",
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
  const symbolGlows: BatchedGlowItem[] = [];
  for (const e of [...normalFull, ...special]) {
    if (e.r * state.view.k < 6) continue;
    const kind = primaryIssueKind(e.node, state.activeIssues);
    if (!kind) continue;
    const ox = e.cx + (e.jiggle ? e.jiggle.dx : 0);
    const oy = e.cy + (e.jiggle ? e.jiggle.dy : 0);
    symbolGlows.push({
      rgb: issueColorRgb(kind),
      x: ox,
      y: oy,
      radius: e.r * 2.4,
      alpha: (e.isActive ? 1 : 0.28) * e.fade * 0.82,
    });
  }
  drawBatchedGlows(ctx, symbolGlows);
  for (const e of special) {
    ctx.globalAlpha = (e.isActive ? 1 : 0.28) * e.fade;
    drawSymbolShape(ctx, e.cx, e.cy, e.r, e.jiggle);
    ctx.fillStyle = NEUTRAL_FILL;
    ctx.fill();
    const stroke = `rgba(165, 240, 252, ${e.isSelected ? 0.95 : e.isSoft ? 0.78 : 0.54})`;
    ctx.strokeStyle = stroke;
    ctx.lineWidth = e.isSelected ? 2.4 : e.isSoft ? 1.8 : 1.25;
    ctx.stroke();
    drawSymbolDetail(ctx, e.node.kind, e.cx, e.cy, e.r, stroke, invK, state.view.k, e.jiggle);
  }
  ctx.globalAlpha = 1;
}

function drawInteractiveOverlay(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
): void {
  const targetIds = new Set<string>();
  if (state.hoveredNodeId) targetIds.add(state.hoveredNodeId);
  for (const w of state.waves ?? []) targetIds.add(w.targetId);
  if (targetIds.size === 0 && !state.hoveredEdgeId) return;

  const { view, index, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;
  const waveMap = buildOverlayWaveLookup(state.waves, index);
  const invK = 1 / Math.max(0.25, view.k);
  ctx.save();
  ctx.translate(view.x, view.y);
  ctx.scale(view.k, view.k);

  for (const id of targetIds) {
    const hull = index.hullById.get(id);
    if (hull) {
      if (!rectInViewport(hull.bounds, vp)) continue;
      const zoomFade = hullVisibilityAlpha(hull, state, scale);
      if (zoomFade <= 0.01) continue;
      drawSingleHull(
        ctx,
        {
          hull,
          jiggle: waveMap?.get(id),
          breath: undefined,
          isSelected: id === selectedNodeId,
          isSoft: id === hoveredNodeId || (directMatchedNodes?.has(id) ?? false),
          isActive: spotlight === null || spotlight.has(id),
          zoomFade,
          depth: hull.depth ?? 1,
        },
        view.k,
      );
      continue;
    }
    const node = index.nodeById.get(id);
    if (!node || scale === "overview") continue;
    if (!isSymbolVisibleAtScale(node, index, scale) || !rectInViewport(node.rect, vp)) continue;
    const jiggle = waveMap?.get(id);
    const cx = node.rect.x + node.rect.width * 0.5;
    const cy = node.rect.y + node.rect.height * 0.5;
    const r = node.radius ?? 8;
    const isSelected = id === selectedNodeId;
    const isSoft = id === hoveredNodeId || (directMatchedNodes?.has(id) ?? false);
    const stroke = `rgba(165, 240, 252, ${isSelected ? 0.95 : isSoft ? 0.78 : 0.54})`;
    ctx.globalAlpha = spotlight === null || spotlight.has(id) ? 1 : 0.28;
    drawSymbolShape(ctx, cx, cy, r, jiggle);
    ctx.fillStyle = NEUTRAL_FILL;
    ctx.fill();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = isSelected ? 2.4 : isSoft ? 1.8 : 1.25;
    ctx.stroke();
    drawSymbolDetail(ctx, node.kind, cx, cy, r, stroke, invK, view.k, jiggle);
  }

  if (state.hoveredEdgeId) {
    const hoveredEdge = state.visibleEdges.find((e) => e.id === state.hoveredEdgeId);
    if (hoveredEdge) drawDepEdges(ctx, { ...state, visibleEdges: [hoveredEdge] }, vp, waveMap);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

function paintAbyssBackdrop(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  view: View,
  width: number,
  height: number,
): void {
  if (state.abyssBg) {
    state.abyssBg.draw(ctx, width, height);
  } else {
    ctx.fillStyle = "#06131c";
    ctx.fillRect(0, 0, width, height);
  }
  drawAbyssParticles(ctx, view, width, height, state.motionTime);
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
  paintAbyssBackdrop(ctx, state, view, width, height);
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
  const {
    view,
    width,
    height,
    staticCache,
    labelCache,
    cacheKey,
    labelCacheKey,
    cameraMoving,
    dpr,
  } = state;
  const scale = scaleForZoom(view.k);
  const spotlight = computeSpotlightSet(state);
  const labelKey = `${labelCacheKey ?? cacheKey ?? ""}:${Math.round(view.x * 2)}:${Math.round(view.y * 2)}:${Math.round(view.k * 1000)}:${width}:${height}`;
  const renderLabels = (): readonly PlacedFolderLabel[] =>
    labelCache
      ? labelCache.draw(ctx, width, height, dpr ?? 1, labelKey, (offCtx) =>
          drawScreenLabels(offCtx, state, spotlight, scale),
        )
      : drawScreenLabels(ctx, state, spotlight, scale);

  if (staticCache && cacheKey && state.graph.hulls.length > LARGE_GRAPH_HULL_THRESHOLD) {
    const baseState: DrawState = {
      ...state,
      hoveredNodeId: null,
      hoveredEdgeId: null,
      waves: undefined,
    };
    const baseSpotlight = computeSpotlightSet(baseState);
    const captureScene = (): boolean =>
      staticCache.capture(
        view,
        width,
        height,
        dpr ?? 1,
        cacheKey,
        (offCtx, offView, offW, offH) => {
          drawWorldLayer(
            offCtx,
            baseState,
            baseSpotlight,
            scaleForZoom(offView.k),
            offView,
            offW,
            offH,
          );
        },
      );
    const vp = worldViewport(view, width, height, 60 / Math.max(0.1, view.k));
    if (cameraMoving) {
      if (
        staticCache.tryBlit(ctx, view, width, height, cacheKey) ||
        (captureScene() && staticCache.tryBlit(ctx, view, width, height, cacheKey))
      ) {
        drawInteractiveOverlay(ctx, state, spotlight, scale, vp);
        return renderLabels();
      }
    } else if (
      staticCache.tryBlitExact(ctx, view, width, height, cacheKey) ||
      (captureScene() && staticCache.tryBlitExact(ctx, view, width, height, cacheKey))
    ) {
      drawInteractiveOverlay(ctx, state, spotlight, scale, vp);
      return renderLabels();
    }
  } else if (staticCache) {
    staticCache.clear();
  }

  drawWorldLayer(ctx, state, spotlight, scale, view, width, height);

  return renderLabels();
}
