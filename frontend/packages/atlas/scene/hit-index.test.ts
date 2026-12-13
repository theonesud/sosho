import { describe, expect, it } from "vitest";
import type { AtlasSnapshot } from "../model/schema";
import {
  buildGraphRenderIndex,
  hitTestHullIndexed,
  hitTestScene,
  hitTestSymbol,
} from "./hit-index";
import { buildRawAtlasData, buildUnifiedGraph, ROOT_ID } from "./layout";
import type { AtlasGraph, AtlasGraphNode, AtlasHull, AtlasViewFilter } from "./types";
import { buildViewGraph, buildViewGraphFromRaw, DEFAULT_VISIBLE_KINDS } from "./view-graph";

function makeSymbolNode(id: string, cx: number, cy: number, radius = 8): AtlasGraphNode {
  return {
    id,
    kind: "function",
    subtype: null,
    title: id,
    subtitle: "",
    severity: "ok",
    badges: [],
    parentId: "file:a",
    issues: new Set(),
    apiTone: null,
    hotspotScore: 0,
    isDead: false,
    isGod: false,
    radius,
    rect: { x: cx - radius, y: cy - radius, width: radius * 2, height: radius * 2 },
  };
}

function makeFileNodeAndHull(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
): {
  readonly node: AtlasGraphNode;
  readonly hull: AtlasHull;
} {
  const rect = { x, y, width: w, height: h };
  const points = [
    { x, y },
    { x: x + w, y },
    { x: x + w, y: y + h },
    { x, y: y + h },
  ];
  return {
    node: {
      id,
      kind: "file",
      subtype: null,
      title: id,
      subtitle: "",
      severity: "ok",
      badges: [],
      parentId: null,
      issues: new Set(),
      apiTone: null,
      hotspotScore: 0,
      isDead: false,
      isGod: false,
      rect,
    },
    hull: {
      id,
      kind: "file",
      parentId: null,
      title: id,
      subtitle: "",
      severity: "ok",
      points,
      bounds: rect,
      center: { x: x + w / 2, y: y + h / 2 },
      issueCount: 0,
      memberIds: [],
    },
  };
}

const sampleSnapshot: AtlasSnapshot = {
  meta: { generated_at: "2026-01-01T00:00:00Z", deep: true, counts: {} },
  units: [
    {
      unit: "backend/routes",
      file_count: 1,
      loc: 30,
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
      loc: 30,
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
  api_contracts: [],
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
      kind: "function",
      name: "health",
      file: "backend/routes/a.py",
      line: 1,
      end_line: 4,
    },
  ],
};

describe("hitTestScene and spatial index", () => {
  it("picks the closest symbol when hit margins overlap and respects zoom scale", () => {
    const file = makeFileNodeAndHull("file:a", 0, 0, 120, 120);
    const symA = makeSymbolNode("sym:a", 40, 40, 8);
    const symB = makeSymbolNode("sym:b", 52, 40, 8);
    const graph: AtlasGraph = {
      scene: {
        nodes: new Map(),
        edges: [],
        anchors: [],
        bounds: { x: 0, y: 0, width: 120, height: 120 },
      },
      nodes: [file.node, symA, symB],
      hulls: [file.hull],
      edges: [],
      depEdges: [],
      markedEdges: new Set(),
    };
    const index = buildGraphRenderIndex(graph);

    const closestToA = hitTestSymbol(index, { x: 43, y: 40 }, 1.2);
    expect(closestToA?.id).toBe("sym:a");

    const closestToB = hitTestSymbol(index, { x: 49, y: 40 }, 1.2);
    expect(closestToB?.id).toBe("sym:b");

    const overviewHit = hitTestScene(graph, index, new Set(), { x: 41, y: 40 }, 0.3);
    expect(overviewHit?.kind).toBe("node");
    if (overviewHit?.kind === "node") {
      expect(overviewHit.node.id).toBe("file:a");
    }

    const symbolHit = hitTestScene(graph, index, new Set(), { x: 41, y: 40 }, 1.2);
    expect(symbolHit?.kind).toBe("node");
    if (symbolHit?.kind === "node") {
      expect(symbolHit.node.id).toBe("sym:a");
    }
  });

  it("buildViewGraphFromRaw matches buildViewGraph output without double layout", () => {
    const filter: AtlasViewFilter = {
      visibleKinds: DEFAULT_VISIBLE_KINDS,
      groupBy: "folders",
      hideTests: false,
      focusMode: false,
      localOverrides: new Map(),
      activeIssues: new Set(),
      query: "",
    };
    const fromBase = buildViewGraph(buildUnifiedGraph(sampleSnapshot), filter);
    const fromRaw = buildViewGraphFromRaw(buildRawAtlasData(sampleSnapshot), {
      visibleKinds: filter.visibleKinds,
      groupBy: filter.groupBy,
      hideTests: filter.hideTests,
      focusMode: filter.focusMode,
      localOverrides: filter.localOverrides,
      matched: null,
    });
    expect(fromRaw.nodes.map((n) => n.id)).toEqual(fromBase.graph.nodes.map((n) => n.id));
    expect(fromRaw.nodes.map((n) => n.rect)).toEqual(fromBase.graph.nodes.map((n) => n.rect));
  });

  it("builds nested folder hulls, uses repo_name, and avoids synthetic tools folder", () => {
    const nestedSnapshot: AtlasSnapshot = {
      ...sampleSnapshot,
      meta: { ...sampleSnapshot.meta, repo_name: "acme-app" },
      units: [
        {
          unit: "frontend/shell",
          file_count: 1,
          loc: 25,
          lang_counts: { ts: 1 },
          god_count: 0,
          diagnostic_count: 0,
          arch_violation_count: 0,
        },
        {
          unit: "bin",
          file_count: 1,
          loc: 15,
          lang_counts: { sh: 1 },
          god_count: 0,
          diagnostic_count: 0,
          arch_violation_count: 0,
        },
      ],
      modules: [
        {
          path: "frontend/shell/cam.ts",
          unit: "frontend/shell",
          lang: "ts",
          loc: 25,
          fan_in: 0,
          fan_out: 0,
          instability: 0,
          god: false,
        },
        {
          path: "bin/run.sh",
          unit: "bin",
          lang: "sh",
          loc: 15,
          fan_in: 0,
          fan_out: 0,
          instability: 0,
          god: false,
        },
      ],
      symbols: [],
    };

    const graph = buildUnifiedGraph(nestedSnapshot);
    const byId = new Map(graph.nodes.map((n) => [n.id, n]));
    const rootNode = byId.get(ROOT_ID);
    const binNode = byId.get("bin");
    expect(rootNode?.title).toBe("acme-app");
    expect(binNode?.parentId).toBe(ROOT_ID);
    expect(byId.has("group:tools")).toBe(false);

    const hullById = new Map(graph.hulls.map((h) => [h.id, h]));
    const rootHull = hullById.get(ROOT_ID);
    const feHull = hullById.get("frontend");
    const shellHull = hullById.get("frontend/shell");
    const fileHull = hullById.get("frontend/shell/cam.ts");
    expect(rootHull?.depth).toBe(0);
    expect(feHull?.depth).toBe(1);
    expect(shellHull?.depth).toBe(2);
    expect(fileHull).toBeDefined();
    if (!rootHull || !feHull || !shellHull || !fileHull) return;

    expect(rootHull.bounds.x).toBeLessThanOrEqual(feHull.bounds.x);
    expect(feHull.bounds.x).toBeLessThanOrEqual(shellHull.bounds.x);
    expect(shellHull.bounds.x).toBeLessThanOrEqual(fileHull.bounds.x);

    const index = buildGraphRenderIndex(graph);
    const edgePt = { x: shellHull.bounds.x + 8, y: shellHull.center.y };
    const hit = hitTestHullIndexed(index, edgePt);
    expect(hit?.id).toBe("frontend/shell");
  });
});
