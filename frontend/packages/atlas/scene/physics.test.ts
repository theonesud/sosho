import { describe, expect, it } from "vitest";
import { pointInPolygon } from "./hulls";
import { buildAtlasGraphFromSim, PhysicsSimulation, type RawNode } from "./physics";
import type { AtlasGraphEdge, AtlasIssueKey } from "./types";

function makeNode(partial: Partial<RawNode> & Pick<RawNode, "id" | "kind" | "title">): RawNode {
  return {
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
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "backend", kind: "folder", title: "backend", parentId: "root" }),
      makeNode({ id: "frontend", kind: "folder", title: "frontend", parentId: "root" }),
      makeNode({ id: "backend/a.py", kind: "file", title: "a.py", parentId: "backend", loc: 40 }),
      makeNode({ id: "frontend/b.ts", kind: "file", title: "b.ts", parentId: "frontend", loc: 50 }),
      makeNode({
        id: "sym:cls",
        kind: "type",
        title: "Svc",
        parentId: "backend/a.py",
      }),
      makeNode({
        id: "sym:a1",
        kind: "function",
        title: "fnA1",
        parentId: "sym:cls",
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
        kind: "api_drift",
        from: "sym:b1",
        to: "sym:a1",
        label: "GET /items",
        severity: "danger",
        detail: "GET /items",
      },
    ];

    const sim1 = new PhysicsSimulation(rawNodes, depEdges);
    sim1.settle();
    const g1 = buildAtlasGraphFromSim(sim1);

    const sim2 = new PhysicsSimulation(rawNodes, depEdges);
    sim2.settle();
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

    const classHull = g1.hulls.find((h) => h.id === "sym:cls");
    const flatFnHull = g1.hulls.find((h) => h.id === "sym:a2");
    expect(classHull?.kind).toBe("type");
    expect(flatFnHull).toBeUndefined();

    const fileHull = g1.hulls.find((h) => h.id === "backend/a.py");
    const folderHull = g1.hulls.find((h) => h.id === "backend");
    expect(fileHull).toBeDefined();
    expect(folderHull).toBeDefined();
    if (!fileHull || !folderHull || !classHull) return;
    const a1Center = { x: a1.rect.x + a1.rect.width / 2, y: a1.rect.y + a1.rect.height / 2 };
    expect(pointInPolygon(a1Center, classHull.points)).toBe(true);
    expect(pointInPolygon(a1Center, fileHull.points)).toBe(true);
    expect(pointInPolygon(a1Center, folderHull.points)).toBe(true);
  });

  it("never overlaps non-nested folders or files even with strong cross-folder problem edges", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "backend", kind: "folder", title: "backend", parentId: "root" }),
      makeNode({ id: "backend/routes", kind: "folder", title: "routes", parentId: "backend" }),
      makeNode({ id: "backend/core", kind: "folder", title: "core", parentId: "backend" }),
      makeNode({ id: "frontend", kind: "folder", title: "frontend", parentId: "root" }),
      makeNode({ id: "frontend/shell", kind: "folder", title: "shell", parentId: "frontend" }),
      makeNode({ id: "docker", kind: "folder", title: "docker", parentId: "root" }),
      makeNode({
        id: "backend/main.py",
        kind: "file",
        title: "main.py",
        parentId: "backend",
        loc: 80,
      }),
      makeNode({
        id: "backend/routes/r.py",
        kind: "file",
        title: "r.py",
        parentId: "backend/routes",
        loc: 120,
      }),
      makeNode({
        id: "backend/core/c.py",
        kind: "file",
        title: "c.py",
        parentId: "backend/core",
        loc: 90,
      }),
      makeNode({
        id: "frontend/shell/s.ts",
        kind: "file",
        title: "s.ts",
        parentId: "frontend/shell",
        loc: 100,
      }),
      makeNode({
        id: "docker/compose.yaml",
        kind: "file",
        title: "compose.yaml",
        parentId: "docker",
        loc: 40,
      }),
      makeNode({ id: "sym:r1", kind: "function", title: "r1", parentId: "backend/routes/r.py" }),
      makeNode({ id: "sym:s1", kind: "function", title: "s1", parentId: "frontend/shell/s.ts" }),
    ];
    const depEdges: AtlasGraphEdge[] = [
      {
        id: "api:1",
        kind: "api_drift",
        from: "sym:s1",
        to: "sym:r1",
        label: "GET /items",
        severity: "danger",
        detail: "mismatch",
      },
      {
        id: "vio:1",
        kind: "violation",
        from: "backend/routes/r.py",
        to: "docker/compose.yaml",
        label: "violation",
        severity: "danger",
        detail: "violation",
      },
    ];

    const sim = new PhysicsSimulation(rawNodes, depEdges);
    const graph = buildAtlasGraphFromSim(sim);
    const hullById = new Map(graph.hulls.map((h) => [h.id, h]));

    const isAncestor = (ancestorId: string, nodeId: string): boolean => {
      let cur = hullById.get(nodeId)?.parentId ?? null;
      while (cur) {
        if (cur === ancestorId) return true;
        cur = hullById.get(cur)?.parentId ?? null;
      }
      return false;
    };

    for (const hull of graph.hulls) {
      if (!hull.parentId) continue;
      const parent = hullById.get(hull.parentId);
      if (!parent) continue;
      expect(pointInPolygon(hull.center, parent.points)).toBe(true);
    }

    for (let i = 0; i < graph.hulls.length; i += 1) {
      const a = graph.hulls[i];
      if (!a) continue;
      for (let j = i + 1; j < graph.hulls.length; j += 1) {
        const b = graph.hulls[j];
        if (!b) continue;
        if (isAncestor(a.id, b.id) || isAncestor(b.id, a.id)) continue;
        expect(pointInPolygon(a.center, b.points)).toBe(false);
        expect(pointInPolygon(b.center, a.points)).toBe(false);
        for (const pt of a.points) expect(pointInPolygon(pt, b.points)).toBe(false);
        for (const pt of b.points) expect(pointInPolygon(pt, a.points)).toBe(false);
      }
    }
  });

  it("steps smoothly after drag-release and settles with zero sibling folder overlap", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "backend", kind: "folder", title: "backend", parentId: "root" }),
      makeNode({ id: "backend/routes", kind: "folder", title: "routes", parentId: "backend" }),
      makeNode({ id: "backend/core", kind: "folder", title: "core", parentId: "backend" }),
      makeNode({ id: "frontend", kind: "folder", title: "frontend", parentId: "root" }),
      makeNode({ id: "docs", kind: "folder", title: "docs", parentId: "root" }),
      makeNode({ id: "bin", kind: "folder", title: "bin", parentId: "root" }),
      makeNode({ id: "docker", kind: "folder", title: "docker", parentId: "root" }),
      makeNode({
        id: "backend/routes/a.py",
        kind: "file",
        title: "a.py",
        parentId: "backend/routes",
        loc: 80,
      }),
      makeNode({
        id: "backend/routes/b.py",
        kind: "file",
        title: "b.py",
        parentId: "backend/routes",
        loc: 90,
      }),
      makeNode({
        id: "backend/core/c.py",
        kind: "file",
        title: "c.py",
        parentId: "backend/core",
        loc: 70,
      }),
      makeNode({ id: "frontend/b.ts", kind: "file", title: "b.ts", parentId: "frontend", loc: 50 }),
      makeNode({
        id: "docs/readme.md",
        kind: "file",
        title: "readme.md",
        parentId: "docs",
        loc: 20,
      }),
      makeNode({ id: "bin/run.sh", kind: "file", title: "run.sh", parentId: "bin", loc: 15 }),
      makeNode({
        id: "docker/compose.yaml",
        kind: "file",
        title: "compose.yaml",
        parentId: "docker",
        loc: 25,
      }),
    ];
    const sim = new PhysicsSimulation(rawNodes, []);
    expect(sim.settled).toBe(true);
    sim.pinNode("backend/routes", 40, -40);
    sim.movePinnedNode(70, -60);
    sim.releasePinnedNode();
    expect(sim.settled).toBe(false);

    let steps = 0;
    while (sim.step() && steps < 200) {
      steps += 1;
    }
    expect(steps).toBeGreaterThan(0);
    expect(steps).toBeLessThan(200);
    expect(sim.settled).toBe(true);

    const graph = buildAtlasGraphFromSim(sim);
    const folderHulls = graph.hulls.filter((h) => h.kind === "folder");
    const hullById = new Map(folderHulls.map((h) => [h.id, h]));
    const isAncestor = (ancestorId: string, nodeId: string): boolean => {
      let cur = hullById.get(nodeId)?.parentId ?? null;
      while (cur) {
        if (cur === ancestorId) return true;
        cur = hullById.get(cur)?.parentId ?? null;
      }
      return false;
    };

    for (let i = 0; i < folderHulls.length; i += 1) {
      const a = folderHulls[i];
      if (!a) continue;
      for (let j = i + 1; j < folderHulls.length; j += 1) {
        const b = folderHulls[j];
        if (!b || isAncestor(a.id, b.id) || isAncestor(b.id, a.id)) continue;
        expect(pointInPolygon(a.center, b.points)).toBe(false);
        expect(pointInPolygon(b.center, a.points)).toBe(false);
        for (const pt of a.points) expect(pointInPolygon(pt, b.points)).toBe(false);
        for (const pt of b.points) expect(pointInPolygon(pt, a.points)).toBe(false);
      }
    }
  });

  it("pins, drags, and releases nodes with spring neighbor reaction", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "backend", kind: "folder", title: "backend", parentId: "root" }),
      makeNode({ id: "frontend", kind: "folder", title: "frontend", parentId: "root" }),
      makeNode({ id: "backend/a.py", kind: "file", title: "a.py", parentId: "backend", loc: 40 }),
      makeNode({ id: "frontend/b.ts", kind: "file", title: "b.ts", parentId: "frontend", loc: 50 }),
    ];
    const depEdges: AtlasGraphEdge[] = [
      {
        id: "api:1",
        kind: "api_drift",
        from: "frontend/b.ts",
        to: "backend/a.py",
        label: "GET /items",
        severity: "danger",
        detail: "mismatch",
      },
    ];
    const sim = new PhysicsSimulation(rawNodes, depEdges);
    const pinned = sim.pinNode("frontend", 260, -140);
    expect(pinned).toBe(true);
    expect(sim.isPinned()).toBe(true);
    expect(sim.settled).toBe(false);

    sim.movePinnedNode(300, -160);
    expect(sim.step()).toBe(true);

    const feCenter = sim.folderCenters.get("frontend");
    expect(feCenter?.x).toBeCloseTo(300, 0);
    expect(feCenter?.y).toBeCloseTo(-160, 0);

    sim.releasePinnedNode();
    expect(sim.isPinned()).toBe(false);
    sim.settle();
    expect(sim.settled).toBe(true);
  });

  it("places high-impact core nodes closer to center than peripheral nodes", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "src", kind: "folder", title: "src", parentId: "root" }),
      makeNode({
        id: "src/core.ts",
        kind: "file",
        title: "core.ts",
        parentId: "src",
        loc: 40,
        impactScore: 10,
      }),
      makeNode({
        id: "src/leaf1.ts",
        kind: "file",
        title: "leaf1.ts",
        parentId: "src",
        loc: 40,
        impactScore: 0.5,
      }),
      makeNode({
        id: "src/leaf2.ts",
        kind: "file",
        title: "leaf2.ts",
        parentId: "src",
        loc: 40,
        impactScore: 0.2,
      }),
      makeNode({
        id: "src/leaf3.ts",
        kind: "file",
        title: "leaf3.ts",
        parentId: "src",
        loc: 40,
        impactScore: 0.1,
      }),
    ];
    const sim = new PhysicsSimulation(rawNodes, []);
    sim.settle();
    const graph = buildAtlasGraphFromSim(sim);
    const hull = graph.hulls.find((h) => h.id === "src");
    const core = graph.nodes.find((n) => n.id === "src/core.ts");
    const leaf3 = graph.nodes.find((n) => n.id === "src/leaf3.ts");
    expect(hull).toBeDefined();
    expect(core).toBeDefined();
    expect(leaf3).toBeDefined();
    if (!hull || !core || !leaf3) return;
    const distCore = Math.hypot(
      core.rect.x + core.rect.width / 2 - hull.center.x,
      core.rect.y + core.rect.height / 2 - hull.center.y,
    );
    const distLeaf = Math.hypot(
      leaf3.rect.x + leaf3.rect.width / 2 - hull.center.x,
      leaf3.rect.y + leaf3.rect.height / 2 - hull.center.y,
    );
    expect(distCore).toBeLessThan(distLeaf);
  });

  it("imparts release momentum after drag and settles cleanly without overlap", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "src", kind: "folder", title: "src", parentId: "root" }),
      makeNode({ id: "src/a.ts", kind: "file", title: "a.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "src/b.ts", kind: "file", title: "b.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "src/c.ts", kind: "file", title: "c.ts", parentId: "src", loc: 40 }),
    ];
    const sim = new PhysicsSimulation(rawNodes, []);
    sim.settle();
    const startCenter = sim.fileCenters.get("src/a.ts");
    expect(startCenter).toBeDefined();
    if (!startCenter) return;

    sim.pinNode("src/a.ts", startCenter.x, startCenter.y);
    sim.movePinnedNode(startCenter.x + 18, startCenter.y - 8);
    sim.movePinnedNode(startCenter.x + 42, startCenter.y - 16);
    sim.step();
    const atReleaseA = sim.fileCenters.get("src/a.ts");
    const atReleaseB = sim.fileCenters.get("src/b.ts");
    sim.releasePinnedNode();
    sim.step();
    const afterGlideA = sim.fileCenters.get("src/a.ts");
    const afterGlideB = sim.fileCenters.get("src/b.ts");
    expect(atReleaseA).toBeDefined();
    expect(atReleaseB).toBeDefined();
    expect(afterGlideA).toBeDefined();
    expect(afterGlideB).toBeDefined();
    if (!atReleaseA || !atReleaseB || !afterGlideA || !afterGlideB) return;
    expect(afterGlideA.x - afterGlideB.x).toBeGreaterThan(atReleaseA.x - atReleaseB.x);

    let steps = 0;
    while (sim.step() && steps < 200) steps += 1;
    expect(steps).toBeLessThan(200);
    expect(sim.settled).toBe(true);
  });

  it("nudges target and nearby siblings while preserving containment after settle", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "src", kind: "folder", title: "src", parentId: "root" }),
      makeNode({ id: "src/a.ts", kind: "file", title: "a.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "src/b.ts", kind: "file", title: "b.ts", parentId: "src", loc: 40 }),
    ];
    const sim = new PhysicsSimulation(rawNodes, []);
    sim.settle();
    const beforeA = sim.fileCenters.get("src/a.ts");
    const beforeB = sim.fileCenters.get("src/b.ts");
    expect(beforeA).toBeDefined();
    expect(beforeB).toBeDefined();
    if (!beforeA || !beforeB) return;

    expect(sim.nudgeNode("src/a.ts", 4, -2)).toBe(true);
    expect(sim.settled).toBe(false);
    sim.step();
    const afterA = sim.fileCenters.get("src/a.ts");
    expect(afterA).toBeDefined();
    if (!afterA) return;
    expect(Math.hypot(afterA.x - beforeA.x, afterA.y - beforeA.y)).toBeGreaterThan(0.5);

    sim.settle();
    expect(sim.settled).toBe(true);
    const graph = buildAtlasGraphFromSim(sim);
    const srcHull = graph.hulls.find((h) => h.id === "src");
    const aHull = graph.hulls.find((h) => h.id === "src/a.ts");
    const bHull = graph.hulls.find((h) => h.id === "src/b.ts");
    expect(srcHull).toBeDefined();
    expect(aHull).toBeDefined();
    expect(bHull).toBeDefined();
    if (!srcHull || !aHull || !bHull) return;
    expect(pointInPolygon(aHull.center, srcHull.points)).toBe(true);
    expect(pointInPolygon(bHull.center, srcHull.points)).toBe(true);
    expect(pointInPolygon(aHull.center, bHull.points)).toBe(false);
  });
});
