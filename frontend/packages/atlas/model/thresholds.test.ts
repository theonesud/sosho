import { describe, expect, it } from "vitest";
import { type AtlasSnapshot, atlasSnapshotSchema } from "./schema";
import { applyAtlasThresholds, DEFAULT_ATLAS_THRESHOLDS } from "./thresholds";

function makeSnapshot(overrides: Record<string, unknown> = {}): AtlasSnapshot {
  return atlasSnapshotSchema.parse({
    meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
    units: [],
    modules: [],
    module_edges: [],
    cycles: [],
    arch_violations: [],
    api_edges: [],
    api_contracts: [],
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
    symbols: [],
    ...overrides,
  });
}

describe("applyAtlasThresholds", () => {
  it("filters complexity, hotspots, ignored routes, and overview items below defaults", () => {
    const raw = makeSnapshot({
      complexity: [
        { issue: "large_file", lang: "ts", file: "a.ts", line: 1, name: "a.ts", value: 649 },
        { issue: "large_file", lang: "ts", file: "b.ts", line: 1, name: "b.ts", value: 650 },
        { issue: "complex_function", lang: "py", file: "c.py", line: 5, name: "fn", value: 20 },
      ],
      hotspots: [
        {
          path: "a.ts",
          unit: "fe",
          commits: 5,
          fan_in: 1,
          fan_out: 1,
          violations: 0,
          cov_hits: 0,
          score: 95,
        },
        {
          path: "b.ts",
          unit: "fe",
          commits: 9,
          fan_in: 2,
          fan_out: 3,
          violations: 1,
          cov_hits: 0,
          score: 120,
        },
      ],
      api_drift: [
        { issue: "orphan_endpoint", method: "GET", path_norm: "/health", file: "h.py", line: 1 },
        { issue: "orphan_endpoint", method: "GET", path_norm: "/users", file: "u.py", line: 2 },
      ],
      untested: Array.from({ length: 150 }, (_, i) => ({
        lang: "py",
        kind: "function",
        name: `f${i}`,
        file: "a.py",
        line: i + 1,
      })),
      dead_symbols: [
        { lang: "py", kind: "function", name: "unused", file: "a.py", line: 1, symbol: "s1" },
      ],
      env_drift: [
        { issue: "missing_in_example", name: "FOO", file: "a.py", line: 1 },
        { issue: "public_secret", name: "VITE_SECRET", file: "a.ts", line: 2 },
      ],
      config_drift: [{ source: "compose.yaml", line: 1, kind: "missing", target: "x" }],
      doc_drift: [{ doc: "README.md", line: 1, kind: "broken_link", target: "missing.md" }],
    });

    const filtered = applyAtlasThresholds(raw);
    expect(filtered.complexity).toHaveLength(1);
    expect(filtered.complexity[0]?.file).toBe("b.ts");
    expect(filtered.hotspots).toHaveLength(1);
    expect(filtered.hotspots[0]?.path).toBe("b.ts");
    expect(filtered.api_drift).toHaveLength(1);
    expect(filtered.api_drift[0]?.path_norm).toBe("/users");
    expect(filtered.untested).toHaveLength(0);
    expect(filtered.dead_symbols).toHaveLength(0);
    expect(filtered.config_drift).toHaveLength(0);
    expect(filtered.doc_drift).toHaveLength(0);
    expect(filtered.env_drift).toHaveLength(1);
    expect(filtered.env_drift[0]?.issue).toBe("public_secret");
  });

  it("keeps overview groups when they meet or exceed the threshold", () => {
    const raw = makeSnapshot({
      untested: Array.from({ length: DEFAULT_ATLAS_THRESHOLDS.untested_threshold }, (_, i) => ({
        lang: "py",
        kind: "function",
        name: `f${i}`,
        file: "a.py",
        line: i + 1,
      })),
      dead_symbols: Array.from({ length: 25 }, (_, i) => ({
        lang: "py",
        kind: "function",
        name: `d${i}`,
        file: "a.py",
        line: i + 1,
        symbol: `s${i}`,
      })),
      test_only: Array.from({ length: 15 }, (_, i) => ({
        lang: "py",
        kind: "function",
        name: `t${i}`,
        file: "a.py",
        line: i + 1,
      })),
    });

    const filtered = applyAtlasThresholds(raw);
    expect(filtered.untested).toHaveLength(DEFAULT_ATLAS_THRESHOLDS.untested_threshold);
    expect(filtered.dead_symbols).toHaveLength(25);
    expect(filtered.test_only).toHaveLength(15);
  });

  it("ignores per-repo overrides in meta.thresholds and uses defaults", () => {
    const raw = makeSnapshot({
      meta: {
        generated_at: "2026-01-01T00:00:00Z",
        deep: true,
        counts: {},
        thresholds: {
          large_file_loc: 500,
          hotspot_min_score: 50,
          ignore_routes: ["/health", "/internal"],
          untested_threshold: 2,
          outdated_threshold: 1,
        },
      },
      complexity: [
        { issue: "large_file", lang: "ts", file: "a.ts", line: 1, name: "a.ts", value: 600 },
      ],
      hotspots: [
        {
          path: "a.ts",
          unit: "fe",
          commits: 5,
          fan_in: 1,
          fan_out: 1,
          violations: 0,
          cov_hits: 0,
          score: 80,
        },
      ],
      api_drift: [
        { issue: "orphan_endpoint", method: "GET", path_norm: "/internal", file: "i.py", line: 1 },
      ],
      untested: [
        { lang: "py", kind: "function", name: "f1", file: "a.py", line: 1 },
        { lang: "py", kind: "function", name: "f2", file: "a.py", line: 2 },
      ],
      doc_drift: [{ doc: "README.md", line: 1, kind: "broken_link", target: "missing.md" }],
    });

    const filtered = applyAtlasThresholds(raw);
    expect(filtered.complexity).toHaveLength(0);
    expect(filtered.hotspots).toHaveLength(0);
    expect(filtered.api_drift).toHaveLength(1);
    expect(filtered.untested).toHaveLength(0);
    expect(filtered.doc_drift).toHaveLength(0);
  });
});
