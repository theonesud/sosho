import { useMemo, useSyncExternalStore } from "react";
import { handleLocationChange, type NavGuard } from "./nav/guard";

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

function commit(url: string, replace: boolean): void {
  if (replace) window.history.replaceState(null, "", url);
  else window.history.pushState(null, "", url);
  committed = url;
  emit();
}

export function navigate(route: Route, options: { replace?: boolean } = {}): void {
  const url = formatRoute(route);
  const go = () => commit(url, options.replace === true);
  if (options.replace || guard === null) go();
  else guard.attempt(go);
}

export function installGuard(next: NavGuard): () => void {
  guard = next;
  const onPop = () =>
    handleLocationChange(next, committed, here(), {
      restore: (url) => window.history.pushState(null, "", url),
      apply: (url) => {
        window.history.replaceState(null, "", url);
        committed = url;
        emit();
      },
    });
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
