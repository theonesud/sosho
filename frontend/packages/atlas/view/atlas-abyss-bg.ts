import type { View } from "../../../shell/canvas/camera";

interface AbyssParticle {
  readonly xNorm: number;
  readonly yNorm: number;
  readonly r: number;
  readonly parallax: number;
  readonly phase: number;
  readonly speed: number;
  readonly layer: 0 | 1;
}

function createParticles(): readonly AbyssParticle[] {
  const list: AbyssParticle[] = [];
  let h = 1315423911;
  const next = (): number => {
    h ^= h << 5;
    h = Math.imul(h, 2654435761);
    return ((h >>> 0) % 10000) / 10000;
  };
  for (let i = 0; i < 48; i += 1) {
    const layer: 0 | 1 = i < 28 ? 0 : 1;
    list.push({
      xNorm: next(),
      yNorm: next(),
      r: layer === 0 ? 0.9 + next() * 0.9 : 1.3 + next() * 1.3,
      parallax: layer === 0 ? 0.14 : 0.32,
      phase: next() * Math.PI * 2,
      speed: 0.22 + next() * 0.38,
      layer,
    });
  }
  return list;
}

const ABYSS_PARTICLES = createParticles();

function wrapCoord(v: number, span: number): number {
  const m = v % span;
  return m < 0 ? m + span : m;
}

export function drawAbyssParticles(
  ctx: CanvasRenderingContext2D,
  view: View,
  width: number,
  height: number,
  time: number | undefined,
): void {
  if (width <= 0 || height <= 0) return;
  const t = time ?? 0;
  for (const layer of [0, 1] as const) {
    ctx.fillStyle = layer === 0 ? "rgba(155, 228, 240, 0.11)" : "rgba(100, 224, 238, 0.2)";
    ctx.beginPath();
    for (const p of ABYSS_PARTICLES) {
      if (p.layer !== layer) continue;
      const driftX = time !== undefined ? Math.sin(t * p.speed + p.phase) * 14 : 0;
      const driftY = time !== undefined ? Math.cos(t * p.speed * 0.8 + p.phase) * 10 : 0;
      const px = wrapCoord(p.xNorm * width + view.x * p.parallax + driftX, width);
      const py = wrapCoord(p.yNorm * height + view.y * p.parallax + driftY, height);
      ctx.moveTo(px + p.r, py);
      ctx.arc(px, py, p.r, 0, Math.PI * 2);
    }
    ctx.fill();
  }
}
