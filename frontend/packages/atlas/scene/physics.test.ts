import { describe, expect, it } from "vitest";
import { pointInPolygon } from "./hulls";
import { buildAtlasGraphFromSim, PhysicsSimulation, type RawNode } from "./physics";
import type { AtlasGraphEdge, AtlasIssueKey } from "./types";

function makeNode(partial: Partial<RawNode> & Pick<RawNode, "id" | "kind" | "title">): RawNode {
  return {
    subtype: null,
    subtitle: "",
    severity: "ok",
    badges: [],
    parentId: null,
    issues: new Set<AtlasIssueKey>(),
    apiTone: null,
    hotspotScore: 0,
    isDead: false,
    isGod: false,
    ...partial,
  };
}

describe("compound physics simulation", () => {
  it("produces deterministic settled layouts and encloses symbols in file and folder hulls", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root:sosho", kind: "folder", title: "sosho" }),
      makeNode({ id: "backend", kind: "folder", title: "backend", parentId: "root:sosho" }),
      makeNode({ id: "frontend", kind: "folder", title: "frontend", parentId: "root:sosho" }),
      makeNode({ id: "backend/a.py", kind: "file", title: "a.py", parentId: "backend", loc: 40 }),
      makeNode({ id: "frontend/b.ts", kind: "file", title: "b.ts", parentId: "frontend", loc: 50 }),
      makeNode({
        id: "sym:a1",
        kind: "function",
        title: "fnA1",
        parentId: "backend/a.py",
        fanIn: 3,
      }),
      makeNode({
        id: "sym:a2",
        kind: "function",
        title: "fnA2",
        parentId: "backend/a.py",
        fanIn: 1,
      }),
      makeNode({
        id: "sym:b1",
        kind: "function",
        title: "fnB1",
        parentId: "frontend/b.ts",
        fanOut: 2,
      }),
    ];
    const depEdges: AtlasGraphEdge[] = [
      {
        id: "api:1",
        kind: "api",
        from: "sym:b1",
        to: "sym:a1",
        label: "GET /items",
        severity: "ok",
        detail: "GET /items",
      },
    ];

    const sim1 = new PhysicsSimulation(rawNodes, depEdges);
    sim1.settle(90);
    const g1 = buildAtlasGraphFromSim(sim1);

    const sim2 = new PhysicsSimulation(rawNodes, depEdges);
    sim2.settle(90);
    const g2 = buildAtlasGraphFromSim(sim2);

    expect(g1.nodes.map((n) => n.rect)).toEqual(g2.nodes.map((n) => n.rect));

    const a1 = g1.nodes.find((n) => n.id === "sym:a1");
    const a2 = g1.nodes.find((n) => n.id === "sym:a2");
    expect(a1).toBeDefined();
    expect(a2).toBeDefined();
    if (!a1 || !a2) return;
    const dist = Math.hypot(
      a1.rect.x + a1.rect.width / 2 - (a2.rect.x + a2.rect.width / 2),
      a1.rect.y + a1.rect.height / 2 - (a2.rect.y + a2.rect.height / 2),
    );
    expect(dist).toBeGreaterThan(10);

    const fileHull = g1.hulls.find((h) => h.id === "backend/a.py");
    const folderHull = g1.hulls.find((h) => h.id === "backend");
    expect(fileHull).toBeDefined();
    expect(folderHull).toBeDefined();
    if (!fileHull || !folderHull) return;
    const a1Center = { x: a1.rect.x + a1.rect.width / 2, y: a1.rect.y + a1.rect.height / 2 };
    expect(pointInPolygon(a1Center, fileHull.points)).toBe(true);
    expect(pointInPolygon(a1Center, folderHull.points)).toBe(true);

    sim1.dragNode("sym:b1", 250, -180);
    expect(sim1.settled).toBe(false);
    sim1.step(0.3);
    const moved = buildAtlasGraphFromSim(sim1);
    const movedB1 = moved.nodes.find((n) => n.id === "sym:b1");
    expect(movedB1).toBeDefined();
    if (!movedB1) return;
    expect(movedB1.rect.x + movedB1.rect.width / 2).toBeCloseTo(250, 0);
  });
});
