import { describe, expect, it } from "vitest";
import type { AtlasGraphNode, AtlasIssueKey } from "../scene/types";
import { issueColorHex, primaryIssueKind, wireIssueRgb } from "./atlas-issue-stamps";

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

  it("provides distinct colors for cell issues and connection kinds", () => {
    expect(issueColorHex("public_secret")).toBe("#ff4f8b");
    expect(issueColorHex("duplicates")).toBe("#32e6c8");
    expect(wireIssueRgb("violation").hex).toBe("#ff4b63");
    expect(wireIssueRgb("cycle").hex).toBe("#ff9c42");
    expect(wireIssueRgb("hidden_coupling").hex).toBe("#f7c244");
  });
});
