import { useEffect, useRef } from "react";

const DURATION_MS = 720;
const FADE_MS = 400;
const MOVE_THRESHOLD_PX = 3;

function reduceMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ClickGlow() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    let release: (() => void) | null = null;

    const onPointerDown = (event: PointerEvent) => {
      if (reduceMotion()) return;
      if (event.button !== 0) return;
      release?.();
      const rect = layer.getBoundingClientRect();
      const startX = event.clientX;
      const startY = event.clientY;
      const glow = document.createElement("span");
      glow.className = "click-glow";
      glow.style.left = `${startX - rect.left}px`;
      glow.style.top = `${startY - rect.top}px`;
      glow.dataset.state = "on";
      layer.append(glow);
      let removeTimer: number | null = window.setTimeout(() => glow.remove(), DURATION_MS);
      let frame = 0;
      let x = startX;
      let y = startY;
      let held = false;

      const paint = () => {
        frame = 0;
        glow.style.translate = `${x - startX}px ${y - startY}px`;
      };
      const onMove = (move: PointerEvent) => {
        if (move.pointerId !== event.pointerId) return;
        x = move.clientX;
        y = move.clientY;
        if (!held) {
          if (Math.hypot(x - startX, y - startY) < MOVE_THRESHOLD_PX) return;
          held = true;
          if (removeTimer !== null) window.clearTimeout(removeTimer);
          removeTimer = null;
          if (!glow.isConnected) layer.append(glow);
          glow.dataset.state = "hold";
        }
        if (frame === 0) frame = window.requestAnimationFrame(paint);
      };
      const stop = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onEnd);
        window.removeEventListener("pointercancel", onEnd);
        if (frame !== 0) window.cancelAnimationFrame(frame);
        frame = 0;
        release = null;
      };
      const onEnd = (end: PointerEvent) => {
        if (end.pointerId !== event.pointerId) return;
        stop();
        if (!held) return;
        paint();
        glow.dataset.state = "off";
        window.setTimeout(() => glow.remove(), FADE_MS);
      };
      release = () => {
        stop();
        if (removeTimer !== null) window.clearTimeout(removeTimer);
        glow.remove();
      };
      window.addEventListener("pointermove", onMove, { passive: true });
      window.addEventListener("pointerup", onEnd, { passive: true });
      window.addEventListener("pointercancel", onEnd, { passive: true });
    };

    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    return () => {
      window.removeEventListener("pointerdown", onPointerDown);
      release?.();
    };
  }, []);

  return <div ref={ref} className="click-glow-layer" aria-hidden="true" />;
}
