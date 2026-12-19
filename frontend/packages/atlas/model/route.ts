import type { RouteBase, RouteCodec } from "../../../shell/package";

export interface AtlasRoute extends RouteBase {
  readonly kind: "atlas";
  readonly node: string | null;
}

const LEGACY_SUFFIXES = new Set(["", "architecture", "drift", "hotspots"]);

export function parseAtlasRoute(pathname: string, search: string): AtlasRoute | null {
  const path = pathname.replace(/\/+$/, "") || "/";
  if (path === "/") return { kind: "atlas", node: null };
  if (path !== "/atlas" && !path.startsWith("/atlas/")) return null;
  const suffix = path === "/atlas" ? "" : path.slice("/atlas/".length);
  if (!LEGACY_SUFFIXES.has(suffix)) return null;
  const params = new URLSearchParams(search);
  const node = params.get("node") || null;
  return { kind: "atlas", node };
}

export function formatAtlasRoute(route: AtlasRoute): string {
  const params = new URLSearchParams();
  if (route.node) params.set("node", route.node);
  const query = params.toString();
  return query ? `/?${query}` : "/";
}

export function isAtlasRoute(route: RouteBase): route is AtlasRoute {
  return route.kind === "atlas";
}

export const atlasRoutes: RouteCodec = {
  home: { kind: "atlas", node: null } satisfies AtlasRoute,
  homeLabel: "Go to Atlas",
  parse: parseAtlasRoute,
  format: (route) => (isAtlasRoute(route) ? formatAtlasRoute(route) : null),
};
