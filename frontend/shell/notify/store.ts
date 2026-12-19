import type { RouteBase } from "../package";

export type NotifyTone = "info" | "success" | "warning" | "danger";

export const NOTIFY_LIMIT = 100;

export interface NotifyInput {
  readonly tone: NotifyTone;
  readonly text: string;
  readonly description?: string;
  readonly route?: RouteBase;
  readonly attention?: boolean;
  readonly dedupe?: string;
}

export interface NotifyEntry {
  readonly id: number;
  readonly at: number;
  readonly tone: NotifyTone;
  readonly text: string;
  readonly description?: string;
  readonly route?: RouteBase;
  readonly dedupe?: string;
  readonly unread: boolean;
  readonly attention: boolean;
}

export interface NotifyStore {
  readonly add: (input: NotifyInput) => NotifyEntry | null;
  readonly markAllRead: () => void;
  readonly open: (id: number) => NotifyEntry | null;
  readonly snapshot: () => readonly NotifyEntry[];
  readonly subscribe: (listener: () => void) => () => void;
}

export const unreadCount = (entries: readonly NotifyEntry[]): number =>
  entries.filter((entry) => entry.unread).length;

export const attentionCount = (entries: readonly NotifyEntry[]): number =>
  entries.filter((entry) => entry.attention).length;

export function createNotifyStore(
  now: () => number = Date.now,
  limit: number = NOTIFY_LIMIT,
): NotifyStore {
  let entries: readonly NotifyEntry[] = [];
  let nextId = 1;
  const listeners = new Set<() => void>();
  const commit = (next: readonly NotifyEntry[]) => {
    entries = next;
    for (const listener of [...listeners]) listener();
  };
  return {
    add: (input) => {
      const same = input.dedupe;
      if (same !== undefined && entries.some((e) => e.attention && e.dedupe === same)) {
        return null;
      }
      const entry: NotifyEntry = {
        id: nextId,
        at: now(),
        tone: input.tone,
        text: input.text,
        ...(input.description === undefined ? {} : { description: input.description }),
        ...(input.route === undefined ? {} : { route: input.route }),
        ...(same === undefined ? {} : { dedupe: same }),
        unread: true,
        attention: input.attention ?? input.tone === "danger",
      };
      nextId += 1;
      commit([entry, ...entries].slice(0, limit));
      return entry;
    },
    markAllRead: () => {
      if (!entries.some((entry) => entry.unread)) return;
      commit(entries.map((entry) => (entry.unread ? { ...entry, unread: false } : entry)));
    },
    open: (id) => {
      const found = entries.find((entry) => entry.id === id);
      if (found === undefined) return null;
      if (found.unread || found.attention) {
        commit(
          entries.map((entry) =>
            entry.id === id ? { ...entry, unread: false, attention: false } : entry,
          ),
        );
      }
      return found;
    },
    snapshot: () => entries,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

export const notifications: NotifyStore = createNotifyStore();
