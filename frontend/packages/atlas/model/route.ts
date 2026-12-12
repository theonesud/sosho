import type { RouteBase, RouteCodec } from "../../../shell/package";

export interface AtlasRoute extends RouteBase {
  readonly kind: "atlas";
  readonly unit: string | null;
  readonly file: string | null;
  readonly node: string | null;
}

const LEGACY_SUFFIXES = new Set(["", "architecture", "drift", "hotspots"]);

export function parseAtlasRoute(pathname: string, search: string): AtlasRoute | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path !== "/atlas" && !path.startsWith("/atlas/")) return null;
  const suffix = path === "/atlas" ? "" : path.slice("/atlas/".length);
  if (!LEGACY_SUFFIXES.has(suffix)) return null;
  const params = new URLSearchParams(search);
  const unit = params.get("unit") || null;
  const file = params.get("file") || null;
  const node = params.get("node") || null;
  return { kind: "atlas", unit, file, node };
}

export function formatAtlasRoute(route: AtlasRoute): string {
  const params = new URLSearchParams();
  if (route.unit) params.set("unit", route.unit);
  if (route.file) params.set("file", route.file);
  if (route.node) params.set("node", route.node);
  const query = params.toString();
  return query ? `/atlas?${query}` : "/atlas";
}

export function isAtlasRoute(route: RouteBase): route is AtlasRoute {
  return route.kind === "atlas";
}

export const atlasRoutes: RouteCodec = {
  home: { kind: "atlas", unit: null, file: null, node: null } satisfies AtlasRoute,
  homeLabel: "Go to Atlas",
  parse: parseAtlasRoute,
  format: (route) => (isAtlasRoute(route) ? formatAtlasRoute(route) : null),
};
