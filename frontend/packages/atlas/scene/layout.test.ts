import { describe, expect, it } from "vitest";
import { buildFindingsIndex, repoCounts, totalsOf } from "../model/findings-index";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";
import { buildGraphRenderIndex } from "./hit-index";
import { pointInPolygon } from "./hulls";
import { patchAtlasGraph } from "./incremental-patch";
import { buildRawAtlasData, buildUnifiedGraph } from "./layout";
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
      issue: "unknown_in_backend",
      method: "GET",
      path_norm: "/items",
      field: "name",
      detail: "missing in backend",
      b_file: "backend/routes/a.py",
      b_line: 10,
      f_file: "frontend/shell/b.ts",
      f_line: 12,
    },
    {
      issue: "optional_mismatch",
      method: "GET",
      path_norm: "/items",
      field: "extra",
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
  env_drift: [],
  untested: [],
  test_only: [],
  hidden_coupling: [],
  config_drift: [],
  doc_drift: [{ doc: "docs/guide.md", line: 4, kind: "path", target: "missing.ts" }],
  security_issues: [],
  perf_issues: [],
  a11y_issues: [],
  prod_errors: [],
  symbols: [
    { lang: "py", kind: "type", name: "Item", file: "backend/routes/a.py", line: 3, end_line: 8 },
    {
      lang: "py",
      kind: "function",
      name: "validate",
      file: "backend/routes/a.py",
      line: 4,
      end_line: 6,
    },
    {
      lang: "py",
      kind: "function",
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
      lang: "py",
      kind: "variable",
      name: "local_tmp",
      file: "backend/routes/a.py",
      line: 11,
      end_line: 12,
      is_local: true,
    },
    {
      lang: "ts",
      kind: "type",
      name: "ItemDto",
      file: "frontend/shell/b.ts",
      line: 2,
      end_line: 6,
    },
  ],
};

describe("atlas unified layout", () => {
  it("builds one unified tree with canonical kinds, nested local vars, and problem-only wires", () => {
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
    const localTmp = byId.get("sym:backend/routes/a.py:11:local_tmp");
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
      !localTmp ||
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
    expect(docFile.issues.has("doc_drift")).toBe(true);

    expect(clsItem.kind).toBe("type");
    expect(ifaceDto.kind).toBe("type");

    expect(methodInside.kind).toBe("function");
    expect(methodInside.parentId).toBe(clsItem.id);
    expect(methodOutside.kind).toBe("function");
    expect(methodOutside.parentId).toBe(fileA.id);

    expect(fnGetItem.kind).toBe("function");
    expect(fnGetItem.isDead).toBe(true);
    expect(fnGetItem.apiTone).toBe("danger");
    expect(localTmp.kind).toBe("variable");
    expect(localTmp.isLocal).toBe(true);
    expect(localTmp.parentId).toBe(fnGetItem.id);
    expect(varRouter.kind).toBe("variable");

    expect(graph.edges).toHaveLength(0);
    expect(graph.depEdges.map((e) => e.kind)).toEqual(["api_drift"]);

    const atRest = visibleEdgesFor(graph, {
      selectedNodeId: null,
      activeIssues: new Set(),
    });
    expect(atRest.scene.edges).toHaveLength(0);

    const onTypeDriftFilter = visibleEdgesFor(graph, {
      selectedNodeId: null,
      activeIssues: new Set<AtlasIssueKey>(["type_drift"]),
    });
    expect(onTypeDriftFilter.scene.edges).toHaveLength(1);

    const index = buildGraphRenderIndex(graph);
    const onSelect = visibleEdgesFor(graph, {
      index,
      selectedNodeId: "frontend/shell/b.ts",
      activeIssues: new Set(),
    });
    expect(onSelect.scene.edges).toHaveLength(1);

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

    const counts = repoCounts(buildFindingsIndex(sample));
    expect(counts.get("doc_drift")?.total).toBe(1);
    expect(counts.get("unused_code")?.total).toBe(1);
    expect(counts.get("type_drift")?.total).toBe(1);
    expect(counts.has("orphan_endpoint")).toBe(false);
    expect(totalsOf(counts)).toEqual({ total: 4, errors: 1, warnings: 3 });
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
    expect(graph.depEdges.some((e) => e.kind === "api_drift")).toBe(true);
  });

  it("builds nested folder containers from module file paths while preserving unit", () => {
    const nested: AtlasSnapshot = {
      ...sample,
      units: [
        {
          unit: "backend/packages/workflow",
          file_count: 1,
          loc: 50,
          lang_counts: { py: 1 },
          god_count: 0,
          diagnostic_count: 0,
          arch_violation_count: 0,
        },
      ],
      modules: [
        {
          path: "backend/packages/workflow/domain/graph.py",
          unit: "backend/packages/workflow",
          lang: "py",
          loc: 50,
          fan_in: 1,
          fan_out: 0,
          instability: 0,
          god: false,
        },
      ],
      symbols: [],
    };

    const { rawNodes } = buildRawAtlasData(nested);
    const byId = new Map(rawNodes.map((n) => [n.id, n]));
    const domainFolder = byId.get("backend/packages/workflow/domain");
    const graphFile = byId.get("backend/packages/workflow/domain/graph.py");
    expect(domainFolder?.kind).toBe("folder");
    expect(domainFolder?.parentId).toBe("backend/packages/workflow");
    expect(graphFile?.parentId).toBe("backend/packages/workflow/domain");
    expect(graphFile?.unit).toBe("backend/packages/workflow");
  });

  it("enforces strict containment of child hulls inside parent folder hulls", () => {
    const graph = buildUnifiedGraph(sample);
    const hullById = new Map(graph.hulls.map((h) => [h.id, h]));
    for (const child of graph.hulls) {
      if (!child.parentId) continue;
      const parent = hullById.get(child.parentId);
      if (!parent) continue;
      for (const pt of child.points) {
        expect(pointInPolygon(pt, parent.points)).toBe(true);
      }
    }
  });

  it("keeps hull colors and counts equal to a fresh build after a patch", () => {
    const fresh = buildUnifiedGraph(sample);
    const patched = patchAtlasGraph(fresh, buildRawAtlasData(sample));
    expect(patched).not.toBeNull();
    const pick = (hulls: readonly { id: string; severity: string; issueCount: number }[]) =>
      hulls.map((h) => [h.id, h.severity, h.issueCount]);
    expect(pick(patched?.hulls ?? [])).toEqual(pick(fresh.hulls));
  });
});
