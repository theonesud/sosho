import type { ContextTarget } from "./scene";

export function contextTargetOf(target: EventTarget | null): ContextTarget {
  if (!(target instanceof Element)) return { kind: "canvas" };
  const node = target.closest("[data-node-card]")?.getAttribute("data-path");
  if (node) return { kind: "node", id: node };
  const wire = target.closest("[data-wire]")?.getAttribute("data-wire");
  return wire ? { kind: "wire", id: wire } : { kind: "canvas" };
}
