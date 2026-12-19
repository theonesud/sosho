import type { Rect } from "../../../shell/canvas/scene";
import { isSymbolVisibleAtScale } from "../scene/hit-index";
import type { AtlasZoomScale } from "../scene/types";
import type { DrawState } from "./atlas-canvas-draw";
import { LabelPlacer } from "./atlas-canvas-visuals";
import { zoomAlpha } from "./atlas-membrane-motion";

export interface PlacedFolderLabel {
  readonly id: string;
  readonly rect: Rect;
  readonly bounds: Rect;
}

interface Candidate {
  readonly id: string;
  readonly text: string;
  readonly sx: number;
  readonly sy: number;
  readonly font: string;
  readonly color: string;
  readonly align: "center" | "left";
  readonly limit: number;
  readonly alpha: number;
  readonly bounds: Rect | null;
  readonly folder: boolean;
}

const HEIGHT = 18;

function fitText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string {
  if (maxWidth <= 8) return "";
  if (ctx.measureText(text).width <= maxWidth) return text;
  let end = text.length;
  while (end > 1 && ctx.measureText(`${text.slice(0, end)}...`).width > maxWidth) {
    end -= 1;
  }
  return `${text.slice(0, end)}...`;
}

function severityRank(severity: string): number {
  return severity === "danger" ? 2 : severity === "warning" ? 1 : 0;
}

function dimFor(spotlight: ReadonlySet<string> | null, id: string): number {
  return spotlight === null || spotlight.has(id) ? 1 : 0.35;
}

function folderCandidates(
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): Candidate[] {
  const { index, view, palette } = state;
  const maxDepth = scale === "overview" ? 1 : scale === "mid" ? 4 : 99;
  const hulls = [...index.folderHulls].sort(
    (a, b) =>
      (a.depth ?? 1) - (b.depth ?? 1) ||
      b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height ||
      a.id.localeCompare(b.id),
  );
  const out: Candidate[] = [];
  for (const hull of hulls) {
    const depth = hull.depth ?? 1;
    if (depth === 0 && scale === "overview") continue;
    if (depth > maxDepth) continue;
    out.push({
      id: hull.id,
      text: hull.title,
      sx: view.x + (scale === "overview" ? hull.center.x : hull.bounds.x + 8) * view.k,
      sy: view.y + hull.bounds.y * view.k - 10,
      font:
        depth === 0
          ? "700 14px Inter, sans-serif"
          : depth === 1
            ? "600 13px Inter, sans-serif"
            : "600 11px Inter, sans-serif",
      color: palette.text1,
      align: scale === "overview" ? "center" : "left",
      limit: 220,
      alpha: dimFor(spotlight, hull.id),
      bounds: hull.bounds,
      folder: true,
    });
  }
  return out;
}

function fileCandidates(state: DrawState, spotlight: ReadonlySet<string> | null): Candidate[] {
  const { index, view, palette } = state;
  return [...index.fileHulls]
    .sort(
      (a, b) =>
        severityRank(b.severity) - severityRank(a.severity) ||
        b.bounds.width * b.bounds.height - a.bounds.width * a.bounds.height ||
        a.id.localeCompare(b.id),
    )
    .map((hull) => ({
      id: hull.id,
      text: hull.title,
      sx: view.x + hull.center.x * view.k,
      sy: view.y + hull.bounds.y * view.k - 8,
      font: "500 11px Inter, sans-serif",
      color: hull.severity === "ok" ? palette.text2 : palette.text1,
      align: "center" as const,
      limit: 180,
      alpha: dimFor(spotlight, hull.id),
      bounds: null,
      folder: false,
    }));
}

function symbolCandidates(
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): Candidate[] {
  const { index, view, palette, selectedNodeId, directMatchedNodes } = state;
  const wanted = (id: string) => id === selectedNodeId || (directMatchedNodes?.has(id) ?? false);
  const font = (id: string) => `${id === selectedNodeId ? 600 : 500} 11px Inter, sans-serif`;
  const color = (id: string) => (id === selectedNodeId ? palette.text1 : palette.text2);
  const out: Candidate[] = [];
  const containers = [...index.symbolContainerHulls].sort((a, b) => a.id.localeCompare(b.id));
  for (const hull of containers) {
    const node = index.nodeById.get(hull.id);
    if (node && !isSymbolVisibleAtScale(node, index, scale)) continue;
    if (!wanted(hull.id)) continue;
    out.push({
      id: hull.id,
      text: hull.title,
      sx: view.x + hull.center.x * view.k,
      sy: view.y + hull.bounds.y * view.k - 8,
      font: font(hull.id),
      color: color(hull.id),
      align: "center",
      limit: 160,
      alpha: dimFor(spotlight, hull.id),
      bounds: null,
      folder: false,
    });
  }
  const nodes = [...index.symbolNodes].sort(
    (a, b) => (b.fanIn ?? 0) - (a.fanIn ?? 0) || a.id.localeCompare(b.id),
  );
  for (const node of nodes) {
    if (!isSymbolVisibleAtScale(node, index, scale) || !wanted(node.id)) continue;
    out.push({
      id: node.id,
      text: node.title,
      sx: view.x + (node.rect.x + node.rect.width / 2) * view.k,
      sy: view.y + (node.rect.y + node.rect.height / 2 + (node.radius ?? 8)) * view.k + 11,
      font: font(node.id),
      color: color(node.id),
      align: "center",
      limit: 150,
      alpha: dimFor(spotlight, node.id),
      bounds: null,
      folder: false,
    });
  }
  return out;
}

function paint(
  ctx: CanvasRenderingContext2D,
  placer: LabelPlacer,
  c: Candidate,
  force: boolean,
): Rect | null {
  ctx.font = c.font;
  const display = fitText(ctx, c.text, c.limit);
  if (!display) return null;
  const w = ctx.measureText(display).width + 10;
  const rx = c.align === "center" ? c.sx - w / 2 : c.sx;
  const ry = c.sy - HEIGHT / 2;
  if (!placer.tryPlace(rx, ry, w, HEIGHT, 4, force)) return null;
  ctx.globalAlpha = c.alpha;
  ctx.fillStyle = "oklch(0.145 0.006 260 / 0.86)";
  ctx.beginPath();
  ctx.roundRect(rx, ry, w, HEIGHT, 4);
  ctx.fill();
  ctx.fillStyle = c.color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(display, rx + 5, c.sy);
  ctx.globalAlpha = 1;
  return { x: rx, y: ry, width: w, height: HEIGHT };
}

export function drawScreenLabels(
  ctx: CanvasRenderingContext2D,
  state: DrawState,
  spotlight: ReadonlySet<string> | null,
  scale: AtlasZoomScale,
): readonly PlacedFolderLabel[] {
  const placer = new LabelPlacer(state.width, state.height, state.obstacles);
  const ordered = [...folderCandidates(state, spotlight, scale)];
  const fileFade = scale === "overview" ? 0 : zoomAlpha(state.view.k, 0.38, 0.54);
  if (fileFade > 0.02) {
    for (const c of fileCandidates(state, spotlight))
      ordered.push({ ...c, alpha: c.alpha * fileFade });
  }
  if (scale !== "overview") ordered.push(...symbolCandidates(state, spotlight, scale));

  const placed: PlacedFolderLabel[] = [];
  const drawn = new Set<string>();
  const pinned = new Set([state.hoveredNodeId, state.selectedNodeId]);
  const late: Candidate[] = [];
  for (const c of ordered) {
    if (pinned.has(c.id)) late.push(c);
    const rect = paint(ctx, placer, c, false);
    if (rect) drawn.add(c.id);
    if (rect && c.folder && c.bounds) placed.push({ id: c.id, rect, bounds: c.bounds });
  }
  for (const c of late) {
    if (drawn.has(c.id)) continue;
    const rect = paint(ctx, placer, { ...c, alpha: 1 }, true);
    if (rect && c.folder && c.bounds) placed.push({ id: c.id, rect, bounds: c.bounds });
  }
  return placed;
}
