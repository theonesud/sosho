import { useMemo, useSyncExternalStore } from "react";
import { handleLocationChange, type Move, type NavGuard } from "./nav/guard";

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

const CHANGE_EVENT = "sosho:navigate";

export function parseRoute(pathname: string, search: string): Route {
  const path = pathname.replace(/\/+$/, "") || "/";
  const params = new URLSearchParams(search);
  const runId = params.get("run") || null;
  const asked = Number(params.get("v"));
  const version = Number.isInteger(asked) && asked > 0 ? asked : null;
  if (path === "/") return { kind: "home", runId };
  const match = /^\/w\/([^/]+)$/.exec(path);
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
      return `/${query(route.runId)}`;
    case "workflow":
      return `/w/${encodeURIComponent(route.id)}${query(route.runId, route.version, route.node)}`;
    case "not-found":
      return "/";
  }
}

const here = () => window.location.pathname + window.location.search;

let committed = typeof window === "undefined" ? "/" : here();
let guard: NavGuard | null = null;

const emit = () => window.dispatchEvent(new Event(CHANGE_EVENT));

export function applyMove(move: Move): void {
  if (move.replace) window.history.replaceState(null, "", move.url);
  else window.history.pushState(null, "", move.url);
  committed = move.url;
  emit();
}

export function navigate(route: Route, options: { replace?: boolean } = {}): void {
  const move = { url: formatRoute(route), replace: options.replace === true };
  if (options.replace || guard === null || guard.attempt(move) === "go") applyMove(move);
}

export function installGuard(next: NavGuard): () => void {
  guard = next;
  const onPop = () => {
    const decision = handleLocationChange(next, committed, here());
    if (decision.kind === "apply") applyMove(decision.move);
    if (decision.kind === "restore") window.history.pushState(null, "", decision.url);
  };
  window.addEventListener("popstate", onPop);
  return () => {
    guard = null;
    window.removeEventListener("popstate", onPop);
  };
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => window.removeEventListener(CHANGE_EVENT, onChange);
}

export function useRoute(): Route {
  const location = useSyncExternalStore(
    subscribe,
    () => committed,
    () => "/",
  );
  return useMemo(() => {
    const at = location.indexOf("?");
    return at < 0
      ? parseRoute(location, "")
      : parseRoute(location.slice(0, at), location.slice(at));
  }, [location]);
}

export function screenOf(route: Route): "workspace" | "not-found" {
  return route.kind === "not-found" ? "not-found" : "workspace";
}
