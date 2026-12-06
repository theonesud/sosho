import { describe, expect, it } from "vitest";
import { openPanelId } from "./panel-target";

describe("side panel target", () => {
  it("opens only for the node that a click asked for and still has the one selection", () => {
    expect(openPanelId({ kind: "node", id: "a" }, "a")).toBe("a");
    expect(openPanelId({ kind: "node", id: "a" }, null)).toBeNull();
    expect(openPanelId({ kind: "node", id: "b" }, "a")).toBeNull();
    expect(openPanelId({ kind: "nodes", ids: ["a", "b"] }, "a")).toBeNull();
    expect(openPanelId({ kind: "none" }, "a")).toBeNull();
    expect(openPanelId({ kind: "wire", id: "a" }, "a")).toBeNull();
  });
});
