import { describe, expect, it } from "vitest";
import type { AtlasSnapshot } from "../model/schema";
import {
  buildGraphRenderIndex,
  edgeCurve,
  evalBezier,
  hitTestHullIndexed,
  hitTestScene,
  hitTestSymbol,
  refreshGraphRenderIndex,
} from "./hit-index";
import { buildRawAtlasData, buildUnifiedGraph, ROOT_ID } from "./layout";
import type { AtlasGraph, AtlasGraphNode, AtlasHull } from "./types";
import { buildViewGraphFromRaw } from "./view-graph";

function makeSymbolNode(id: string, cx: number, cy: number, radius = 8): AtlasGraphNode {
  return {
    id,
    kind: "function",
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

    const overviewHit = hitTestScene(graph, index, [], { x: 41, y: 40 }, 0.3);
    expect(overviewHit?.kind).toBe("node");
    if (overviewHit?.kind === "node") {
      expect(overviewHit.node.id).toBe("file:a");
    }

    const midHit = hitTestScene(graph, index, [], { x: 41, y: 40 }, 0.7);
    expect(midHit?.kind).toBe("node");
    if (midHit?.kind === "node") {
      expect(midHit.node.id).toBe("sym:a");
    }

    const localSym: AtlasGraphNode = { ...makeSymbolNode("sym:local", 65, 40, 5), isLocal: true };
    const localGraph: AtlasGraph = {
      ...graph,
      nodes: [...graph.nodes, localSym],
    };
    const localIndex = buildGraphRenderIndex(localGraph);
    expect(hitTestSymbol(localIndex, { x: 65, y: 40 }, 1.0)).toBeNull();
    expect(hitTestSymbol(localIndex, { x: 65, y: 40 }, 1.5)?.id).toBe("sym:local");
  });

  it("buildViewGraphFromRaw matches buildUnifiedGraph output", () => {
    const fromBase = buildUnifiedGraph(sampleSnapshot);
    const fromRaw = buildViewGraphFromRaw(buildRawAtlasData(sampleSnapshot), { hideTests: false });
    expect(fromRaw.nodes.map((n) => n.id)).toEqual(fromBase.nodes.map((n) => n.id));
    expect(fromRaw.nodes.map((n) => n.rect)).toEqual(fromBase.nodes.map((n) => n.rect));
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

    const movedNodes = graph.nodes.map((n) =>
      n.id === "frontend/shell/cam.ts"
        ? { ...n, rect: { ...n.rect, x: n.rect.x + 40, y: n.rect.y + 40 } }
        : n,
    );
    const movedGraph: AtlasGraph = { ...graph, nodes: movedNodes };
    const dragIndex = refreshGraphRenderIndex(index, movedGraph, false);
    expect(dragIndex.neighborsById).toBe(index.neighborsById);
    expect(dragIndex.fileHullGrid).toBe(index.fileHullGrid);
    expect(dragIndex.nodeById.get("frontend/shell/cam.ts")?.rect.x).toBe(
      (index.nodeById.get("frontend/shell/cam.ts")?.rect.x ?? 0) + 40,
    );

    const settledIndex = refreshGraphRenderIndex(dragIndex, movedGraph, true);
    expect(settledIndex.fileHullGrid).not.toBe(index.fileHullGrid);
  });

  it("hits long connection curves smoothly at overview zoom", () => {
    const fileA = makeFileNodeAndHull("file:a", 0, 0, 40, 40);
    const fileB = makeFileNodeAndHull("file:b", 2000, 1200, 40, 40);
    const edge = {
      id: "edge:long",
      kind: "violation" as const,
      from: "file:a",
      to: "file:b",
      label: "Bad import",
      severity: "danger" as const,
      detail: "Bad import",
    };
    const graph: AtlasGraph = {
      scene: {
        nodes: new Map(),
        edges: [],
        anchors: [],
        bounds: { x: 0, y: 0, width: 2040, height: 1240 },
      },
      nodes: [fileA.node, fileB.node],
      hulls: [fileA.hull, fileB.hull],
      edges: [edge],
      depEdges: [edge],
      markedEdges: new Set(),
    };
    const index = buildGraphRenderIndex(graph);
    const curve = edgeCurve(fileA.node.rect, fileB.node.rect);
    const pt = evalBezier(curve, 0.53);
    const hit = hitTestScene(graph, index, [edge], { x: pt.x + 12, y: pt.y - 12 }, 0.1);
    expect(hit?.kind).toBe("edge");
    if (hit?.kind === "edge") {
      expect(hit.edge.id).toBe("edge:long");
    }
  });
});
