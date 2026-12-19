import { describe, expect, it } from "vitest";
import { createCameraMemory } from "./camera-memory";

describe("camera memory", () => {
  it("keeps one view for each section and restores it for the same scope", () => {
    const memory = createCameraMemory();
    memory.remember("workflow", "w1", { x: 10, y: 20, k: 0.5 });
    memory.remember("atlas", "repo", { x: -5, y: 0, k: 1.5 });
    expect(memory.recall("workflow", "w1")).toEqual({ x: 10, y: 20, k: 0.5 });
    expect(memory.recall("atlas", "repo")).toEqual({ x: -5, y: 0, k: 1.5 });
  });

  it("returns nothing for another scope or a new section", () => {
    const memory = createCameraMemory();
    memory.remember("workflow", "w1", { x: 1, y: 1, k: 1 });
    expect(memory.recall("workflow", "w2")).toBeNull();
    expect(memory.recall("other", "w1")).toBeNull();
  });

  it("replaces the old view when the scope changes", () => {
    const memory = createCameraMemory();
    memory.remember("workflow", "w1", { x: 1, y: 1, k: 1 });
    memory.remember("workflow", "w2", { x: 2, y: 2, k: 2 });
    expect(memory.recall("workflow", "w1")).toBeNull();
    expect(memory.recall("workflow", "w2")).toEqual({ x: 2, y: 2, k: 2 });
  });
});
