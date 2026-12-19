import type { RouteBase, RouteCodec } from "../../../shell/package";

export type Route =
  | { readonly kind: "home"; readonly runId: string | null }
  | {
      readonly kind: "workflow";
      readonly id: string;
      readonly version: number | null;
      readonly runId: string | null;
      readonly node: string | null;
    }
  | { readonly kind: "not-found" };

export function parseRoute(pathname: string, search: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(search);
  const runId = params.get("run") || null;
  const asked = Number(params.get("v"));
  const version = Number.isInteger(asked) && asked > 0 ? asked : null;
  if (path === "/workflows") return { kind: "home", runId };
  const match = /^\/workflow\/w\/([^/]+)$/.exec(path);
  if (match?.[1]) {
    try {
      const node = params.get("node") || null;
      return { kind: "workflow", id: decodeURIComponent(match[1]), version, runId, node };
    } catch {
      return { kind: "not-found" };
    }
  }
  return { kind: "not-found" };
}

export function formatRoute(route: Route): string {
  const query = (
    runId: string | null,
    version: number | null = null,
    node: string | null = null,
  ) => {
    const parts = [
      ...(version === null ? [] : [`v=${version}`]),
      ...(runId ? [`run=${encodeURIComponent(runId)}`] : []),
      ...(runId && node ? [`node=${encodeURIComponent(node)}`] : []),
    ];
    return parts.length > 0 ? `?${parts.join("&")}` : "";
  };
  switch (route.kind) {
    case "home":
      return `/workflows${query(route.runId)}`;
    case "workflow":
      return `/workflow/w/${encodeURIComponent(route.id)}${query(route.runId, route.version, route.node)}`;
    case "not-found":
      return "/";
  }
}

export function isRoute(route: RouteBase): route is Route {
  return route.kind === "home" || route.kind === "workflow" || route.kind === "not-found";
}

export const workflowRoutes: RouteCodec = {
  home: { kind: "home", runId: null } satisfies Route,
  homeLabel: "Go to workflows",
  parse: (pathname, search) => {
    const route = parseRoute(pathname, search);
    return route.kind === "not-found" ? null : route;
  },
  format: (route) => (isRoute(route) && route.kind !== "not-found" ? formatRoute(route) : null),
};
