import { describe, expect, it } from "vitest";
import type { AtlasGraphEdge, AtlasGraphNode } from "../scene/types";
import {
  BUSINESS_GROUPS,
  formatFilteredIssuesForAgent,
  formatIssueForAgent,
  formatNodeFindingsForAgent,
  healthVerdict,
  PRIMARY_BUSINESS_KEYS,
  plainEdgeLabel,
  summarizeNodeIssues,
  TECHNICAL_ISSUE_KEYS,
} from "./business-copy";
import { EMPTY_FINDINGS_BUCKET, type FindingsBucket } from "./findings-index";
import type { AtlasSnapshot } from "./schema";

describe("atlas business copy and agent export", () => {
  it("computes health verdict and plain node summary", () => {
    expect(healthVerdict(2, 1)).toEqual({ label: "Needs fix before release", tone: "danger" });
    expect(healthVerdict(0, 3)).toEqual({ label: "Watch closely", tone: "warning" });
    expect(healthVerdict(0, 0)).toEqual({ label: "Healthy", tone: "ok" });

    const bucket: FindingsBucket = {
      ...EMPTY_FINDINGS_BUCKET,
      brokenCalls: [
        { issue: "broken_call", method: "GET", path_norm: "/api/items", file: "a.ts", line: 10 },
      ],
    };
    expect(summarizeNodeIssues(bucket, false)).toBe("This area has 1 API contract issue.");
    expect(summarizeNodeIssues(EMPTY_FINDINGS_BUCKET, false)).toBe(
      "No automatic issues detected in this area.",
    );
  });

  it("formats plain edge labels and agent markdown briefs", () => {
    const edge: AtlasGraphEdge = {
      id: "e1",
      kind: "api_drift",
      from: "a.ts",
      to: "b.py",
      label: "GET /api/items",
      severity: "danger",
      detail: "status mismatch",
      count: 3,
    };
    expect(plainEdgeLabel(edge)).toBe("3 data mismatches");

    const single = formatIssueForAgent({
      issueKey: "broken_call",
      severity: "Error",
      locations: ["frontend/a.ts:12"],
      detail: "GET /api/missing",
    });
    expect(single).toContain("### Fix: Broken API call (Error)");
    expect(single).toContain("- Locations: frontend/a.ts:12");
    expect(single).toContain("- Verify: make test FAST=1");

    const node: AtlasGraphNode = {
      id: "frontend/a.ts",
      kind: "file",
      title: "a.ts",
      subtitle: "10 lines",
      severity: "danger",
      badges: [],
      rect: { x: 0, y: 0, width: 10, height: 10 },
      parentId: "frontend",
      issues: new Set(["broken_call"]),
      apiTone: "danger",
      hotspotScore: 0,
      isDead: false,
      isGod: false,
      filePath: "frontend/a.ts",
    };
    const bucket: FindingsBucket = {
      ...EMPTY_FINDINGS_BUCKET,
      brokenCalls: [
        {
          issue: "broken_call",
          method: "GET",
          path_norm: "/api/missing",
          file: "frontend/a.ts",
          line: 12,
        },
      ],
    };
    const nodeBrief = formatNodeFindingsForAgent(node, bucket, false);
    expect(nodeBrief).toContain("# Atlas Fix Brief: a.ts");
    expect(nodeBrief).toContain("frontend/a.ts:12");

    const snapshot: AtlasSnapshot = {
      meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
      units: [],
      modules: [],
      module_edges: [],
      cycles: [],
      arch_violations: [],
      api_edges: [],
      api_contracts: [],
      api_drift: [
        {
          issue: "broken_call",
          method: "GET",
          path_norm: "/api/missing",
          file: "frontend/a.ts",
          line: 12,
        },
      ],
      type_drift: [],
      hotspots: [],
      complexity: [],
      duplicates: [],
      dead_symbols: [],
      env_drift: [],
      untested: [],
      test_only: [],
      hidden_coupling: [],
      config_drift: [],
      doc_drift: [],
      symbols: [],
    };
    const filtered = formatFilteredIssuesForAgent(snapshot, new Set(["broken_call"]), "");
    expect(filtered).toContain("# Filtered Atlas Fix Brief");
    expect(filtered).toContain("GET /api/missing");

    expect(BUSINESS_GROUPS).toHaveLength(4);
    expect(PRIMARY_BUSINESS_KEYS).toContain("public_secret");
    expect(TECHNICAL_ISSUE_KEYS).toContain("complexity");
    expect(PRIMARY_BUSINESS_KEYS).not.toContain("complexity");
  });
});
