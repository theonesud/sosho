export type Route =
  | { readonly kind: "list" }
  | { readonly kind: "editor"; readonly id: string }
  | {
      readonly kind: "run";
      readonly id: string;
      readonly runId: string;
      readonly node: string | null;
    };

const EDITOR_PREFIX = "#/w/";
const RUN_MARK = "/runs/";

export function parseRoute(hash: string): Route {
  if (!hash.startsWith(EDITOR_PREFIX) || hash.length === EDITOR_PREFIX.length) {
    return { kind: "list" };
  }
  const rest = hash.slice(EDITOR_PREFIX.length);
  const at = rest.indexOf(RUN_MARK);
  if (at < 0) return { kind: "editor", id: decodeURIComponent(rest) };
  const [runPart = "", query = ""] = rest.slice(at + RUN_MARK.length).split("?");
  const node = new URLSearchParams(query).get("node");
  return {
    kind: "run",
    id: decodeURIComponent(rest.slice(0, at)),
    runId: decodeURIComponent(runPart),
    node,
  };
}

export function routeHash(route: Route): string {
  switch (route.kind) {
    case "editor":
      return `${EDITOR_PREFIX}${encodeURIComponent(route.id)}`;
    case "run": {
      const base = `${EDITOR_PREFIX}${encodeURIComponent(route.id)}${RUN_MARK}${encodeURIComponent(route.runId)}`;
      return route.node === null ? base : `${base}?node=${encodeURIComponent(route.node)}`;
    }
    case "list":
      return "#/";
  }
}
