import { describe, expect, it } from "vitest";
import { type AtlasSnapshot, atlasSnapshotSchema } from "../model/schema";
import { buildArchitectureGraph, buildDriftGraph, buildHotspotsGraph } from "./layout";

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

describe("atlas layouts", () => {
  it("builds unit, drift, and hotspot scenes", () => {
    const arch = buildArchitectureGraph(sample, { unit: null, issuesOnly: false, query: "" });
    expect(arch.nodes).toHaveLength(2);
    expect(arch.edges).toHaveLength(1);

    const driftDefault = buildDriftGraph(sample, {
      unit: null,
      issuesOnly: false,
      query: "",
      showHints: false,
    });
    expect(driftDefault.nodes).toHaveLength(3);
    expect(driftDefault.markedEdges.size).toBe(0);

    const driftHints = buildDriftGraph(sample, {
      unit: null,
      issuesOnly: false,
      query: "",
      showHints: true,
    });
    expect(driftHints.markedEdges.size).toBe(1);

    const withTestUnit: AtlasSnapshot = {
      ...sample,
      units: [
        ...sample.units,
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
    };
    expect(
      buildArchitectureGraph(withTestUnit, { unit: null, issuesOnly: false, query: "" }).nodes,
    ).toHaveLength(2);
    expect(
      buildArchitectureGraph(withTestUnit, {
        unit: null,
        issuesOnly: false,
        query: "",
        showTests: true,
      }).nodes,
    ).toHaveLength(3);

    const hot = buildHotspotsGraph(sample, { unit: null, issuesOnly: false, query: "" });
    expect(hot.nodes).toHaveLength(1);
    expect(hot.scene.bounds.width).toBeGreaterThan(0);
  });

  it("parses and lays out nullable method and backend_model", () => {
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
    const drift = buildDriftGraph(parsed, { unit: null, issuesOnly: false, query: "" });
    expect(drift.nodes.length).toBeGreaterThanOrEqual(2);
  });
});
