import { describe, expect, it } from "vitest";
import { countLine, groupCounts, popTrail, pushTrail, type TrailEntry } from "./trail";

const at = (nodeId: string, detour = false): TrailEntry => ({
  nodeId,
  edgeId: null,
  detour,
  view: { x: 0, y: 0, k: 1 },
});

describe("back stack", () => {
  it("returns to the previous target in reverse order", () => {
    let trail = pushTrail([], at("a"));
    trail = pushTrail(trail, at("b"));
    const first = popTrail(trail);
    expect(first.entry?.nodeId).toBe("b");
    expect(popTrail(first.rest).entry?.nodeId).toBe("a");
    expect(popTrail([]).entry).toBeNull();
  });

  it("does not push the same target twice in a row", () => {
    const trail = pushTrail(pushTrail([], at("a")), at("a"));
    expect(trail).toHaveLength(1);
  });

  it("keeps a limited history", () => {
    let trail: readonly TrailEntry[] = [];
    for (let i = 0; i < 50; i++) trail = pushTrail(trail, at(`n${i}`));
    expect(trail).toHaveLength(30);
    expect(trail.at(-1)?.nodeId).toBe("n49");
  });
});

describe("group counts", () => {
  const stories = [{ items: [1, 2, 3] }, { items: [1] }, { items: [1, 2] }];

  it("sums findings and counts groups from the same stories", () => {
    expect(groupCounts(stories)).toEqual({ groups: 3, findings: 6 });
  });

  it("takes the finding total from the shared source when given", () => {
    expect(groupCounts(stories, 185)).toEqual({ groups: 3, findings: 185 });
  });

  it("says both meanings", () => {
    expect(countLine(3, groupCounts(stories))).toBe(
      "3 findings here. 3 groups, 6 findings in all.",
    );
    expect(countLine(1, groupCounts([{ items: [1] }]))).toBe("1 finding");
  });
});
