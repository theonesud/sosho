import { describe, expect, it } from "vitest";
import { easeStep, viewSettled, wheelFactor, wheelMove, zoomKey } from "./camera-input";

const wheel = {
  deltaX: 0,
  deltaY: 0,
  deltaMode: 0,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
};
const press = {
  key: "",
  code: "",
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
};

describe("canvas camera input", () => {
  it("maps wheel input to a pan or a zoom", () => {
    expect(wheelMove({ ...wheel, deltaY: 30 })).toEqual({ kind: "pan", dx: -0, dy: -30 });
    expect(wheelMove({ ...wheel, deltaX: 12, deltaY: 3 })).toEqual({
      kind: "pan",
      dx: -12,
      dy: -3,
    });
    expect(wheelMove({ ...wheel, deltaY: 2, deltaMode: 1 })).toEqual({
      kind: "pan",
      dx: -0,
      dy: -32,
    });
    expect(wheelMove({ ...wheel, shiftKey: true, deltaY: 40 })).toEqual({
      kind: "pan",
      dx: -40,
      dy: 0,
    });
    expect(wheelMove({ ...wheel, shiftKey: true, deltaX: 25 })).toEqual({
      kind: "pan",
      dx: -25,
      dy: 0,
    });
    const zoomIn = wheelMove({ ...wheel, ctrlKey: true, deltaY: -10 });
    expect(zoomIn.kind === "zoom" && zoomIn.factor > 1).toBe(true);
    const zoomOut = wheelMove({ ...wheel, metaKey: true, deltaY: 10 });
    expect(zoomOut.kind === "zoom" && zoomOut.factor < 1).toBe(true);
    expect(wheelFactor(0)).toBe(1);
    expect(wheelFactor(1000)).toBe(wheelFactor(60));
    expect(wheelFactor(-1000)).toBe(wheelFactor(-60));
  });

  it("eases the view toward the target and settles on it", () => {
    const from = { x: 0, y: 0, k: 1 };
    const to = { x: 100, y: -50, k: 2 };
    const step = easeStep(from, to, 16);
    expect(step.x).toBeGreaterThan(0);
    expect(step.x).toBeLessThan(100);
    expect(step.k).toBeGreaterThan(1);
    expect(step.k).toBeLessThan(2);
    expect(easeStep(from, to, 0)).toEqual(from);
    expect(easeStep(from, to, 100000)).toEqual(to);
    expect(easeStep({ x: 99.95, y: -50, k: 2 }, to, 16)).toEqual(to);
    expect(viewSettled(from, to)).toBe(false);
    expect(viewSettled(to, to)).toBe(true);
  });

  it("maps zoom keys and ignores other keys", () => {
    const ctrl = { ...press, ctrlKey: true };
    expect(zoomKey({ ...ctrl, key: "=" })).toBe("in");
    expect(zoomKey({ ...ctrl, key: "+", shiftKey: true })).toBe("in");
    expect(zoomKey({ ...press, metaKey: true, key: "-" })).toBe("out");
    expect(zoomKey({ ...ctrl, key: "0" })).toBe("reset");
    expect(zoomKey({ ...press, key: "!", code: "Digit1", shiftKey: true })).toBe("fit");
    expect(zoomKey({ ...press, key: "1", code: "Digit1", shiftKey: true })).toBe("fit");
    expect(zoomKey({ ...press, key: "1", code: "Digit1" })).toBeNull();
    expect(zoomKey({ ...ctrl, key: "a" })).toBeNull();
    expect(zoomKey({ ...ctrl, key: "=", altKey: true })).toBeNull();
    expect(zoomKey({ ...press, key: "=" })).toBeNull();
  });
});
