import { describe, expect, it } from "vitest";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";
import { applyNodeOffsets } from "./dagre";
import { buildUnifiedGraph } from "./layout";

const sample: AtlasSnapshot = {
  meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
  units: [
    {
      unit: "backend/routes",
      file_count: 1,
      loc: 40,
      lang_counts: { py: 1 },
      god_count: 0,
      diagnostic_count: 1,
      arch_violation_count: 0,
    },
    {
      unit: "frontend/shell",
      file_count: 1,
      loc: 60,
      lang_counts: { ts: 1 },
      god_count: 0,
      diagnostic_count: 0,
      arch_violation_count: 0,
    },
    {
      unit: "backend/tests",
      file_count: 1,
      loc: 10,
      lang_counts: { py: 1 },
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
      god: false,
    },
    {
      path: "frontend/shell/b.ts",
      unit: "frontend/shell",
      lang: "ts",
      loc: 60,
      fan_in: 0,
      fan_out: 1,
      instability: 1,
      god: false,
    },
    {
      path: "backend/tests/t.py",
      unit: "backend/tests",
      lang: "py",
      loc: 10,
      fan_in: 0,
      fan_out: 0,
      instability: 0,
      god: false,
    },
  ],
  module_edges: [{ src: "frontend/shell/b.ts", dst: "backend/routes/a.py", lang: "ts", line: 1 }],
  cycles: [],
  arch_violations: [],
  api_edges: [
    {
      side: "backend",
      method: "GET",
      path: "/health",
      path_norm: "/health",
      file: "backend/routes/a.py",
      line: 5,
    },
  ],
  api_contracts: [
    {
      method: "GET",
      path_norm: "/items",
      backend_model: "Item",
      frontend_schema: "itemSchema",
      b_file: "backend/routes/a.py",
      b_line: 10,
      f_file: "frontend/shell/b.ts",
      f_line: 12,
      strict: false,
    },
  ],
  api_drift: [
    {
      issue: "orphan_endpoint",
      method: "GET",
      path_norm: "/health",
      file: "backend/routes/a.py",
      line: 5,
    },
  ],
  type_drift: [
    {
      issue: "optional_mismatch",
      method: "GET",
      path_norm: "/items",
      field: "name",
      detail: "required vs optional",
      b_file: "backend/routes/a.py",
      b_line: 10,
      f_file: "frontend/shell/b.ts",
      f_line: 12,
    },
  ],
  hotspots: [
    {
      path: "frontend/shell/b.ts",
      unit: "frontend/shell",
      commits: 5,
      fan_in: 0,
      fan_out: 1,
      violations: 1,
      cov_hits: 0,
      score: 120,
    },
  ],
  complexity: [],
  duplicates: [],
  diagnostics: [
    {
      tool: "ruff",
      code: "I001",
      category: "I",
      message: "sort",
      file: "backend/routes/a.py",
      line: 1,
      top_dir: "backend",
    },
  ],
  dead_symbols: [],
  config_drift: [],
  doc_drift: [],
};

describe("atlas unified layout", () => {
  it("builds clustered unit graph and file graph with all units and hints", () => {
    const unitGraph = buildUnifiedGraph(sample, {
      unit: null,
      query: "",
    });
    expect(unitGraph.nodes).toHaveLength(3);
    expect(unitGraph.edges.map((e) => e.kind).sort()).toEqual(["api", "import"]);
    expect(unitGraph.markedEdges.size).toBe(1);

    const feNode = unitGraph.nodes.find((n) => n.id === "frontend/shell");
    const beNode = unitGraph.nodes.find((n) => n.id === "backend/routes");
    expect(feNode && beNode && feNode.rect.x + feNode.rect.width < beNode.rect.x).toBe(true);

    const shifted = applyNodeOffsets(unitGraph, new Map([["frontend/shell", { x: 40, y: 20 }]]));
    const shiftedFe = shifted.nodes.find((n) => n.id === "frontend/shell");
    expect(shiftedFe?.rect.x).toBe((feNode?.rect.x ?? 0) + 40);
    expect(shiftedFe?.rect.y).toBe((feNode?.rect.y ?? 0) + 20);

    const fileGraph = buildUnifiedGraph(sample, {
      unit: "backend/routes",
      query: "",
    });
    expect(fileGraph.nodes.map((n) => n.id).sort()).toEqual([
      "backend/routes/a.py",
      "frontend/shell/b.ts",
    ]);
    expect(fileGraph.edges.map((e) => e.kind).sort()).toEqual(["api", "import"]);
  });

  it("parses nullable method and backend_model", () => {
    const parsed = atlasSnapshotSchema.parse({
      ...sample,
      api_edges: [
        ...sample.api_edges,
        {
          side: "frontend",
          method: null,
          path: "/items",
          path_norm: "/items",
          file: "frontend/shell/b.ts",
          line: 9,
        },
      ],
      api_contracts: [
        {
          method: "GET",
          path_norm: "/untyped",
          backend_model: null,
          frontend_schema: "untypedSchema",
          b_file: "backend/routes/a.py",
          b_line: 20,
          f_file: "frontend/shell/b.ts",
          f_line: 22,
          strict: false,
        },
      ],
    });
    const fileGraph = buildUnifiedGraph(parsed, {
      unit: "backend/routes",
      query: "",
    });
    expect(fileGraph.nodes.length).toBeGreaterThanOrEqual(2);
  });
});
