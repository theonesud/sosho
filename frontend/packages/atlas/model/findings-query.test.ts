import { describe, expect, it } from "vitest";
import type { AtlasGraphNode } from "../scene/types";
import { panelCounts } from "./counts";
import {
  buildFindingsIndex,
  countsByKey,
  findingsForEdge,
  findingsForNode,
  issueBreakdownForNode,
  totalsOf,
} from "./findings-index";
import { type AtlasSnapshot, atlasSnapshotSchema } from "./schema";

const snapshot: AtlasSnapshot = atlasSnapshotSchema.parse({
  meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
  units: [],
  modules: [],
  module_edges: [],
  cycles: [{ cycle: "src/a/x.ts -> src/b/y.ts -> src/a/x.ts", length: 2 }],
  arch_violations: [],
  api_edges: [],
  api_contracts: [],
  api_drift: [
    { issue: "broken_call", method: "GET", path_norm: "/x", file: "src/a/x.ts", line: 12 },
    { issue: "broken_call", method: "GET", path_norm: "/y", file: "src/b/y.ts", line: 3 },
    { issue: "orphan_endpoint", method: "GET", path_norm: "/health", file: "src/b/y.ts", line: 9 },
  ],
  type_drift: [
    {
      issue: "unknown_in_backend",
      method: "GET",
      path_norm: "/x",
      field: "id",
      detail: "",
      b_file: "src/b/y.ts",
      b_line: 3,
      f_file: "src/a/x.ts",
      f_line: 12,
    },
    {
      issue: "optional_mismatch",
      method: "GET",
      path_norm: "/x",
      field: "name",
      detail: "",
      b_file: "src/b/y.ts",
      b_line: 3,
      f_file: "src/a/x.ts",
      f_line: 12,
    },
  ],
  hotspots: [],
  complexity: [{ issue: "high", lang: "ts", file: "src/a/x.ts", line: 10, name: "run", value: 30 }],
  duplicates: [
    {
      clone_id: 7,
      lang: "ts",
      tokens: 50,
      lines: 10,
      file_a: "src/a/x.ts",
      start_a: 1,
      end_a: 5,
      file_b: "src/a/x.ts",
      start_b: 20,
      end_b: 25,
    },
    {
      clone_id: 7,
      lang: "ts",
      tokens: 50,
      lines: 10,
      file_a: "src/a/x.ts",
      start_a: 1,
      end_a: 5,
      file_b: "src/b/y.ts",
      start_b: 1,
      end_b: 5,
    },
  ],
  dead_symbols: [],
  hidden_coupling: [
    { file_a: "src/a/x.ts", file_b: "src/b/y.ts", shared_commits: 5, coupling_score: 0.8 },
  ],
  config_drift: [],
  doc_drift: [],
  symbols: [
    { lang: "ts", kind: "function", name: "outer", file: "src/a/x.ts", line: 8, end_line: 30 },
    { lang: "ts", kind: "function", name: "run", file: "src/a/x.ts", line: 10, end_line: 14 },
  ],
});

function node(
  id: string,
  kind: AtlasGraphNode["kind"],
  extra: Partial<AtlasGraphNode> = {},
): AtlasGraphNode {
  return {
    id,
    kind,
    title: id,
    subtitle: "",
    severity: "ok",
    badges: [],
    rect: { x: 0, y: 0, width: 1, height: 1 },
    parentId: null,
    issues: new Set(),
    apiTone: null,
    hotspotScore: 0,
    isDead: false,
    isGod: false,
    ...extra,
  };
}

function cardTotal(index: ReturnType<typeof buildFindingsIndex>, n: AtlasGraphNode): number {
  const found = findingsForNode(index, n);
  return totalsOf(countsByKey(found.primary, found.god)).total;
}

function tooltipTotal(index: ReturnType<typeof buildFindingsIndex>, n: AtlasGraphNode): number {
  return issueBreakdownForNode(index, n).reduce((sum, item) => sum + item.count, 0);
}

describe("one findings query", () => {
  const index = buildFindingsIndex(snapshot);

  it("answers for a folder when the snapshot has no modules", () => {
    const folder = node("src/a", "folder");
    expect(cardTotal(index, folder)).toBeGreaterThan(0);
    expect(cardTotal(index, folder)).toBe(tooltipTotal(index, folder));
  });

  it("reads nested folders by path and dedupes rows that touch two files", () => {
    const src = node("src", "folder");
    const a = node("src/a", "folder");
    const b = node("src/b", "folder");
    const srcKeys = countsByKey(findingsForNode(index, src).primary, 0);
    expect(srcKeys.get("type_drift")?.total).toBe(1);
    expect(srcKeys.get("cycles")?.total).toBe(1);
    expect(srcKeys.get("duplicates")?.total).toBe(1);
    expect(srcKeys.get("broken_call")?.total).toBe(2);
    expect(srcKeys.has("orphan_endpoint")).toBe(false);
    expect(cardTotal(index, a) + cardTotal(index, b)).toBeGreaterThan(cardTotal(index, src));
  });

  it("matches a symbol by line span for the card and the tooltip", () => {
    const run = node("sym:src/a/x.ts:10:run", "function", {
      filePath: "src/a/x.ts",
      line: 10,
      endLine: 14,
    });
    const outer = node("sym:src/a/x.ts:8:outer", "function", {
      filePath: "src/a/x.ts",
      line: 8,
      endLine: 30,
    });
    const runKeys = countsByKey(findingsForNode(index, run).primary, 0);
    expect(runKeys.get("complexity")?.total).toBe(1);
    expect(runKeys.get("broken_call")?.total).toBe(1);
    expect(cardTotal(index, outer)).toBeGreaterThanOrEqual(cardTotal(index, run));
    expect(cardTotal(index, run)).toBe(tooltipTotal(index, run));
  });

  it("gives the side panel the same totals as the repo card and tooltip", () => {
    const repo = node("root", "folder");
    const panel = panelCounts(index);
    const totals = totalsOf(countsByKey(findingsForNode(index, repo).primary, 0));
    expect(panel.errors).toBe(totals.errors);
    expect(panel.warnings).toBe(totals.warnings);
    expect(totals.total).toBe(tooltipTotal(index, repo));
    expect(panel.categories.live_risk).toBe(3);
  });

  it("answers an edge from the same index and keeps co-change out of the totals", () => {
    const edge = findingsForEdge(index, "src/a/x.ts", "sym:src/b/y.ts:3:call");
    expect(edge.typeDrift).toHaveLength(1);
    expect(edge.cycles).toHaveLength(1);
    expect(edge.duplicates).toHaveLength(1);
    expect(edge.coChange).toHaveLength(1);
    const repo = node("root", "folder");
    const keys = issueBreakdownForNode(index, repo).map((item) => item.label);
    expect(keys).not.toContain("Hidden coupling");
  });
});
