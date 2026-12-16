import { describe, expect, it } from "vitest";
import type { AtlasGraphEdge, AtlasGraphNode } from "../scene/types";
import {
  BUSINESS_GROUPS,
  categoryIssueCounts,
  formatFilteredIssuesForAgent,
  formatIssueForAgent,
  formatNodeFindingsForAgent,
  healthVerdict,
  issueKeysForCategory,
  PRIMARY_BUSINESS_KEYS,
  plainEdgeLabel,
  summarizeNodeIssues,
} from "./business-copy";
import {
  buildFindingsIndex,
  countBucketErrors,
  EMPTY_FINDINGS_BUCKET,
  type FindingsBucket,
  issueBreakdownForNode,
} from "./findings-index";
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

    const secretBucket: FindingsBucket = {
      ...EMPTY_FINDINGS_BUCKET,
      envDrift: [
        { issue: "public_secret", name: "NEXT_PUBLIC_SECRET", file: "a.ts", line: 1 },
        { issue: "missing_in_infra", name: "API_URL", file: "a.ts", line: 2 },
      ],
    };
    expect(countBucketErrors(secretBucket, false)).toBe(1);
    expect(countBucketErrors(EMPTY_FINDINGS_BUCKET, true)).toBe(1);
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
      security_issues: [],
      perf_issues: [],
      a11y_issues: [],
      prod_errors: [],
      symbols: [],
    };
    const filtered = formatFilteredIssuesForAgent(snapshot, new Set(["broken_call"]), "");
    expect(filtered).toContain("# Filtered Atlas Fix Brief");
    expect(filtered).toContain("GET /api/missing");

    expect(BUSINESS_GROUPS).toHaveLength(4);
    expect(PRIMARY_BUSINESS_KEYS).toHaveLength(13);
    expect(PRIMARY_BUSINESS_KEYS).toContain("public_secret");
    expect(PRIMARY_BUSINESS_KEYS).toContain("security_issues");
    expect(PRIMARY_BUSINESS_KEYS).toContain("prod_errors");
    expect(issueKeysForCategory("live_risk")).toEqual(
      new Set(["broken_call", "type_drift", "public_secret", "security_issues", "prod_errors"]),
    );
    expect(issueKeysForCategory(null)).toEqual(new Set());

    const catCounts = categoryIssueCounts({
      all_issues: 0,
      broken_call: 1,
      type_drift: 2,
      public_secret: 1,
      security_issues: 2,
      prod_errors: 1,
      arch_violations: 1,
      cycles: 0,
      hidden_coupling: 2,
      god_modules: 1,
      complexity: 3,
      hotspots: 1,
      untested: 2,
      perf_issues: 1,
      a11y_issues: 2,
      duplicates: 1,
      orphan_endpoint: 1,
      unused_code: 2,
      config_drift: 1,
      env_drift: 3,
      doc_drift: 1,
    });
    expect(catCounts).toEqual({
      live_risk: 7,
      tangled: 1,
      fragile_core: 5,
      waste: 2,
    });

    const richSnapshot: AtlasSnapshot = {
      ...snapshot,
      modules: [
        {
          path: "frontend/a.ts",
          unit: "frontend",
          lang: "ts",
          loc: 100,
          fan_in: 1,
          fan_out: 1,
          instability: 0.5,
          god: false,
        },
        {
          path: "frontend/b.ts",
          unit: "frontend",
          lang: "ts",
          loc: 80,
          fan_in: 0,
          fan_out: 1,
          instability: 1,
          god: false,
        },
      ],
      complexity: [
        {
          issue: "long_function",
          lang: "ts",
          file: "frontend/a.ts",
          line: 1,
          name: "f1",
          value: 70,
        },
        {
          issue: "long_function",
          lang: "ts",
          file: "frontend/a.ts",
          line: 2,
          name: "f2",
          value: 80,
        },
      ],
      dead_symbols: [
        {
          lang: "ts",
          kind: "function",
          name: "unused1",
          file: "frontend/b.ts",
          line: 5,
          symbol: "u1",
        },
      ],
      hidden_coupling: [
        {
          file_a: "frontend/a.ts",
          file_b: "frontend/b.ts",
          shared_commits: 5,
          coupling_score: 0.8,
        },
      ],
    };
    const fIndex = buildFindingsIndex(richSnapshot);
    const folderNode: AtlasGraphNode = {
      id: "frontend",
      kind: "folder",
      title: "frontend",
      subtitle: "",
      severity: "danger",
      badges: [],
      rect: { x: 0, y: 0, width: 100, height: 100 },
      parentId: "root",
      issues: new Set(),
      apiTone: null,
      hotspotScore: 0,
      isDead: false,
      isGod: false,
      unit: "frontend",
    };
    const folderBreakdown = issueBreakdownForNode(fIndex, folderNode);
    expect(folderBreakdown.map((b) => [b.key, b.count])).toEqual([
      ["complexity", 2],
      ["broken_call", 1],
      ["unused_code", 1],
    ]);
  });
});
