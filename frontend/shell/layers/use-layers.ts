import { useEffect, useRef } from "react";
import { createLayerStack, type LayerPriority, type LayerStack } from "./layer-stack";

export const layerStack: LayerStack = createLayerStack();

const TYPING = "input, textarea, select, [contenteditable=''], [contenteditable='true']";
const OWNS_ESCAPE = ["dialog", "alertdialog", "listbox"]
  .map((role) => `[role='${role}']:not([hidden]):not([data-closed])`)
  .join(", ");

export function escapeBlocked(target: EventTarget | null, root: ParentNode): boolean {
  if (target instanceof Element && target.closest(TYPING) !== null) return true;
  return root.querySelector(OWNS_ESCAPE) !== null;
}

export function useEscapeLayer(priority: LayerPriority, close: (() => void) | null) {
  const latest = useRef(close);
  latest.current = close;
  const active = close !== null;
  useEffect(() => {
    if (!active) return;
    return layerStack.register(priority, () => latest.current?.());
  }, [priority, active]);
}

export function useEscapeHandler() {
  useEffect(() => {
    const onKeyDown = (press: KeyboardEvent) => {
      if (press.key !== "Escape" || press.defaultPrevented) return;
      if (press.metaKey || press.ctrlKey || press.altKey) return;
      if (escapeBlocked(press.target, document)) return;
      if (layerStack.escape()) press.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
