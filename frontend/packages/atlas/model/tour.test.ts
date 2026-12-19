import { describe, expect, it } from "vitest";
import { buildUnifiedGraph } from "../scene/layout";
import { panelCountsFor } from "./counts";
import type { AtlasSnapshot } from "./schema";
import { buildIssueStories, formatTourPromptForAgent } from "./tour";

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
  security_issues: [],
  perf_issues: [],
  a11y_issues: [],
  prod_errors: [],
  symbols: [],
};
describe("buildIssueStories", () => {
  it("orders stories by priority, deduplicates connections, and excludes /health", () => {
    const graph = buildUnifiedGraph(baseSnapshot);
    const stories = buildIssueStories(baseSnapshot, graph, new Set(), "");

    expect(stories.map((s) => s.issueKey)).toEqual([
      "type_drift",
      "broken_call",
      "god_modules",
      "hotspots",
    ]);

    const hotspots = stories.filter((s) => s.issueKey === "hotspots");
    expect(hotspots).toHaveLength(1);
    expect(hotspots[0]?.nodeIds).toEqual(["frontend/shell/c.ts", "frontend/shell/b.ts"]);
    expect(hotspots[0]?.items).toHaveLength(2);

    const typeStory = stories.find((s) => s.issueKey === "type_drift");
    expect(typeStory?.categoryKey).toBe("live_risk");
    expect(typeStory?.frameKind).toBe("connection");
    expect(typeStory?.visual.kind).toBe("mismatch");
    expect(typeStory?.shortFix).toBe("Match field on both sides.");
    expect(typeStory?.whatIsWrong).not.toContain("backend/routes/a.py");
    expect(typeStory?.agentPrompt).toContain("backend/routes/a.py:10");
    expect(typeStory?.agentPrompt).toContain("make test FAST=1");

    const liveRiskOnly = buildIssueStories(
      baseSnapshot,
      graph,
      new Set(["broken_call", "type_drift", "public_secret"]),
      "",
    );
    expect(liveRiskOnly.every((s) => s.categoryKey === "live_risk")).toBe(true);
    expect(liveRiskOnly).toHaveLength(2);
    expect(typeStory?.items).toHaveLength(2);

    const stopCounts = panelCountsFor(baseSnapshot).categories;
    expect(stopCounts).toEqual({
      live_risk: 3,
      tangled: 0,
      fragile_core: 3,
      waste: 0,
    });
    const baseCounts = panelCountsFor(baseSnapshot);
    expect([baseCounts.errors, baseCounts.warnings]).toEqual([4, 2]);

    const combined = formatTourPromptForAgent(baseSnapshot, "live_risk");
    expect(combined).toContain("# Atlas Fix Brief: Live user and security risks");
    expect(combined).toContain("POST /missing");

    const dupRouteSnapshot: AtlasSnapshot = {
      ...baseSnapshot,
      type_drift: [
        ...baseSnapshot.type_drift,
        {
          issue: "unknown_in_backend",
          method: "POST",
          path_norm: "/items",
          field: "f1",
          detail: "missing",
          b_file: "backend/routes/a.py",
          b_line: 10,
          f_file: "frontend/shell/b.ts",
          f_line: 15,
        },
      ],
    };
    const dedupedType = buildIssueStories(
      dupRouteSnapshot,
      buildUnifiedGraph(dupRouteSnapshot),
      new Set(["type_drift"]),
      "",
    );
    expect(dedupedType).toHaveLength(1);
    expect(dedupedType[0]?.items).toHaveLength(2);

    const fragileStories = stories.filter((s) => s.categoryKey === "fragile_core");
    expect(fragileStories.map((s) => s.severity)).toEqual(["danger", "warning"]);
    expect(fragileStories.map((s) => s.nodeIds[0])).toEqual([
      "backend/routes/a.py",
      "frontend/shell/c.ts",
    ]);

    const multiIssueSnapshot: AtlasSnapshot = {
      ...baseSnapshot,
      untested: [
        { lang: "ts", kind: "function", name: "u1", file: "frontend/shell/c.ts", line: 1 },
        { lang: "ts", kind: "function", name: "u2", file: "frontend/shell/c.ts", line: 2 },
      ],
      doc_drift: [
        { doc: "docs/a.md", line: 1, kind: "path", target: "missing1.ts" },
        { doc: "docs/b.md", line: 2, kind: "path", target: "missing2.ts" },
      ],
    };
    const overview = panelCountsFor(multiIssueSnapshot).overview;
    expect(overview).toEqual({
      complexity: 0,
      untested: 2,
      unused_code: 0,
      outdated: 2,
    });

    const allPrompt = formatTourPromptForAgent(multiIssueSnapshot, null, null, {
      name: "demo",
      path: "/tmp/demo",
      graphPath: "/tmp/demo/.atlas/ui.json",
    });
    expect(allPrompt).toContain("Repository: demo (/tmp/demo)");
    expect(allPrompt).toContain("Snapshot: /tmp/demo/.atlas/ui.json");
    expect(allPrompt).toContain("POST /missing");
    expect(allPrompt).toContain("frontend/shell/c.ts:1");
    expect(allPrompt).toContain("docs/a.md:1");

    const outdatedPrompt = formatTourPromptForAgent(multiIssueSnapshot, null, "outdated");
    expect(outdatedPrompt).toContain("# Atlas Fix Brief: Outdated setup and guides");
    expect(outdatedPrompt).toContain("docs/a.md:1");
    expect(outdatedPrompt).not.toContain("POST /missing");
  });

  it("excludes hidden coupling and caps hotspots at 10 in the guided tour", () => {
    const manyHotspots = Array.from({ length: 15 }, (_, idx) => ({
      path: `frontend/shell/f${idx}.ts`,
      unit: "frontend/shell",
      commits: 10 + idx,
      fan_in: 1,
      fan_out: 1,
      violations: 0,
      cov_hits: 0,
      score: 10 + idx,
    }));
    const noisySnapshot: AtlasSnapshot = {
      ...baseSnapshot,
      hotspots: manyHotspots,
      hidden_coupling: [
        {
          file_a: "frontend/shell/b.ts",
          file_b: "backend/routes/a.py",
          shared_commits: 5,
          coupling_score: 0.8,
        },
      ],
      doc_drift: [{ doc: "docs/a.md", line: 1, kind: "path", target: "missing1.ts" }],
    };
    const stories = buildIssueStories(
      noisySnapshot,
      buildUnifiedGraph(noisySnapshot),
      new Set(),
      "",
    );
    expect(stories.filter((s) => s.issueKey === "hidden_coupling")).toHaveLength(0);
    expect(stories.filter((s) => s.issueKey === "doc_drift")).toHaveLength(0);
    expect(stories.filter((s) => s.issueKey === "hotspots")).toHaveLength(1);
    expect(stories.find((s) => s.issueKey === "hotspots")?.items).toHaveLength(10);

    const firstWarnIdx = stories.findIndex((s) => s.severity === "warning");
    expect(firstWarnIdx).toBeGreaterThan(0);
    expect(stories.slice(0, firstWarnIdx).every((s) => s.severity === "danger")).toBe(true);
    expect(stories.slice(firstWarnIdx).every((s) => s.severity === "warning")).toBe(true);
  });

  it("collapses off-map issues into one stop and caps each category at 10 stops", () => {
    const offmapBroken = Array.from({ length: 5 }, (_, idx) => ({
      issue: "broken_call" as const,
      method: "GET",
      path_norm: `/unmapped/${idx}`,
      file: `external/app${idx}/client.ts`,
      line: idx + 1,
    }));
    const distinctFolderHotspots = Array.from({ length: 10 }, (_, idx) => ({
      path: `services/svc${idx}/mod/file.py`,
      unit: `services/svc${idx}`,
      commits: 20 + idx,
      fan_in: 1,
      fan_out: 1,
      violations: 0,
      cov_hits: 0,
      score: 20 + idx,
    }));
    const clusteredSnapshot: AtlasSnapshot = {
      ...baseSnapshot,
      modules: [
        ...baseSnapshot.modules,
        ...distinctFolderHotspots.map((h) => ({
          path: h.path,
          unit: h.unit,
          lang: "py",
          loc: 20,
          fan_in: 1,
          fan_out: 1,
          instability: 0.5,
          god: false,
        })),
      ],
      api_drift: [...baseSnapshot.api_drift, ...offmapBroken],
      hotspots: [...baseSnapshot.hotspots, ...distinctFolderHotspots],
    };
    const stories = buildIssueStories(
      clusteredSnapshot,
      buildUnifiedGraph(clusteredSnapshot),
      new Set(),
      "",
    );
    const offmapStops = stories.filter((s) => s.id.includes("offmap:broken_call"));
    expect(offmapStops).toHaveLength(1);
    expect(offmapStops[0]?.items).toHaveLength(5);
    expect(stories.filter((s) => s.categoryKey === "fragile_core")).toHaveLength(10);
  });
});
