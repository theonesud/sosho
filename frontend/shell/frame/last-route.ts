import type { RouteBase } from "../package";

export interface RouteMemory {
  readonly remember: (section: string, route: RouteBase, home: RouteBase) => void;
  readonly recall: (section: string) => RouteBase | null;
}

export function createRouteMemory(): RouteMemory {
  const store = new Map<string, RouteBase>();
  return {
    remember: (section, route, home) => {
      if (route.kind === home.kind || route.kind === "not-found") return;
      store.set(section, route);
    },
    recall: (section) => store.get(section) ?? null,
  };
}

export const routeMemory = createRouteMemory();
