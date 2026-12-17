import { describe, expect, it } from "vitest";
import { type AtlasSnapshot, atlasSnapshotSchema } from "./schema";
import { compareAtlasSnapshots, formatRelativeTime } from "./snapshot-diff";

function makeSnapshot(overrides: Partial<AtlasSnapshot>): AtlasSnapshot {
  return atlasSnapshotSchema.parse({
    meta: { generated_at: "2026-12-17T00:00:00Z", deep: true, counts: {} },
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

describe("compareAtlasSnapshots", () => {
  it("computes positive, negative, and zero deltas between snapshots", () => {
    const modules = [
      {
        path: "frontend/a.ts",
        unit: "frontend/a",
        lang: "ts",
        loc: 10,
        fan_in: 0,
        fan_out: 0,
        instability: 0,
        god: false,
      },
      {
        path: "backend/c.py",
        unit: "backend/c",
        lang: "py",
        loc: 10,
        fan_in: 0,
        fan_out: 0,
        instability: 0,
        god: false,
      },
    ];
    const before = makeSnapshot({
      modules,
      api_drift: [
        { issue: "broken_call", method: "GET", path_norm: "/a", file: "frontend/a.ts", line: 1 },
        { issue: "broken_call", method: "GET", path_norm: "/c", file: "backend/c.py", line: 3 },
        { issue: "orphan_endpoint", method: "GET", path_norm: "/b", file: "b.py", line: 2 },
      ],
      dead_symbols: [
        {
          symbol: "b.py#unused",
          lang: "py",
          kind: "function",
          name: "unused",
          file: "b.py",
          line: 10,
        },
        {
          symbol: "b.py#unused2",
          lang: "py",
          kind: "function",
          name: "unused2",
          file: "b.py",
          line: 20,
        },
      ],
      untested: [{ lang: "py", kind: "function", name: "fn", file: "b.py", line: 30 }],
    });
    const after = makeSnapshot({
      modules,
      api_drift: [
        { issue: "broken_call", method: "GET", path_norm: "/a", file: "frontend/a.ts", line: 1 },
        { issue: "orphan_endpoint", method: "GET", path_norm: "/b", file: "b.py", line: 2 },
      ],
      dead_symbols: [
        {
          symbol: "b.py#unused",
          lang: "py",
          kind: "function",
          name: "unused",
          file: "b.py",
          line: 10,
        },
        {
          symbol: "b.py#unused2",
          lang: "py",
          kind: "function",
          name: "unused2",
          file: "b.py",
          line: 20,
        },
        {
          symbol: "b.py#unused3",
          lang: "py",
          kind: "function",
          name: "unused3",
          file: "b.py",
          line: 30,
        },
      ],
      untested: [{ lang: "py", kind: "function", name: "fn", file: "b.py", line: 30 }],
    });

    const diff = compareAtlasSnapshots(after, before);
    expect(diff.categoryDeltas.live_risk).toBe(-1);
    expect(diff.categoryDeltas.waste).toBe(0);
    expect(diff.overviewDeltas.unused_code).toBe(1);
    expect(diff.overviewDeltas.untested).toBe(0);
    expect(diff.overviewDeltas.outdated).toBe(0);
    expect(diff.errorDelta).toBe(-1);
  });
});

describe("formatRelativeTime", () => {
  it("formats recent and multi-day timestamps and handles invalid input", () => {
    const now = Date.parse("2026-12-17T12:00:00Z");
    expect(formatRelativeTime("2026-12-17T11:59:30Z", now)).toBe("just now");
    expect(formatRelativeTime("2026-12-17T11:55:00Z", now)).toBe("5m ago");
    expect(formatRelativeTime("2026-12-17T07:00:00Z", now)).toBe("5h ago");
    expect(formatRelativeTime("2026-12-16T12:00:00Z", now)).toBe("1 day ago");
    expect(formatRelativeTime("2026-12-07T12:00:00Z", now)).toBe("10 days ago");
    expect(formatRelativeTime("not-a-date", now)).toBe("");
    expect(formatRelativeTime(null, now)).toBe("");
  });
});
