import { describe, expect, it } from "vitest";
import { buildGraphRenderIndex } from "../scene/hit-index";
import { buildAtlasGraphFromSim, PhysicsSimulation, type RawNode } from "../scene/physics";
import type { AtlasGraphEdge, AtlasIssueKey } from "../scene/types";
import {
  buildWaveLookup,
  evaluateWaveForItem,
  jiggledPoint,
  massDragForSize,
  viscousWave,
  zoomAlpha,
} from "./atlas-membrane-motion";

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

describe("atlas membrane motion", () => {
  it("oscillates faster for smaller massDrag and settles after decay", () => {
    const smallDrag = massDragForSize(24);
    const largeDrag = massDragForSize(420);
    expect(smallDrag).toBeLessThan(largeDrag);
    expect(viscousWave(1, 0, smallDrag)).toBe(0);
    expect(Math.abs(viscousWave(1, 0.12, smallDrag))).toBeGreaterThan(0.2);
    expect(Math.abs(viscousWave(1, 3.0, smallDrag))).toBeLessThan(0.02);
  });

  it("indents impact side, bulges opposite side, and breathes smoothly", () => {
    const center = { x: 100, y: 100 };
    const impactPt = { x: 150, y: 100 };
    const oppositePt = { x: 50, y: 100 };
    const jiggle = {
      dx: 0,
      dy: 0,
      sx: 1,
      sy: 1,
      wobble: 0,
      impactAngle: 0,
      dent: 6,
      bulge: 5,
      ripplePhase: 0,
      rippleAmp: 0,
      nucleusLagX: 0,
      nucleusLagY: 0,
    };

    const movedImpact = jiggledPoint(impactPt, center, jiggle, 0);
    const movedOpposite = jiggledPoint(oppositePt, center, jiggle, 1);
    expect(movedImpact.x).toBeLessThan(impactPt.x);
    expect(movedOpposite.x).toBeLessThan(oppositePt.x);

    const b1 = jiggledPoint(impactPt, center, undefined, 0, {
      time: 0,
      seed: 0.4,
      amp: 2,
      speed: 1.2,
      tremor: 0,
    });
    const b2 = jiggledPoint(impactPt, center, undefined, 0, {
      time: 1.3,
      seed: 0.4,
      amp: 2,
      speed: 1.2,
      tremor: 0,
    });
    expect(b1.x).not.toBeCloseTo(b2.x, 3);
  });

  it("propagates delayed waves to siblings, connected link neighbors, and nucleus lag", () => {
    const rawNodes: RawNode[] = [
      makeNode({ id: "root", kind: "folder", title: "Repository" }),
      makeNode({ id: "src", kind: "folder", title: "src", parentId: "root" }),
      makeNode({ id: "src/a.ts", kind: "file", title: "a.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "src/b.ts", kind: "file", title: "b.ts", parentId: "src", loc: 40 }),
      makeNode({ id: "other", kind: "folder", title: "other", parentId: "root" }),
      makeNode({ id: "other/c.ts", kind: "file", title: "c.ts", parentId: "other", loc: 40 }),
    ];
    const depEdges: AtlasGraphEdge[] = [
      {
        id: "edge:1",
        kind: "violation",
        from: "src/a.ts",
        to: "other/c.ts",
        label: "Violation",
        severity: "danger",
        detail: "Violation",
      },
    ];
    const sim = new PhysicsSimulation(rawNodes, depEdges);
    sim.settle();
    const graph = buildAtlasGraphFromSim(sim);
    const index = buildGraphRenderIndex(graph);
    const aHull = index.hullById.get("src/a.ts");
    const bHull = index.hullById.get("src/b.ts");
    const cHull = index.hullById.get("other/c.ts");
    expect(aHull).toBeDefined();
    expect(bHull).toBeDefined();
    expect(cHull).toBeDefined();
    if (!aHull || !bHull || !cHull) return;

    const waves = [
      {
        targetId: "src/a.ts",
        parentId: "src",
        ancestorIds: new Set(["src"]),
        originX: aHull.center.x,
        originY: aHull.center.y,
        impactX: aHull.center.x + 12,
        impactY: aHull.center.y,
        dt: 0.14,
        amp: 1,
        dirX: 1,
        dirY: 0,
        stirX: 0,
        stirY: 0,
        invK: 1,
      },
    ];

    const targetJiggle = evaluateWaveForItem("src/a.ts", "src", aHull.center, aHull.bounds.width, {
      index,
      waves,
    });
    const siblingJiggle = evaluateWaveForItem("src/b.ts", "src", bHull.center, bHull.bounds.width, {
      index,
      waves,
    });
    const linkedJiggle = evaluateWaveForItem(
      "other/c.ts",
      "other",
      cHull.center,
      cHull.bounds.width,
      { index, waves },
    );

    expect(targetJiggle).toBeDefined();
    expect(Math.abs(targetJiggle?.nucleusLagX ?? 0)).toBeGreaterThan(0.1);
    expect(siblingJiggle).toBeDefined();
    expect(linkedJiggle).toBeDefined();

    expect(buildWaveLookup(undefined, index)).toBeNull();
    expect(buildWaveLookup([], index)).toBeNull();
    const lookup = buildWaveLookup(waves, index);
    expect(lookup).not.toBeNull();
    expect(lookup?.get("src/a.ts")).toEqual(targetJiggle);
    expect(lookup?.get("src/b.ts")).toEqual(siblingJiggle);
    expect(lookup?.get("other/c.ts")).toEqual(linkedJiggle);
  });

  it("computes smoothstep zoom alpha across thresholds", () => {
    expect(zoomAlpha(0.3, 0.4, 0.6)).toBe(0);
    expect(zoomAlpha(0.5, 0.4, 0.6)).toBeCloseTo(0.5, 5);
    expect(zoomAlpha(0.8, 0.4, 0.6)).toBe(1);
  });
});
