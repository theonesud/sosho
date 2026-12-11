import type { RouteBase, RouteCodec } from "../../../shell/package";

export type AtlasView = "architecture" | "drift" | "hotspots";

export interface AtlasRoute extends RouteBase {
  readonly kind: "atlas";
  readonly view: AtlasView;
  readonly unit: string | null;
  readonly node: string | null;
}

const VIEWS = new Set<AtlasView>(["architecture", "drift", "hotspots"]);

function parseView(raw: string | undefined): AtlasView | null {
  if (!raw) return "architecture";
  return VIEWS.has(raw as AtlasView) ? (raw as AtlasView) : null;
}

export function parseAtlasRoute(pathname: string, search: string): AtlasRoute | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path !== "/atlas" && !path.startsWith("/atlas/")) return null;
  const suffix = path === "/atlas" ? "" : path.slice("/atlas/".length);
  if (suffix.includes("/")) return null;
  const view = parseView(suffix || undefined);
  if (!view) return null;
  const params = new URLSearchParams(search);
  const unit = params.get("unit") || null;
  const node = params.get("node") || null;
  return { kind: "atlas", view, unit, node };
}

export function formatAtlasRoute(route: AtlasRoute): string {
  const params = new URLSearchParams();
  if (route.unit) params.set("unit", route.unit);
  if (route.node) params.set("node", route.node);
  const query = params.toString();
  const base = `/atlas/${route.view}`;
  return query ? `${base}?${query}` : base;
}

export function isAtlasRoute(route: RouteBase): route is AtlasRoute {
  return route.kind === "atlas";
}

export const atlasRoutes: RouteCodec = {
  home: { kind: "atlas", view: "architecture", unit: null, node: null } satisfies AtlasRoute,
  homeLabel: "Go to Atlas",
  parse: parseAtlasRoute,
  format: (route) => (isAtlasRoute(route) ? formatAtlasRoute(route) : null),
};
