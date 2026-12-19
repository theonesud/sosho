import { describe, expect, it } from "vitest";
import { pointInPolygon } from "./hulls";
import {
  buildAtlasGraphFromSim,
  limitDragOffset,
  PhysicsSimulation,
  type RawNode,
} from "./physics";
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
    sim.settle();
    const feStartCenter = sim.folderCenters.get("frontend");
    expect(feStartCenter).toBeDefined();
    if (!feStartCenter) return;
    const feStart = { x: feStartCenter.x, y: feStartCenter.y };
    const pinned = sim.pinNode("frontend", 260, -140);
    expect(pinned).toBe(true);
    expect(sim.isPinned()).toBe(true);
    expect(sim.settled).toBe(false);

    sim.movePinnedNode(300, -160);
    expect(sim.step()).toBe(true);

    const feCenter = sim.folderCenters.get("frontend");
    expect(feCenter).toBeDefined();
    if (!feCenter) return;
    const pulled = Math.hypot(feCenter.x - feStart.x, feCenter.y - feStart.y);
    expect(pulled).toBeGreaterThan(0);
    expect(pulled).toBeLessThanOrEqual(24);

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

  it("limits a drag with a soft cap and returns the node and its neighbors to rest", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "src", kind: "folder", title: "src", parentId: "root" }),
      makeNode({ id: "src/a.ts", kind: "file", title: "a.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "src/b.ts", kind: "file", title: "b.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "src/c.ts", kind: "file", title: "c.ts", parentId: "src", loc: 40 }),
    ];
    const sim = new PhysicsSimulation(rawNodes, []);
    sim.settle();
    const snap = () =>
      new Map(
        ["src/a.ts", "src/b.ts", "src/c.ts"].map((id) => {
          const c = sim.fileCenters.get(id);
          return [id, { x: c?.x ?? Number.NaN, y: c?.y ?? Number.NaN }] as const;
        }),
      );
    const rest = snap();
    const parentRest = sim.folderCenters.get("src");
    const radiusRest = sim.folderRadius.get("src");
    expect(parentRest).toBeDefined();
    const start = rest.get("src/a.ts");
    expect(start).toBeDefined();
    if (!start) return;

    sim.pinNode("src/a.ts", start.x, start.y, 24);
    sim.movePinnedNode(start.x + 10, start.y, 24);
    sim.step();
    const small = sim.fileCenters.get("src/a.ts");
    expect(small?.x).toBeGreaterThan(start.x);
    expect(small?.x).toBeLessThan(start.x + 10);

    sim.movePinnedNode(start.x + 4000, start.y - 3000, 24);
    sim.step();
    const far = sim.fileCenters.get("src/a.ts");
    expect(far).toBeDefined();
    if (!far) return;
    expect(Math.hypot(far.x - start.x, far.y - start.y)).toBeLessThanOrEqual(24.5);
    expect(Math.hypot(far.x - start.x, far.y - start.y)).toBeGreaterThan(20);

    for (let i = 0; i < 20; i += 1) {
      sim.movePinnedNode(start.x + 4000, start.y - 3000, 24);
      sim.step();
    }
    const during = snap();
    for (const id of ["src/b.ts", "src/c.ts"]) {
      const p = rest.get(id);
      const q = during.get(id);
      expect(p && q).toBeTruthy();
      if (!p || !q) return;
      expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeLessThanOrEqual(8);
    }

    sim.releasePinnedNode();
    expect(sim.isPinned()).toBe(false);
    let steps = 0;
    while (sim.step() && steps < 300) steps += 1;
    expect(steps).toBeLessThan(300);
    expect(sim.settled).toBe(true);
    const after = snap();
    for (const [id, p] of rest) {
      const q = after.get(id);
      expect(q).toBeDefined();
      if (!q) return;
      expect(Math.hypot(q.x - p.x, q.y - p.y)).toBeLessThan(0.5);
    }
    const parentAfter = sim.folderCenters.get("src");
    expect(parentAfter).toBeDefined();
    if (!parentAfter || !parentRest) return;
    expect(Math.hypot(parentAfter.x - parentRest.x, parentAfter.y - parentRest.y)).toBeLessThan(
      0.5,
    );
    expect(Math.abs((sim.folderRadius.get("src") ?? 0) - (radiusRest ?? 0))).toBeLessThan(0.5);
  });

  it("computes a soft drag limit that grows smoothly and never exceeds the cap", () => {
    expect(limitDragOffset(0, 0, 24)).toEqual({ x: 0, y: 0 });
    const near = limitDragOffset(3, 4, 24);
    expect(Math.hypot(near.x, near.y)).toBeCloseTo(24 * Math.tanh(5 / 24), 6);
    expect(near.x / near.y).toBeCloseTo(0.75, 6);
    let prev = 0;
    for (const d of [1, 6, 12, 24, 48, 120]) {
      const o = limitDragOffset(d, 0, 24);
      expect(o.x).toBeGreaterThan(prev);
      expect(o.x).toBeLessThanOrEqual(24);
      expect(o.y).toBe(0);
      prev = o.x;
    }
    expect(limitDragOffset(1e6, 0, 24).x).toBeCloseTo(24, 6);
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
