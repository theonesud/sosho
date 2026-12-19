import { describe, expect, it } from "vitest";
import type { Scene } from "../../../shell/canvas/scene";
import { ARROW_STEP, ARROW_STEP_FAR, arrowDelta, originsOf } from "./arrow-moves";

describe("arrow moves", () => {
  it("steps by 10 and by 50 with Shift, and ignores other keys", () => {
    expect(arrowDelta("ArrowLeft", false)).toEqual({ x: -ARROW_STEP, y: 0 });
    expect(arrowDelta("ArrowDown", true)).toEqual({ x: 0, y: ARROW_STEP_FAR });
    expect(arrowDelta("a", false)).toBeNull();
  });

  it("takes the origin of each selected node that is on the scene", () => {
    const rect = { x: 5, y: 7, width: 100, height: 40 };
    const scene: Scene = {
      nodes: new Map([["a", { id: "a", rect, boxable: true }]]),
      edges: [],
      anchors: [],
      bounds: rect,
    };
    expect([...originsOf(scene, ["a", "missing"])]).toEqual([["a", { x: 5, y: 7 }]]);
  });
});
