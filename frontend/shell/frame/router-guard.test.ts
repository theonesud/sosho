/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import type { RouteCodec } from "../package";
import { createGuard } from "./nav-guard";
import { installGuard, navigate, setRouteCodecs } from "./router";

const docs: RouteCodec = {
  home: { kind: "home" },
  homeLabel: "Home",
  parse: () => null,
  format: (route) => (route.kind === "doc" ? `/docs/${String(route.id)}` : null),
};

describe("J20 navigate and the dirty guard", () => {
  it("holds a replace move while dirty and lets a forced move through", () => {
    setRouteCodecs([docs]);
    const guard = createGuard();
    const uninstall = installGuard(guard);
    try {
      navigate({ kind: "doc", id: "a" });
      expect(window.location.pathname).toBe("/docs/a");
      guard.setDirty(true);
      navigate({ kind: "doc", id: "b" }, { replace: true });
      expect(window.location.pathname).toBe("/docs/a");
      expect(guard.held()).toEqual({ url: "/docs/b", replace: true });
      guard.stay();
      navigate({ kind: "doc", id: "c" }, { replace: true, force: true });
      expect(window.location.pathname).toBe("/docs/c");
      expect(guard.held()).toBeNull();
    } finally {
      uninstall();
      setRouteCodecs([]);
    }
  });
});
