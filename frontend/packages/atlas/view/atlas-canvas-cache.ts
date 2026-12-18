import type { View } from "../../../shell/canvas/camera";
import type { AtlasHull } from "../scene/types";

const hullPathCache = new WeakMap<AtlasHull, Path2D>();

export function getHullPath(hull: AtlasHull): Path2D | null {
  if (typeof Path2D === "undefined" || hull.points.length < 3) return null;
  const cached = hullPathCache.get(hull);
  if (cached) return cached;
  const path = new Path2D();
  const len = hull.points.length;
  const first = hull.points[0];
  const last = hull.points[len - 1];
  if (!first || !last) return null;
  path.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
  for (let i = 0; i < len; i += 1) {
    const curr = hull.points[i];
    const next = hull.points[(i + 1) % len];
    if (!curr || !next) continue;
    path.quadraticCurveTo(curr.x, curr.y, (curr.x + next.x) / 2, (curr.y + next.y) / 2);
  }
  path.closePath();
  hullPathCache.set(hull, path);
  return path;
}

const MAX_CACHE_PX = 2880;
const OVERSCAN = 0.25;

export class StaticSceneCache {
  private canvas: HTMLCanvasElement | null = null;
  private cachedView: View | null = null;
  private cacheW = 0;
  private cacheH = 0;
  private key = "";

  tryBlit(
    ctx: CanvasRenderingContext2D,
    view: View,
    width: number,
    height: number,
    key: string,
  ): boolean {
    const el = this.canvas;
    const cv = this.cachedView;
    if (!el || !cv || el.width === 0 || el.height === 0 || key !== this.key) return false;
    const ratio = view.k / cv.k;
    if (ratio < 0.68 || ratio > 1.48) return false;
    const destX = view.x - cv.x * ratio;
    const destY = view.y - cv.y * ratio;
    const destW = this.cacheW * ratio;
    const destH = this.cacheH * ratio;
    if (destX > 0 || destY > 0 || destX + destW < width || destY + destH < height) {
      return false;
    }
    ctx.drawImage(el, 0, 0, el.width, el.height, destX, destY, destW, destH);
    return true;
  }

  tryBlitExact(
    ctx: CanvasRenderingContext2D,
    view: View,
    width: number,
    height: number,
    key: string,
  ): boolean {
    const el = this.canvas;
    const cv = this.cachedView;
    if (!el || !cv || el.width === 0 || el.height === 0 || key !== this.key) return false;
    if (Math.abs(view.k - cv.k) >= 1e-6) return false;
    const destX = view.x - cv.x;
    const destY = view.y - cv.y;
    const destW = this.cacheW;
    const destH = this.cacheH;
    if (destX > 0.5 || destY > 0.5 || destX + destW < width - 0.5 || destY + destH < height - 0.5) {
      return false;
    }
    ctx.drawImage(el, 0, 0, el.width, el.height, destX, destY, destW, destH);
    return true;
  }

  capture(
    view: View,
    width: number,
    height: number,
    dpr: number,
    key: string,
    drawBody: (offCtx: CanvasRenderingContext2D, offView: View, offW: number, offH: number) => void,
  ): boolean {
    if (typeof document === "undefined" || width <= 0 || height <= 0) return false;
    if (!this.canvas) this.canvas = document.createElement("canvas");
    const padX = width * OVERSCAN;
    const padY = height * OVERSCAN;
    const offW = width + padX * 2;
    const offH = height + padY * 2;
    const cacheDpr = Math.min(dpr, MAX_CACHE_PX / Math.max(offW, offH));
    const pw = Math.max(1, Math.round(offW * cacheDpr));
    const ph = Math.max(1, Math.round(offH * cacheDpr));
    if (this.canvas.width !== pw) this.canvas.width = pw;
    if (this.canvas.height !== ph) this.canvas.height = ph;
    const offCtx = this.canvas.getContext("2d");
    if (!offCtx) return false;
    const offView: View = { x: view.x + padX, y: view.y + padY, k: view.k };
    offCtx.setTransform(cacheDpr, 0, 0, cacheDpr, 0, 0);
    drawBody(offCtx, offView, offW, offH);
    this.cachedView = offView;
    this.cacheW = offW;
    this.cacheH = offH;
    this.key = key;
    return true;
  }

  clear(): void {
    this.cachedView = null;
    this.key = "";
  }
}

export class LabelLayerCache<T> {
  private canvas: HTMLCanvasElement | null = null;
  private key = "";
  private labels: readonly T[] = [];

  draw(
    ctx: CanvasRenderingContext2D,
    width: number,
    height: number,
    dpr: number,
    key: string,
    render: (offCtx: CanvasRenderingContext2D) => readonly T[],
  ): readonly T[] {
    if (typeof document === "undefined" || width <= 0 || height <= 0) {
      return render(ctx);
    }
    const pw = Math.max(1, Math.round(width * dpr));
    const ph = Math.max(1, Math.round(height * dpr));
    if (this.canvas && this.key === key && this.canvas.width === pw && this.canvas.height === ph) {
      ctx.drawImage(this.canvas, 0, 0, pw, ph, 0, 0, width, height);
      return this.labels;
    }
    if (!this.canvas) this.canvas = document.createElement("canvas");
    if (this.canvas.width !== pw) this.canvas.width = pw;
    if (this.canvas.height !== ph) this.canvas.height = ph;
    const offCtx = this.canvas.getContext("2d");
    if (!offCtx) return render(ctx);
    offCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    offCtx.clearRect(0, 0, width, height);
    this.labels = render(offCtx);
    this.key = key;
    ctx.drawImage(this.canvas, 0, 0, pw, ph, 0, 0, width, height);
    return this.labels;
  }

  clear(): void {
    this.key = "";
    this.labels = [];
  }
}
