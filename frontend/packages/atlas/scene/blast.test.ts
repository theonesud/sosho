import { describe, expect, it } from "vitest";
import { blastRadius } from "./blast";

describe("blastRadius", () => {
  it("finds upstream and downstream neighbors within maxDepth", () => {
    const edges = [
      { id: "e1", from: "a", to: "b" },
      { id: "e2", from: "b", to: "c" },
      { id: "e3", from: "c", to: "d" },
      { id: "e4", from: "d", to: "e" },
    ];
    const result = blastRadius(edges, "c", 1);
    expect([...result.upstream]).toEqual(["b"]);
    expect([...result.downstream]).toEqual(["d"]);
    expect([...result.edgeIds].sort()).toEqual(["e2", "e3"]);
  });
});
