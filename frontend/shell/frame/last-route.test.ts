import { describe, expect, it } from "vitest";
import { createRouteMemory } from "./last-route";

describe("route memory", () => {
  const home = { kind: "home" };

  it("recalls the last route of each section", () => {
    const memory = createRouteMemory();
    memory.remember("workflow", { kind: "workflow", id: "a" }, home);
    memory.remember("workflow", { kind: "workflow", id: "b" }, home);
    memory.remember("atlas", { kind: "atlas", node: null }, { kind: "atlas-home" });
    expect(memory.recall("workflow")).toEqual({ kind: "workflow", id: "b" });
    expect(memory.recall("atlas")).toEqual({ kind: "atlas", node: null });
    expect(memory.recall("other")).toBeNull();
  });

  it("skips the home route and the not-found route", () => {
    const memory = createRouteMemory();
    memory.remember("workflow", { kind: "workflow", id: "a" }, home);
    memory.remember("workflow", home, home);
    memory.remember("workflow", { kind: "not-found" }, home);
    expect(memory.recall("workflow")).toEqual({ kind: "workflow", id: "a" });
  });
});
