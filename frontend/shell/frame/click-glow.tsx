import { useEffect, useRef } from "react";

const DURATION_MS = 720;

function reduceMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function ClickGlow() {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const layer = ref.current;
    if (!layer) return;
    const onPointerDown = (event: PointerEvent) => {
      if (reduceMotion()) return;
      if (event.button !== 0) return;
      const rect = layer.getBoundingClientRect();
      const glow = document.createElement("span");
      glow.className = "click-glow";
      glow.style.left = `${event.clientX - rect.left}px`;
      glow.style.top = `${event.clientY - rect.top}px`;
      glow.dataset.state = "on";
      layer.append(glow);
      window.setTimeout(() => glow.remove(), DURATION_MS);
    };
    window.addEventListener("pointerdown", onPointerDown, { passive: true });
    return () => window.removeEventListener("pointerdown", onPointerDown);
  }, []);

  return <div ref={ref} className="click-glow-layer" aria-hidden="true" />;
}
