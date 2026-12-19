import { describe, expect, it } from "vitest";
import { failedPaths } from "./failed-tour";

describe("failed node list", () => {
  it("keeps graph order and only failed nodes", () => {
    const order = [{ path: "start" }, { path: "a" }, { path: "sub/b" }, { path: "end" }];
    const status: Record<string, string> = {
      start: "done",
      a: "failed",
      "sub/b": "failed",
      end: "pending",
    };
    expect(failedPaths(order, (path) => status[path] ?? "pending")).toEqual(["a", "sub/b"]);
  });

  it("is empty when nothing failed", () => {
    expect(failedPaths([{ path: "a" }], () => "done")).toEqual([]);
  });
});
