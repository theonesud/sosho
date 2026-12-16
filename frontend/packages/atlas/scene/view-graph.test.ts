import { describe, expect, it } from "vitest";
import type { AtlasSnapshot } from "../model/schema";
import { buildGraphRenderIndex } from "./hit-index";
import { buildRawAtlasData } from "./layout";
import type { AtlasIssueKey } from "./types";
import {
  buildViewGraphFromRaw,
  bundleVisibleEdges,
  matchingRawNodeIds,
  visibleEdgesFor,
} from "./view-graph";

const sample: AtlasSnapshot = {
  meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
  units: [
    {
      unit: "backend/routes/workflow",
      file_count: 1,
      loc: 40,
      lang_counts: { py: 1 },
      god_count: 0,
      diagnostic_count: 0,
      arch_violation_count: 0,
    },
    {
      unit: "frontend/packages/workflow",
      file_count: 1,
      loc: 60,
      lang_counts: { ts: 1 },
      god_count: 0,
      diagnostic_count: 0,
      arch_violation_count: 0,
    },
    {
      unit: "frontend/packages/workflow:tests",
      file_count: 1,
      loc: 20,
      lang_counts: { ts: 1 },
      god_count: 0,
      diagnostic_count: 0,
      arch_violation_count: 0,
    },
  ],
  modules: [
    {
      path: "backend/routes/workflow/a.py",
      unit: "backend/routes/workflow",
      lang: "py",
      loc: 40,
      fan_in: 1,
      fan_out: 0,
      instability: 0,
      god: false,
    },
    {
      path: "frontend/packages/workflow/b.ts",
      unit: "frontend/packages/workflow",
      lang: "ts",
      loc: 60,
      fan_in: 0,
      fan_out: 1,
      instability: 1,
      god: false,
    },
    {
      path: "frontend/packages/workflow/b.test.ts",
      unit: "frontend/packages/workflow:tests",
      lang: "ts",
      loc: 20,
      fan_in: 0,
      fan_out: 0,
      instability: 0,
      god: false,
    },
  ],
  module_edges: [],
  cycles: [],
  arch_violations: [],
  api_edges: [],
  api_contracts: [
    {
      method: "GET",
      path_norm: "/items",
      backend_model: "Item",
      frontend_schema: "itemSchema",
      b_file: "backend/routes/workflow/a.py",
      b_line: 10,
      f_file: "frontend/packages/workflow/b.ts",
      f_line: 10,
      strict: false,
    },
  ],
  api_drift: [],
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
  symbols: [
    {
      lang: "py",
      kind: "type",
      name: "Item",
      file: "backend/routes/workflow/a.py",
      line: 3,
      end_line: 6,
    },
    {
      lang: "py",
      kind: "function",
      name: "get_item",
      file: "backend/routes/workflow/a.py",
      line: 8,
      end_line: 12,
    },
    {
      lang: "py",
      kind: "variable",
      name: "LIMIT",
      file: "backend/routes/workflow/a.py",
      line: 1,
      end_line: 1,
    },
    {
      lang: "ts",
      kind: "function",
      name: "fetchItems",
      file: "frontend/packages/workflow/b.ts",
      line: 8,
      end_line: 12,
    },
  ],
};

describe("view graph filtering and matching", () => {
  it("includes all canonical kinds and emits problem links only", () => {
    const raw = buildRawAtlasData(sample);
    const graph = buildViewGraphFromRaw(raw, { hideTests: false });
    const kinds = new Set(graph.nodes.map((n) => n.kind));
    expect([...kinds].sort()).toEqual(["file", "folder", "function", "type", "variable"]);
    expect(graph.depEdges).toHaveLength(0);
  });

  it("hides test nodes when hideTests is enabled", () => {
    const raw = buildRawAtlasData(sample);
    const noTests = buildViewGraphFromRaw(raw, { hideTests: true });
    expect(noTests.nodes.some((n) => n.id.includes("test"))).toBe(false);
  });

  it("keeps child symbols lit for file issues", () => {
    const withHotspot: AtlasSnapshot = {
      ...sample,
      hotspots: [
        {
          path: "backend/routes/workflow/a.py",
          unit: "backend/routes/workflow",
          commits: 5,
          fan_in: 1,
          fan_out: 0,
          violations: 0,
          cov_hits: 0,
          score: 80,
        },
      ],
    };
    const raw = buildRawAtlasData(withHotspot);
    const allIssues = matchingRawNodeIds(raw.rawNodes, new Set<AtlasIssueKey>(["all_issues"]), "");
    expect(allIssues?.direct.has("frontend/packages/workflow/b.ts")).toBe(false);
    expect(allIssues?.direct.has("backend/routes/workflow/a.py")).toBe(true);
    expect(allIssues?.matched.has("sym:backend/routes/workflow/a.py:3:Item")).toBe(true);
    expect(allIssues?.direct.has("sym:backend/routes/workflow/a.py:3:Item")).toBe(false);
  });

  it("suppresses global activeIssues edges when a node is selected unless showAllProblemLinks is set", () => {
    const withDrift: AtlasSnapshot = {
      ...sample,
      type_drift: [
        {
          issue: "kind_mismatch",
          method: "GET",
          path_norm: "/items",
          field: "id",
          detail: "mismatch",
          b_file: "backend/routes/workflow/a.py",
          b_line: 10,
          f_file: "frontend/packages/workflow/b.ts",
          f_line: 10,
        },
      ],
      modules: [
        ...sample.modules,
        {
          path: "backend/routes/workflow/c.py",
          unit: "backend/routes/workflow",
          lang: "py",
          loc: 20,
          fan_in: 0,
          fan_out: 0,
          instability: 0,
          god: false,
        },
      ],
    };
    const graph = buildViewGraphFromRaw(buildRawAtlasData(withDrift), { hideTests: false });
    const index = buildGraphRenderIndex(graph);

    const noSelection = visibleEdgesFor(graph, {
      index,
      selectedNodeId: null,
      activeIssues: new Set<AtlasIssueKey>(["all_issues"]),
      showAllProblemLinks: false,
    });
    expect(noSelection.scene.edges).toHaveLength(1);

    const unrelatedSelection = visibleEdgesFor(graph, {
      index,
      selectedNodeId: "backend/routes/workflow/c.py",
      activeIssues: new Set<AtlasIssueKey>(["all_issues"]),
      showAllProblemLinks: false,
    });
    expect(unrelatedSelection.scene.edges).toHaveLength(0);

    const showAll = visibleEdgesFor(graph, {
      index,
      selectedNodeId: "backend/routes/workflow/c.py",
      activeIssues: new Set(),
      showAllProblemLinks: true,
    });
    expect(showAll.scene.edges).toHaveLength(1);
  });

  it("bundles parallel problem edges between the same endpoints and keeps worst severity", () => {
    const multiEdgeSnapshot: AtlasSnapshot = {
      ...sample,
      type_drift: [
        {
          issue: "kind_mismatch",
          method: "GET",
          path_norm: "/items",
          field: "id",
          detail: "mismatch",
          b_file: "backend/routes/workflow/a.py",
          b_line: 10,
          f_file: "frontend/packages/workflow/b.ts",
          f_line: 10,
        },
      ],
      duplicates: [
        {
          clone_id: 99,
          lang: "ts",
          tokens: 80,
          lines: 12,
          file_a: "frontend/packages/workflow/b.ts",
          start_a: 1,
          end_a: 12,
          file_b: "backend/routes/workflow/a.py",
          start_b: 1,
          end_b: 12,
        },
      ],
    };
    const graph = buildViewGraphFromRaw(buildRawAtlasData(multiEdgeSnapshot), { hideTests: false });
    const index = buildGraphRenderIndex(graph);
    const { scene } = visibleEdgesFor(graph, {
      index,
      selectedNodeId: "frontend/packages/workflow/b.ts",
      activeIssues: new Set(),
      showAllProblemLinks: false,
    });
    const visibleIds = new Set(scene.edges.map((e) => e.id));
    const bundled = bundleVisibleEdges(graph, index, visibleIds, "frontend/packages/workflow/b.ts");
    expect(bundled).toHaveLength(1);
    expect(bundled[0]?.from).toBe("frontend/packages/workflow/b.ts");
    expect(bundled[0]?.to).toBe("backend/routes/workflow/a.py");
    expect(bundled[0]?.count).toBe(2);
    expect(bundled[0]?.severity).toBe("danger");
  });

  it("keeps internal problem connections visible when their parent folder container is selected", () => {
    const internalViolationSnapshot: AtlasSnapshot = {
      ...sample,
      modules: [
        ...sample.modules,
        {
          path: "frontend/packages/workflow/c.ts",
          unit: "frontend/packages/workflow",
          lang: "ts",
          loc: 30,
          fan_in: 0,
          fan_out: 1,
          instability: 1,
          god: false,
        },
      ],
      arch_violations: [
        {
          rule: "against_flow",
          src: "frontend/packages/workflow/b.ts",
          dst: "frontend/packages/workflow/c.ts",
          line: 1,
          detail: "forbidden import",
        },
      ],
    };
    const graph = buildViewGraphFromRaw(buildRawAtlasData(internalViolationSnapshot), {
      hideTests: false,
    });
    const index = buildGraphRenderIndex(graph);
    const { scene } = visibleEdgesFor(graph, {
      index,
      selectedNodeId: "frontend/packages/workflow",
      activeIssues: new Set(),
      showAllProblemLinks: true,
    });
    const visibleIds = new Set(scene.edges.map((e) => e.id));
    const bundled = bundleVisibleEdges(graph, index, visibleIds, "frontend/packages/workflow");
    expect(bundled).toHaveLength(1);
    expect(bundled[0]?.from).toBe("frontend/packages/workflow/b.ts");
    expect(bundled[0]?.to).toBe("frontend/packages/workflow/c.ts");
  });
});
