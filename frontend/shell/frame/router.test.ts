import { describe, expect, it } from "vitest";
import type { RouteBase, RouteCodec } from "../package";
import { createGuard, handleLocationChange } from "./nav-guard";
import { formatRoute, moveFor, parseRoute, setRouteCodecs, splitLocation } from "./router";

const docs: RouteCodec = {
  home: { kind: "home" },
  homeLabel: "Home",
  parse: (pathname, search) =>
    pathname.startsWith("/docs/") ? { kind: "doc", id: pathname.slice(6), search } : null,
  format: (route) => (route.kind === "doc" ? `/docs/${String(route.id)}` : null),
};
const root: RouteCodec = {
  home: { kind: "home" },
  homeLabel: "Home",
  parse: (pathname) => (pathname === "/" ? { kind: "home" } : null),
  format: (route) => (route.kind === "home" ? "/" : null),
};

describe("J12 shell routing", () => {
  it("asks each codec in order, then guards back-button moves while the editor is dirty", () => {
    setRouteCodecs([]);
    expect(parseRoute("/", "")).toEqual({ kind: "not-found" });
    expect(formatRoute({ kind: "doc" })).toBe("/");

    setRouteCodecs([docs, root]);
    expect(parseRoute("/docs/a", "?x=1")).toEqual({ kind: "doc", id: "a", search: "?x=1" });
    expect(parseRoute("/", "")).toEqual({ kind: "home" });
    expect(parseRoute("/nope", "")).toEqual({ kind: "not-found" });
    expect(formatRoute({ kind: "doc", id: "a" })).toBe("/docs/a");
    expect(formatRoute({ kind: "home" })).toBe("/");
    expect(formatRoute({ kind: "other" })).toBe("/");

    expect(splitLocation("/docs/a")).toEqual(["/docs/a", ""]);
    expect(splitLocation("/docs/a?v=2&run=r")).toEqual(["/docs/a", "?v=2&run=r"]);
    const route: RouteBase = { kind: "doc", id: "b" };
    expect(moveFor(route, false)).toEqual({ url: "/docs/b", replace: false });
    expect(moveFor(route, true)).toEqual({ url: "/docs/b", replace: true });

    const guard = createGuard();
    expect(handleLocationChange(guard, "/docs/a", "/docs/a")).toEqual({ kind: "ignore" });
    expect(handleLocationChange(guard, "/docs/a", "/")).toEqual({
      kind: "apply",
      move: { url: "/", replace: true },
    });
    guard.setDirty(true);
    expect(handleLocationChange(guard, "/docs/a", "/")).toEqual({
      kind: "restore",
      url: "/docs/a",
    });
    expect(guard.held()).toEqual({ url: "/", replace: true });
    expect(guard.discard()).toEqual({ url: "/", replace: true });
    expect(handleLocationChange(guard, "/docs/a", "/")).toMatchObject({ kind: "apply" });
    setRouteCodecs([]);
  });
});
