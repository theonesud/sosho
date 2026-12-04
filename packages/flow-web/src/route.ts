export type Route = { readonly kind: "list" } | { readonly kind: "editor"; readonly id: string };

const EDITOR_PREFIX = "#/w/";

export function parseRoute(hash: string): Route {
  if (hash.startsWith(EDITOR_PREFIX) && hash.length > EDITOR_PREFIX.length) {
    return { kind: "editor", id: decodeURIComponent(hash.slice(EDITOR_PREFIX.length)) };
  }
  return { kind: "list" };
}

export function routeHash(route: Route): string {
  return route.kind === "editor" ? `${EDITOR_PREFIX}${encodeURIComponent(route.id)}` : "#/";
}
