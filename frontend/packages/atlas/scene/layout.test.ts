import { describe, expect, it } from "vitest";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";
import { applyNodeOffsets, visibleEdgesFor } from "./dagre";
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
  symbols: [
    { lang: "py", kind: "class", name: "Item", file: "backend/routes/a.py", line: 3, end_line: 8 },
    {
      lang: "py",
      kind: "function",
      name: "get_item",
      file: "backend/routes/a.py",
      line: 10,
      end_line: 14,
    },
    {
      lang: "py",
      kind: "variable",
      name: "ROUTER",
      file: "backend/routes/a.py",
      line: 1,
      end_line: 1,
    },
  ],
};

describe("atlas unified layout", () => {
  it("builds pyramid tree graph and reveals dependency wires on selection", () => {
    const unitGraph = buildUnifiedGraph(sample, {
      unit: null,
      file: null,
      query: "",
    });
    const root = unitGraph.nodes.find((n) => n.id === "root:sosho");
    const fe = unitGraph.nodes.find((n) => n.id === "frontend");
    const feShell = unitGraph.nodes.find((n) => n.id === "frontend/shell");
    if (!root || !fe || !feShell) throw new Error("missing tree nodes");
    expect(root.kind).toBe("folder");
    expect(root.rect.y < fe.rect.y).toBe(true);
    expect(fe.rect.y < feShell.rect.y).toBe(true);

    expect(unitGraph.edges.every((e) => e.kind === "tree")).toBe(true);
    expect(unitGraph.depEdges.map((e) => e.kind).sort()).toEqual(["api", "import"]);

    const atRest = visibleEdgesFor(unitGraph, {
      selectedNodeId: null,
      blastEdgeIds: null,
      showAllWires: false,
    });
    expect(atRest.scene.edges).toHaveLength(unitGraph.edges.length);

    const onSelect = visibleEdgesFor(unitGraph, {
      selectedNodeId: "frontend/shell",
      blastEdgeIds: null,
      showAllWires: false,
    });
    expect(onSelect.scene.edges.length).toBe(unitGraph.edges.length + 2);

    const allWires = visibleEdgesFor(unitGraph, {
      selectedNodeId: null,
      blastEdgeIds: null,
      showAllWires: true,
    });
    expect(allWires.scene.edges.length).toBe(unitGraph.edges.length + unitGraph.depEdges.length);

    const shifted = applyNodeOffsets(unitGraph, new Map([["frontend/shell", { x: 40, y: 20 }]]));
    const shiftedFe = shifted.nodes.find((n) => n.id === "frontend/shell");
    expect(shiftedFe?.rect.x).toBe(feShell.rect.x + 40);
    expect(shiftedFe?.rect.y).toBe(feShell.rect.y + 20);

    const fileGraph = buildUnifiedGraph(sample, {
      unit: "backend/routes",
      file: null,
      query: "",
    });
    expect(
      fileGraph.nodes
        .filter((n) => n.kind === "file")
        .map((n) => n.id)
        .sort(),
    ).toEqual(["backend/routes/a.py", "frontend/shell/b.ts"]);
    expect(fileGraph.depEdges.map((e) => e.kind).sort()).toEqual(["api", "import"]);

    const symGraph = buildUnifiedGraph(sample, {
      unit: "backend/routes",
      file: "backend/routes/a.py",
      query: "",
    });
    expect(symGraph.nodes.map((n) => n.kind).sort()).toEqual([
      "class",
      "file",
      "function",
      "variable",
    ]);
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
      file: null,
      query: "",
    });
    expect(fileGraph.nodes.length).toBeGreaterThanOrEqual(2);
  });
});
