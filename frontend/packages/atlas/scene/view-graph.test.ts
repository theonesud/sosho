import { describe, expect, it } from "vitest";
import type { AtlasSnapshot } from "../model/schema";
import { buildRawAtlasData } from "./layout";
import type { AtlasIssueKey } from "./types";
import { buildViewGraphFromRaw, matchingRawNodeIds } from "./view-graph";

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
  diagnostics: [],
  dead_symbols: [],
  config_drift: [],
  doc_drift: [],
  symbols: [
    {
      lang: "py",
      kind: "class",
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
  it("includes all symbol kinds and connects api wires to symbols", () => {
    const raw = buildRawAtlasData(sample);
    const graph = buildViewGraphFromRaw(raw, { hideTests: false });
    const kinds = new Set(graph.nodes.map((n) => n.kind));
    expect([...kinds].sort()).toEqual(["class", "file", "folder", "function", "variable"]);
    expect(graph.depEdges).toHaveLength(1);
    expect(graph.depEdges[0]?.from).toBe("sym:frontend/packages/workflow/b.ts:8:fetchItems");
    expect(graph.depEdges[0]?.to).toBe("sym:backend/routes/workflow/a.py:8:get_item");
  });

  it("hides test nodes when hideTests is enabled", () => {
    const raw = buildRawAtlasData(sample);
    const noTests = buildViewGraphFromRaw(raw, { hideTests: true });
    expect(noTests.nodes.some((n) => n.id.includes("test"))).toBe(false);
  });

  it("excludes api_contracts from all_issues and keeps child symbols lit for file issues", () => {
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
});
