export const LAYER_ORDER = [
  "menu",
  "large-card",
  "card",
  "selection",
  "tour",
  "side-panel",
] as const;

export type LayerPriority = (typeof LAYER_ORDER)[number];

interface Entry {
  readonly priority: number;
  readonly order: number;
  readonly close: () => void;
}

export interface LayerStack {
  readonly register: (priority: LayerPriority, close: () => void) => () => void;
  readonly escape: () => boolean;
  readonly size: () => number;
}

export function createLayerStack(): LayerStack {
  const entries = new Set<Entry>();
  let counter = 0;
  return {
    register: (priority, close) => {
      counter += 1;
      const entry: Entry = { priority: LAYER_ORDER.indexOf(priority), order: counter, close };
      entries.add(entry);
      return () => {
        entries.delete(entry);
      };
    },
    escape: () => {
      let top: Entry | null = null;
      for (const entry of entries) {
        if (top === null || entry.priority < top.priority) top = entry;
        else if (entry.priority === top.priority && entry.order > top.order) top = entry;
      }
      if (top === null) return false;
      top.close();
      return true;
    },
    size: () => entries.size,
  };
}
