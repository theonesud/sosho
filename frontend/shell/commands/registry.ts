import { useEffect, useRef, useSyncExternalStore } from "react";
import type { Command, CommandView, PaletteItem, Runner } from "./command";

export interface CommandRegistry {
  readonly setCommands: (commands: readonly Command[]) => void;
  readonly register: (runners: Readonly<Record<string, Runner>>) => () => void;
  readonly setItems: (source: string, items: readonly PaletteItem[]) => void;
  readonly list: () => readonly CommandView[];
  readonly items: () => readonly PaletteItem[];
  readonly run: (id: string) => boolean;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createCommandRegistry(): CommandRegistry {
  let commands: readonly Command[] = [];
  const stacks = new Map<string, Runner[]>();
  const sources = new Map<string, readonly PaletteItem[]>();
  const listeners = new Set<() => void>();
  let view: readonly CommandView[] = [];
  let all: readonly PaletteItem[] = [];
  const rebuild = () => {
    view = commands.map((command) => ({
      ...command,
      runner: stacks.get(command.id)?.at(-1) ?? null,
    }));
    all = [...sources.values()].flat();
    for (const listener of listeners) listener();
  };
  return {
    setCommands: (next) => {
      commands = next;
      rebuild();
    },
    register: (runners) => {
      const entries = Object.entries(runners);
      for (const [id, runner] of entries) {
        const stack = stacks.get(id) ?? [];
        stack.push(runner);
        stacks.set(id, stack);
      }
      rebuild();
      return () => {
        for (const [id, runner] of entries) {
          const stack = stacks.get(id) ?? [];
          const at = stack.lastIndexOf(runner);
          if (at >= 0) stack.splice(at, 1);
        }
        rebuild();
      };
    },
    setItems: (source, items) => {
      sources.set(source, items);
      rebuild();
    },
    list: () => view,
    items: () => all,
    run: (id) => {
      const runner = stacks.get(id)?.at(-1);
      if (!runner || !(runner.enabled?.() ?? true)) return false;
      runner.run();
      return true;
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export const registry = createCommandRegistry();

export function useCommandList(): readonly CommandView[] {
  return useSyncExternalStore(registry.subscribe, registry.list);
}

export function usePaletteItems(): readonly PaletteItem[] {
  return useSyncExternalStore(registry.subscribe, registry.items);
}

export function useRunners(runners: Readonly<Record<string, Runner>>) {
  const latest = useRef(runners);
  latest.current = runners;
  useEffect(() => {
    const ids = Object.keys(latest.current);
    const proxied: Record<string, Runner> = {};
    for (const id of ids) {
      proxied[id] = {
        run: () => latest.current[id]?.run(),
        enabled: () => latest.current[id]?.enabled?.() ?? true,
      };
    }
    return registry.register(proxied);
  }, []);
}

export function useRegisterItems(source: string, items: readonly PaletteItem[]) {
  useEffect(() => {
    registry.setItems(source, items);
    return () => registry.setItems(source, []);
  }, [source, items]);
}
