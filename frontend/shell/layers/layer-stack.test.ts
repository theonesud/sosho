import { describe, expect, it } from "vitest";
import { createLayerStack, type LayerPriority } from "./layer-stack";

describe("escape layer stack", () => {
  it("closes one layer for each press, from the top priority down", () => {
    const stack = createLayerStack();
    const closed: string[] = [];
    const add = (name: LayerPriority) => {
      const off = stack.register(name, () => {
        closed.push(name);
        off();
      });
    };
    add("selection");
    add("tour");
    add("menu");
    add("card");
    expect(stack.size()).toBe(4);
    expect(stack.escape()).toBe(true);
    expect(closed).toEqual(["menu"]);
    while (stack.escape());
    expect(closed).toEqual(["menu", "card", "selection", "tour"]);
    expect(stack.escape()).toBe(false);
  });

  it("closes the newest layer first when two layers share a priority", () => {
    const stack = createLayerStack();
    const closed: string[] = [];
    stack.register("card", () => closed.push("first"));
    stack.register("card", () => closed.push("second"));
    stack.escape();
    expect(closed).toEqual(["second"]);
  });

  it("forgets a layer after its owner unregisters it", () => {
    const stack = createLayerStack();
    const closed: string[] = [];
    const off = stack.register("menu", () => closed.push("menu"));
    stack.register("selection", () => closed.push("selection"));
    off();
    stack.escape();
    expect(closed).toEqual(["selection"]);
  });
});
