export interface Hovered {
  readonly wire: string | null;
  readonly node: string | null;
}

export const NOTHING_HOVERED: Hovered = { wire: null, node: null };

export interface LabelFacts {
  readonly id: string;
  readonly fromPath: string;
  readonly toPath: string;
  readonly selected: boolean;
  readonly hovered: Hovered;
}

export function labelVisible({ id, fromPath, toPath, selected, hovered }: LabelFacts): boolean {
  if (selected) return true;
  if (hovered.wire === id) return true;
  return hovered.node !== null && (hovered.node === fromPath || hovered.node === toPath);
}

export function hoverOf(target: EventTarget | null): Hovered {
  if (!(target instanceof Element)) return NOTHING_HOVERED;
  const wire = target.closest("[data-wire]")?.getAttribute("data-wire") ?? null;
  const node = target.closest("[data-node-card]")?.getAttribute("data-path") ?? null;
  return { wire, node };
}
