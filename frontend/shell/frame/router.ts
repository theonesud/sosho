import { useMemo, useSyncExternalStore } from "react";
import type { RouteBase, RouteCodec } from "../package";
import type { Move, NavGuard } from "./nav-guard";
import { handleLocationChange } from "./nav-guard";

const CHANGE_EVENT = "sosho:navigate";
const NOT_FOUND: RouteBase = { kind: "not-found" };

let codecs: readonly RouteCodec[] = [];

export function setRouteCodecs(next: readonly RouteCodec[]): void {
  codecs = next;
}

export function parseRoute(pathname: string, search: string): RouteBase {
  for (const codec of codecs) {
    const route = codec.parse(pathname, search);
    if (route !== null) return route;
  }
  return NOT_FOUND;
}

export function formatRoute(route: RouteBase): string {
  for (const codec of codecs) {
    const url = codec.format(route);
    if (url !== null) return url;
  }
  return "/";
}

export function splitLocation(location: string): readonly [string, string] {
  const at = location.indexOf("?");
  return at < 0 ? [location, ""] : [location.slice(0, at), location.slice(at)];
}

export function moveFor(route: RouteBase, replace: boolean): Move {
  return { url: formatRoute(route), replace };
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

export interface NavigateOptions {
  readonly replace?: boolean;
  readonly force?: boolean;
}

export function navigate(route: RouteBase, options: NavigateOptions = {}): void {
  const move = moveFor(route, options.replace === true);
  if (options.force === true || guard === null || guard.attempt(move) === "go") applyMove(move);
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

export function useRoute(): RouteBase {
  const location = useSyncExternalStore(
    subscribe,
    () => committed,
    () => "/",
  );
  return useMemo(() => {
    const [pathname, search] = splitLocation(location);
    return parseRoute(pathname, search);
  }, [location]);
}
