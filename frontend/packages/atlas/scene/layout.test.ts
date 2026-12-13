import { describe, expect, it } from "vitest";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";
import { buildGraphRenderIndex } from "./hit-index";
import { buildRawAtlasData, buildUnifiedGraph, collectIssueCounts } from "./layout";
import type { AtlasIssueKey } from "./types";
import { matchingRawNodeIds, visibleEdgesFor } from "./view-graph";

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
  dead_symbols: [
    {
      lang: "py",
      kind: "function",
      name: "get_item",
      file: "backend/routes/a.py",
      line: 10,
      symbol: "get_item",
    },
  ],
  config_drift: [],
  doc_drift: [{ doc: "docs/guide.md", line: 4, kind: "path", target: "missing.ts" }],
  symbols: [
    { lang: "py", kind: "class", name: "Item", file: "backend/routes/a.py", line: 3, end_line: 8 },
    {
      lang: "py",
      kind: "method",
      name: "validate",
      file: "backend/routes/a.py",
      line: 4,
      end_line: 6,
    },
    {
      lang: "py",
      kind: "method",
      name: "standalone_method",
      file: "backend/routes/a.py",
      line: 16,
      end_line: 19,
    },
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
    {
      lang: "ts",
      kind: "interface",
      name: "ItemDto",
      file: "frontend/shell/b.ts",
      line: 2,
      end_line: 6,
    },
  ],
};

describe("atlas unified layout", () => {
  it("builds one unified tree with all five node kinds, subtypes, and scenario wires", () => {
    const graph = buildUnifiedGraph(sample);
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));

    const root = byId.get("root");
    const fe = byId.get("frontend");
    const feShell = byId.get("frontend/shell");
    const fileA = byId.get("backend/routes/a.py");
    const docFile = byId.get("docs/guide.md");
    const clsItem = byId.get("sym:backend/routes/a.py:3:Item");
    const methodInside = byId.get("sym:backend/routes/a.py:4:validate");
    const methodOutside = byId.get("sym:backend/routes/a.py:16:standalone_method");
    const fnGetItem = byId.get("sym:backend/routes/a.py:10:get_item");
    const ifaceDto = byId.get("sym:frontend/shell/b.ts:2:ItemDto");
    const varRouter = byId.get("sym:backend/routes/a.py:1:ROUTER");

    if (
      !root ||
      !fe ||
      !feShell ||
      !fileA ||
      !docFile ||
      !clsItem ||
      !methodInside ||
      !methodOutside ||
      !fnGetItem ||
      !ifaceDto ||
      !varRouter
    ) {
      throw new Error("missing expected unified graph nodes");
    }

    expect(root.kind).toBe("folder");
    expect(fe.kind).toBe("folder");
    expect(feShell.kind).toBe("folder");
    expect(graph.hulls.length).toBeGreaterThan(0);
    expect(fileA.kind).toBe("file");
    expect(docFile.kind).toBe("file");
    expect(docFile.subtype).toBe("doc");
    expect(docFile.issues.has("doc_drift")).toBe(true);

    expect(clsItem.kind).toBe("class");
    expect(clsItem.subtype).toBeNull();
    expect(ifaceDto.kind).toBe("class");
    expect(ifaceDto.subtype).toBe("interface");

    expect(methodInside.kind).toBe("function");
    expect(methodInside.subtype).toBe("method");
    expect(methodInside.parentId).toBe(clsItem.id);
    expect(methodOutside.kind).toBe("function");
    expect(methodOutside.subtype).toBe("method");
    expect(methodOutside.parentId).toBe(fileA.id);

    expect(fnGetItem.kind).toBe("function");
    expect(fnGetItem.isDead).toBe(true);
    expect(fnGetItem.apiTone).toBe("warning");
    expect(varRouter.kind).toBe("variable");

    expect(graph.edges).toHaveLength(0);
    expect(graph.depEdges.map((e) => e.kind).sort()).toEqual(["api", "import"]);

    const atRest = visibleEdgesFor(graph, {
      selectedNodeId: null,
      blastEdgeIds: null,
      activeIssues: new Set(),
    });
    expect(atRest.scene.edges).toHaveLength(0);

    const onApiFilter = visibleEdgesFor(graph, {
      selectedNodeId: null,
      blastEdgeIds: null,
      activeIssues: new Set<AtlasIssueKey>(["api_contracts"]),
    });
    expect(onApiFilter.scene.edges).toHaveLength(1);

    const index = buildGraphRenderIndex(graph);
    const onSelect = visibleEdgesFor(graph, {
      index,
      selectedNodeId: "frontend/shell/b.ts",
      blastEdgeIds: null,
      activeIssues: new Set(),
    });
    expect(onSelect.scene.edges).toHaveLength(2);

    const rawData = buildRawAtlasData(sample);
    const matched = matchingRawNodeIds(rawData.rawNodes, new Set<AtlasIssueKey>(["doc_drift"]), "");
    expect(matched?.matched.has("docs/guide.md")).toBe(true);
    expect(matched?.matched.has("docs")).toBe(true);
    expect(matched?.matched.has("root")).toBe(true);
    expect(matched?.direct.has("docs/guide.md")).toBe(true);
    expect(matched?.direct.has("docs")).toBe(false);
    expect(matched?.matched.has("frontend/shell/b.ts")).toBe(false);

    const allIssues = matchingRawNodeIds(
      rawData.rawNodes,
      new Set<AtlasIssueKey>(["all_issues"]),
      "",
    );
    expect(allIssues?.direct.has("sym:frontend/shell/b.ts:2:ItemDto")).toBe(false);
    expect(allIssues?.matched.has("sym:backend/routes/a.py:3:Item")).toBe(true);

    const counts = collectIssueCounts(sample);
    expect(counts.api_contracts).toBe(1);
    expect(counts.doc_drift).toBe(1);
    expect(counts.dead_symbols).toBe(1);
  });

  it("parses nullable method, backend_model, and integer symbol_edges", () => {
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
      symbol_edges: [{ lang: "py", src: 3, dst: 1, role: "ref", line: 11, count: 1 }],
    });
    const graph = buildUnifiedGraph(parsed);
    expect(graph.depEdges.some((e) => e.kind === "api" && e.detail.includes("untyped"))).toBe(true);
    expect(
      graph.depEdges.some(
        (e) =>
          e.kind === "call" &&
          e.from === "sym:backend/routes/a.py:10:get_item" &&
          e.to === "sym:backend/routes/a.py:4:validate",
      ),
    ).toBe(true);
  });
});
