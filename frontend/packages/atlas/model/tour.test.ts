import { describe, expect, it } from "vitest";
import { buildUnifiedGraph } from "../scene/layout";
import type { AtlasSnapshot } from "./schema";
import { buildIssueStories } from "./tour";

const baseSnapshot: AtlasSnapshot = {
  meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
  units: [
    {
      unit: "backend/routes",
      file_count: 1,
      loc: 40,
      lang_counts: { py: 1 },
      god_count: 0,
      diagnostic_count: 0,
      arch_violation_count: 0,
    },
    {
      unit: "frontend/shell",
      file_count: 2,
      loc: 80,
      lang_counts: { ts: 2 },
      god_count: 0,
      diagnostic_count: 0,
      arch_violation_count: 0,
    },
  ],
  modules: [
    {
      path: "backend/routes/a.py",
      unit: "backend/routes",
      lang: "py",
      loc: 40,
      fan_in: 1,
      fan_out: 0,
      instability: 0,
      god: true,
    },
    {
      path: "frontend/shell/b.ts",
      unit: "frontend/shell",
      lang: "ts",
      loc: 40,
      fan_in: 0,
      fan_out: 1,
      instability: 1,
      god: false,
    },
    {
      path: "frontend/shell/c.ts",
      unit: "frontend/shell",
      lang: "ts",
      loc: 40,
      fan_in: 0,
      fan_out: 1,
      instability: 1,
      god: false,
    },
  ],
  module_edges: [],
  cycles: [],
  arch_violations: [],
  api_edges: [],
  api_contracts: [],
  api_drift: [
    {
      issue: "orphan_endpoint",
      method: "GET",
      path_norm: "/health",
      file: "backend/routes/a.py",
      line: 5,
    },
    {
      issue: "broken_call",
      method: "POST",
      path_norm: "/missing",
      file: "frontend/shell/b.ts",
      line: 12,
    },
  ],
  type_drift: [
    {
      issue: "unknown_in_backend",
      method: "GET",
      path_norm: "/items",
      field: "f1",
      detail: "missing",
      b_file: "backend/routes/a.py",
      b_line: 10,
      f_file: "frontend/shell/b.ts",
      f_line: 15,
    },
    {
      issue: "unknown_in_backend",
      method: "GET",
      path_norm: "/items",
      field: "f2",
      detail: "missing",
      b_file: "backend/routes/a.py",
      b_line: 10,
      f_file: "frontend/shell/b.ts",
      f_line: 15,
    },
  ],
  hotspots: [
    {
      path: "frontend/shell/b.ts",
      unit: "frontend/shell",
      commits: 2,
      fan_in: 1,
      fan_out: 1,
      violations: 0,
      cov_hits: 0,
      score: 10,
    },
    {
      path: "frontend/shell/c.ts",
      unit: "frontend/shell",
      commits: 8,
      fan_in: 2,
      fan_out: 1,
      violations: 0,
      cov_hits: 0,
      score: 50,
    },
  ],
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
describe("buildIssueStories", () => {
  it("orders stories by priority, deduplicates connections, and excludes /health", () => {
    const graph = buildUnifiedGraph(baseSnapshot);
    const stories = buildIssueStories(baseSnapshot, graph, new Set(), "");

    expect(stories.map((s) => s.issueKey)).toEqual([
      "broken_call",
      "type_drift",
      "god_modules",
      "hotspots",
      "hotspots",
    ]);

    const hotspots = stories.filter((s) => s.issueKey === "hotspots");
    expect(hotspots[0]?.nodeIds).toEqual(["frontend/shell/c.ts"]);
    expect(hotspots[1]?.nodeIds).toEqual(["frontend/shell/b.ts"]);

    const typeStory = stories.find((s) => s.issueKey === "type_drift");
    expect(typeStory?.frameKind).toBe("connection");
    expect(typeStory?.whatIsWrong).not.toContain("backend/routes/a.py");
    expect(typeStory?.agentPrompt).toContain("backend/routes/a.py:10");
    expect(typeStory?.agentPrompt).toContain("make test FAST=1");
  });
});
