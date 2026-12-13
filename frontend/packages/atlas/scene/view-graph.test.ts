import { describe, expect, it } from "vitest";
import type { AtlasSnapshot } from "../model/schema";
import { buildUnifiedGraph } from "./layout";
import type { AtlasViewFilter } from "./types";
import { buildViewGraph, DEFAULT_VISIBLE_KINDS, featureBucketOf } from "./view-graph";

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

const baseFilter: AtlasViewFilter = {
  visibleKinds: DEFAULT_VISIBLE_KINDS,
  groupBy: "folders",
  hideTests: false,
  focusMode: false,
  localOverrides: new Map(),
  activeIssues: new Set(),
  query: "",
};

describe("view graph filtering and grouping", () => {
  it("includes all symbol kinds by default and connects api wires to symbols", () => {
    const base = buildUnifiedGraph(sample);
    const view = buildViewGraph(base, baseFilter);
    const kinds = new Set(view.graph.nodes.map((n) => n.kind));
    expect([...kinds].sort()).toEqual(["class", "file", "folder", "function", "variable"]);
    expect(view.graph.depEdges).toHaveLength(1);
    expect(view.graph.depEdges[0]?.from).toBe("sym:frontend/packages/workflow/b.ts:8:fetchItems");
    expect(view.graph.depEdges[0]?.to).toBe("sym:backend/routes/workflow/a.py:8:get_item");
  });

  it("applies per-node local overrides only to the targeted subtree", () => {
    const base = buildUnifiedGraph(sample);
    const view = buildViewGraph(base, {
      ...baseFilter,
      localOverrides: new Map([["backend/routes/workflow/a.py", { function: false }]]),
    });
    const ids = new Set(view.graph.nodes.map((n) => n.id));
    expect(ids.has("sym:backend/routes/workflow/a.py:8:get_item")).toBe(false);
    expect(ids.has("sym:frontend/packages/workflow/b.ts:8:fetchItems")).toBe(true);
    expect(ids.has("sym:backend/routes/workflow/a.py:1:LIMIT")).toBe(true);
  });

  it("hides test nodes and packs focus mode results", () => {
    const base = buildUnifiedGraph(sample);
    const noTests = buildViewGraph(base, { ...baseFilter, hideTests: true });
    expect(noTests.graph.nodes.some((n) => n.id.includes("test"))).toBe(false);

    const focused = buildViewGraph(base, {
      ...baseFilter,
      focusMode: true,
      activeIssues: new Set(["api_contracts"]),
    });
    expect(focused.highlightedNodes).toBeNull();
    expect(focused.graph.nodes.some((n) => n.id === "frontend/packages/workflow/b.test.ts")).toBe(
      false,
    );
    expect(focused.graph.nodes.some((n) => n.id === "backend/routes/workflow/a.py")).toBe(true);
  });

  it("groups dynamically by feature, health, and language without hardcoded names", () => {
    const base = buildUnifiedGraph(sample);
    const workflowFile = base.nodes.find((n) => n.id === "frontend/packages/workflow/b.ts");
    expect(workflowFile ? featureBucketOf(workflowFile) : "").toBe("workflow");

    const byFeature = buildViewGraph(base, { ...baseFilter, groupBy: "feature" });
    expect(byFeature.graph.nodes.some((n) => n.id === "group:feature:workflow")).toBe(true);

    const byLang = buildViewGraph(base, { ...baseFilter, groupBy: "language" });
    const langTitles = byLang.graph.nodes
      .filter((n) => n.id.startsWith("group:lang:"))
      .map((n) => n.title)
      .sort();
    expect(langTitles).toEqual(["PY", "TS"]);

    const byHealth = buildViewGraph(base, { ...baseFilter, groupBy: "health" });
    expect(byHealth.graph.nodes.some((n) => n.id === "group:health:ok")).toBe(true);
  });
});
