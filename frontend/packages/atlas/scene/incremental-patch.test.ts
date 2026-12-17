import { describe, expect, it } from "vitest";
import { patchAtlasGraph } from "./incremental-patch";
import type { RawAtlasData } from "./layout";
import type { RawNode } from "./physics";
import type { AtlasGraph, AtlasGraphNode } from "./types";

function makeRawNode(id: string, issues: RawNode["issues"] = new Set()): RawNode {
  return {
    id,
    kind: "file",
    title: id,
    subtitle: "",
    severity: issues.size > 0 ? "danger" : "ok",
    badges: [],
    parentId: null,
    issues,
    apiTone: null,
    hotspotScore: 0,
    isDead: false,
    isGod: false,
  };
}

function makeGraph(): AtlasGraph {
  const n1: AtlasGraphNode = {
    ...makeRawNode("a.py", new Set(["type_drift"])),
    rect: { x: 10, y: 20, width: 30, height: 30 },
    radius: 15,
  };
  const n2: AtlasGraphNode = {
    ...makeRawNode("b.ts"),
    rect: { x: 100, y: 20, width: 30, height: 30 },
    radius: 15,
  };
  return {
    nodes: [n1, n2],
    depEdges: [
      {
        id: "e1",
        kind: "api_drift",
        from: "a.py",
        to: "b.ts",
        label: "drift",
        severity: "danger",
        detail: "mismatch",
      },
    ],
    hulls: [],
    edges: [],
    markedEdges: new Set(),
    scene: {
      nodes: new Map([
        ["a.py", { id: "a.py", rect: n1.rect, boxable: true }],
        ["b.ts", { id: "b.ts", rect: n2.rect, boxable: true }],
      ]),
      edges: [],
      anchors: [],
      bounds: { x: 0, y: 0, width: 400, height: 300 },
    },
  };
}

describe("patchAtlasGraph", () => {
  it("reuses layout and unchanged node references when structure matches", () => {
    const prev = makeGraph();
    const nextRaw: RawAtlasData = {
      rawNodes: [makeRawNode("a.py"), makeRawNode("b.ts")],
      depEdges: [],
      impactEdges: [],
    };
    const patched = patchAtlasGraph(prev, nextRaw);
    expect(patched).not.toBeNull();
    if (!patched) return;
    expect(patched.hulls).toBe(prev.hulls);
    expect(patched.nodes[1]).toBe(prev.nodes[1]);
    expect(patched.nodes[0]?.rect).toBe(prev.nodes[0]?.rect);
    expect(patched.nodes[0]?.issues.size).toBe(0);
    expect(patched.depEdges).toHaveLength(0);
    expect(patched.scene.edges).toHaveLength(0);
  });

  it("returns null when a node is added or removed", () => {
    const prev = makeGraph();
    const nextRaw: RawAtlasData = {
      rawNodes: [makeRawNode("a.py")],
      depEdges: [],
      impactEdges: [],
    };
    expect(patchAtlasGraph(prev, nextRaw)).toBeNull();
  });
});
