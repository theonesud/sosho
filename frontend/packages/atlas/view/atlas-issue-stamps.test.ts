import { describe, expect, it } from "vitest";
import type { AtlasGraphNode, AtlasHull, AtlasIssueKey } from "../scene/types";
import {
  issueColorHex,
  issueMotionBreath,
  primaryIssueKind,
  wireIssueRgb,
} from "./atlas-issue-stamps";

function makeNode(
  partial: Partial<AtlasGraphNode> & Pick<AtlasGraphNode, "id" | "kind" | "title">,
): AtlasGraphNode {
  return {
    subtitle: "",
    severity: "ok",
    badges: [],
    rect: { x: 0, y: 0, width: 40, height: 40 },
    parentId: null,
    issues: new Set<AtlasIssueKey>(),
    apiTone: null,
    hotspotScore: 0,
    isDead: false,
    isGod: false,
    ...partial,
  };
}

function makeHull(id: string): AtlasHull {
  return {
    id,
    kind: "file",
    parentId: "src",
    title: id,
    subtitle: "",
    severity: "ok",
    points: [],
    bounds: { x: 0, y: 0, width: 80, height: 80 },
    center: { x: 40, y: 40 },
    issueCount: 1,
    memberIds: [id],
  };
}

describe("atlas issue stamps", () => {
  it("maps node issues and active filter sets to canonical cell issue kinds", () => {
    const node = makeNode({
      id: "a.ts",
      kind: "file",
      title: "a.ts",
      issues: new Set<AtlasIssueKey>(["hotspots", "cycles"]),
    });
    expect(primaryIssueKind(node, undefined)).toBe("cycle");
    expect(primaryIssueKind(node, new Set<AtlasIssueKey>(["hotspots"]))).toBe("hotspots");
    expect(primaryIssueKind(node, new Set<AtlasIssueKey>(["untested"]))).toBeNull();
  });

  it("derives issue-specific motion profiles", () => {
    const hull = makeHull("src/a.ts");
    const hull2 = makeHull("src/b.ts");
    expect(issueMotionBreath("unused_code", hull, 0, 1)).toBeUndefined();

    const dup1 = issueMotionBreath("duplicates", hull, 0, 1);
    const dup2 = issueMotionBreath("duplicates", hull2, 0, 1);
    expect(dup1?.seed).toBe(0);
    expect(dup1).toEqual(dup2);

    const lowHot = issueMotionBreath("hotspots", hull, 10, 1);
    const highHot = issueMotionBreath("hotspots", hull, 80, 1);
    expect(highHot?.speed ?? 0).toBeGreaterThan(lowHot?.speed ?? 0);

    const god = issueMotionBreath("god_modules", hull, 0, 1);
    const complex = issueMotionBreath("complexity", hull, 0, 1);
    expect(god?.tremor ?? 0).toBeGreaterThan(0);
    expect(complex?.tremor ?? 0).toBeGreaterThan(0);
  });

  it("provides distinct colors for cell issues and connection kinds", () => {
    expect(issueColorHex("public_secret")).toBe("#ff4f8b");
    expect(issueColorHex("duplicates")).toBe("#32e6c8");
    expect(wireIssueRgb("violation").hex).toBe("#ff4b63");
    expect(wireIssueRgb("cycle").hex).toBe("#ff9c42");
    expect(wireIssueRgb("hidden_coupling").hex).toBe("#f7c244");
  });
});
