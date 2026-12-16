import type { View } from "../../../shell/canvas/camera";
import type { Point, Rect } from "../../../shell/canvas/scene";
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
  drawHullLod,
  drawSymbolShape,
  focusStrokeColor,
  healthColor,
  LabelPlacer,
  paintFileCellVisual,
  primaryCellVisual,
  readCanvasPalette,
  visualFillColor,
  visualStrokeColor,
} from "./atlas-canvas-visuals";

export { type CanvasPalette, readCanvasPalette, scaleForZoom };

export interface CellJiggle {
  readonly dx: number;
  readonly dy: number;
  readonly sx: number;
  readonly sy: number;
  readonly wobble: number;
}

export interface ActiveFluidWave {
  readonly targetId: string;
  readonly parentId: string | null;
  readonly ancestorIds: ReadonlySet<string>;
  readonly originX: number;
  readonly originY: number;
  readonly dt: number;
  readonly amp: number;
  readonly dirX: number;
  readonly dirY: number;
  readonly stirX: number;
  readonly stirY: number;
  readonly invK: number;
}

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
function jiggledPoint(p: Point, center: Point, jiggle: CellJiggle, idx: number): Point {
  const dx = (p.x - center.x) * jiggle.sx;
  const dy = (p.y - center.y) * jiggle.sy;
  if (jiggle.wobble === 0) {
    return { x: center.x + dx + jiggle.dx, y: center.y + dy + jiggle.dy };
  }
  const dist = Math.hypot(dx, dy) || 1;
  const wave = Math.sin(idx * 0.7) * jiggle.wobble;
  return {
    x: center.x + dx + jiggle.dx + (dx / dist) * wave,
    y: center.y + dy + jiggle.dy + (dy / dist) * wave,
  };
}

function traceSmoothContainer(
  ctx: CanvasRenderingContext2D,
  points: readonly Point[],
  center?: Point,
  jiggle?: CellJiggle,
): void {
  const len = points.length;
  if (len < 3) return;
  const get = (i: number): Point => {
    const p = points[(i + len) % len];
    if (!p) return { x: 0, y: 0 };
    return jiggle && center ? jiggledPoint(p, center, jiggle, i) : p;
  };
  const first = get(0);
  const last = get(len - 1);
  ctx.beginPath();
  ctx.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  for (let i = 0; i < len; i += 1) {
    const curr = get(i);
    const next = get(i + 1);
    ctx.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
  }
  ctx.closePath();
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

function viscousWave(amp: number, dt: number, massDrag: number): number {
  if (dt <= 0) return 0;
  const rise = 1 - Math.exp(-dt * 16);
  const phase = (dt * 7.2) / (massDrag * (1 + dt * 0.85));
  const decay = Math.exp(-dt * 3.8 * massDrag);
  return amp * rise * (Math.sin(phase) + 0.18 * Math.sin(phase * 2.1)) * decay;
}

function descendantDepth(parentId: string | null, targetId: string, state: DrawState): number {
  let cur = parentId;
  for (let depth = 1; depth <= 6 && cur; depth += 1) {
    if (cur === targetId) return depth;
    cur = state.index.nodeById.get(cur)?.parentId ?? null;
  }
  return 0;
}

function evaluateWaveForItem(
  id: string,
  parentId: string | null,
  center: Point,
  size: number,
  state: DrawState,
): CellJiggle | undefined {
  const waves = state.waves;
  if (!waves || waves.length === 0) return undefined;
  const massDrag = Math.min(1.55, Math.max(0.75, Math.sqrt(Math.max(40, size)) / 14));
  let dx = 0;
  let dy = 0;
  let sx = 1;
  let sy = 1;
  let wobble = 0;
  let active = false;

  for (const wave of waves) {
    const targetHull = state.index.hullById.get(wave.targetId);
    const targetNode = state.index.nodeById.get(wave.targetId);
    const targetSize = targetHull ? targetHull.bounds.width : (targetNode?.rect.width ?? size);
    const targetMassDrag = Math.min(1.55, Math.max(0.75, Math.sqrt(Math.max(40, targetSize)) / 14));
    const pJelly = viscousWave(wave.amp, wave.dt, targetMassDrag);
    const pDx = wave.dirX * pJelly * 4.2 * wave.invK + wave.stirX * wave.invK;
    const pDy = wave.dirY * pJelly * 4.2 * wave.invK + wave.stirY * wave.invK;
    const pSx = 1 + pJelly * 0.038;
    const pSy = 1 - pJelly * 0.038;
    const pWobble = pJelly * 2.3 * wave.invK;

    if (id === wave.targetId) {
      dx += pDx;
      dy += pDy;
      sx += pSx - 1;
      sy += pSy - 1;
      wobble += pWobble;
      active = true;
      continue;
    }

    const depth = descendantDepth(parentId, wave.targetId, state);
    if (depth > 0) {
      const carriedDx =
        pDx * 0.92 + wave.stirX * 0.55 * wave.invK + (center.x - wave.originX) * (pSx - 1);
      const carriedDy =
        pDy * 0.92 + wave.stirY * 0.55 * wave.invK + (center.y - wave.originY) * (pSy - 1);
      const lagSec = Math.min(0.14, depth * 0.045);
      const slosh = viscousWave(wave.amp * 0.18, wave.dt - lagSec, targetMassDrag);
      const sloshX = Math.max(
        -1.2 * wave.invK,
        Math.min(1.2 * wave.invK, wave.dirX * slosh * 2.2 * wave.invK),
      );
      const sloshY = Math.max(
        -1.2 * wave.invK,
        Math.min(1.2 * wave.invK, wave.dirY * slosh * 2.2 * wave.invK),
      );
      const clampedWobble = Math.max(-1.4 * wave.invK, Math.min(1.4 * wave.invK, pWobble * 0.35));
      dx += carriedDx + sloshX;
      dy += carriedDy + sloshY;
      sx += (pSx - 1) * 0.72 + slosh * 0.012;
      sy += (pSy - 1) * 0.72 - slosh * 0.012;
      wobble += clampedWobble;
      active = true;
      continue;
    }

    if (wave.ancestorIds.has(id)) {
      const react = viscousWave(wave.amp * 0.2, wave.dt - 0.04, massDrag);
      dx += wave.dirX * react * 2.1 * wave.invK + wave.stirX * 0.22 * wave.invK;
      dy += wave.dirY * react * 2.1 * wave.invK + wave.stirY * 0.22 * wave.invK;
      sx += react * 0.012;
      sy -= react * 0.012;
      wobble += react * 0.9 * wave.invK;
      active = true;
      continue;
    }

    if (parentId === wave.parentId) {
      const rx = center.x - wave.originX;
      const ry = center.y - wave.originY;
      const dist = Math.hypot(rx, ry);
      if (dist > 0 && dist < 260) {
        const falloff = 1 - dist / 260;
        const push = viscousWave(wave.amp * 0.26 * falloff, wave.dt - 0.045, massDrag);
        dx += (rx / dist) * push * 3.2 * wave.invK;
        dy += (ry / dist) * push * 3.2 * wave.invK;
        sx += push * 0.018;
        sy -= push * 0.018;
        wobble += push * 1.0 * wave.invK;
        active = true;
      }
    }
  }

  return active ? { dx, dy, sx, sy, wobble } : undefined;
}

function drawFolderHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  state: DrawState,
): void {
  const depth = hull.depth ?? 1;
  if (depth === 0 && !isSelected && !isSoft) return;
  const invK = 1 / Math.max(0.15, state.view.k);
  const sev = state.index.nodeById.get(hull.id)?.severity ?? hull.severity;
  const jiggle = evaluateWaveForItem(hull.id, hull.parentId, hull.center, hull.bounds.width, state);
  const path = jiggle ? null : getHullPath(hull);
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle);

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
  const lw = (isSelected ? 2.3 : isSoft ? 1.45 : depth === 1 ? 1.3 : 1.05) * invK;
  strokeCellMembrane(ctx, stroke, lw, isSelected, isSoft, path);
}

function drawSymbolContainerHull(
  ctx: CanvasRenderingContext2D,
  hull: AtlasGraph["hulls"][number],
  isSelected: boolean,
  isSoft: boolean,
  state: DrawState,
): void {
  const invK = 1 / Math.max(0.25, state.view.k);
  const sev = state.index.nodeById.get(hull.id)?.severity ?? "ok";
  const jiggle = evaluateWaveForItem(hull.id, hull.parentId, hull.center, hull.bounds.width, state);
  const path = jiggle ? null : getHullPath(hull);
  if (!path) traceSmoothContainer(ctx, hull.points, hull.center, jiggle);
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
  scale: AtlasZoomScale,
  state: DrawState,
): void {
  const invK = 1 / Math.max(0.15, state.view.k);
  const node = state.index.nodeById.get(hull.id);
  const sev = node?.severity ?? "ok";
  const visual = primaryCellVisual(node, state.activeIssues, state.showTechnical);
  const pulse = state.pulsePhase ?? 0;
  const jiggle = evaluateWaveForItem(hull.id, hull.parentId, hull.center, hull.bounds.width, state);
  traceSmoothContainer(ctx, hull.points, hull.center, jiggle);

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
    () => traceSmoothContainer(ctx, hull.points, hull.center, jiggle),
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
    (stroke, lw) => strokeCellMembrane(ctx, stroke, lw, isSelected, isSoft),
  );

  if (visual !== "unused_code" && (scale === "overview" || scale === "mid")) {
    const r = Math.min(4.5, Math.max(2.2, hull.bounds.width * 0.08));
    const nx = hull.center.x + (jiggle ? jiggle.dx * 1.35 : 0);
    const ny = hull.center.y + (jiggle ? jiggle.dy * 1.35 : 0);
    ctx.beginPath();
    ctx.arc(nx, ny, r, 0, Math.PI * 2);
    ctx.fillStyle = visual
      ? visualStrokeColor(visual)
      : cellMembraneColor(sev, sev === "ok" ? 0.45 : 0.72);
    ctx.fill();
  }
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
    if (isSymbolContainer) {
      if (scale === "overview") continue;
      const hullNode = index.nodeById.get(hull.id);
      if (hullNode && !isSymbolVisibleAtScale(hullNode, index, scale)) continue;
    }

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

    ctx.globalAlpha = isActive ? 1 : 0.28;

    if (isFolder) drawFolderHull(ctx, hull, isSelected, isSoft, state);
    else if (isSymbolContainer) drawSymbolContainerHull(ctx, hull, isSelected, isSoft, state);
    else drawFileHull(ctx, hull, isSelected, isSoft, scale, state);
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

function drawSymbols(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
  vp: WorldViewport,
): void {
  if (scale === "overview") return;
  const { index, palette, selectedNodeId, hoveredNodeId, directMatchedNodes } = state;

  for (const node of index.symbolNodes) {
    if (!isSymbolVisibleAtScale(node, index, scale)) continue;
    if (!rectInViewport(node.rect, vp)) continue;
    const cx = node.rect.x + node.rect.width / 2;
    const cy = node.rect.y + node.rect.height / 2;
    const r = node.radius ?? 8;
    const isSelected = node.id === selectedNodeId;
    const isSoft = node.id === hoveredNodeId || (directMatchedNodes?.has(node.id) ?? false);
    const isActive = spotlight === null || spotlight.has(node.id);
    const jiggle = evaluateWaveForItem(node.id, node.parentId, { x: cx, y: cy }, r * 2, state);

    const visual = primaryCellVisual(node, state.activeIssues, state.showTechnical);

    ctx.globalAlpha = isActive ? 1 : 0.28;

    drawSymbolShape(ctx, cx, cy, r, jiggle);
    if (visual === "unused_code") {
      ctx.fillStyle = "#0d0e11";
      ctx.fill();
      drawDiagonalHatch(
        ctx,
        { x: cx - r, y: cy - r, width: r * 2, height: r * 2 },
        1 / Math.max(0.25, state.view.k),
      );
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
      ctx.strokeStyle =
        isSelected || isSoft
          ? focusStrokeColor(node.severity, palette)
          : visual === "orphan_endpoint"
            ? "#9b87f5"
            : visual === "broken_call"
              ? "#f06a5a"
              : healthColor(node.severity, palette, NEUTRAL_STROKE);
      ctx.lineWidth = isSelected ? 2.6 : isSoft ? 2.0 : 1.4;
      ctx.stroke();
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
