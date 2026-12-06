import { describe, expect, it } from "vitest";
import { agentNode, makeWorkflow, NO_LOOKUP, port, startNode } from "../model/test-support";
import { wireKey } from "../model/workflow-ops";
import { type EditorAction, initialState, reduce } from "./editor-state";

const toA = { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" };
const toB = { ...toA, to_node: "b" };

function wiredToA() {
  const start = initialState(
    makeWorkflow([
      startNode("s", [port("topic")]),
      agentNode("a", "Write {topic}"),
      agentNode("b", "Read {topic}"),
    ]),
    1,
    NO_LOOKUP,
  );
  const run = (state: typeof start, ...actions: EditorAction[]) => actions.reduce(reduce, state);
  return run(start, { type: "resolver", resolver: NO_LOOKUP }, { type: "wire", wire: toA });
}

const keys = (state: ReturnType<typeof wiredToA>) => state.workflow.wires.map(wireKey);

describe("reconnect a wire target end", () => {
  it("moves the wire in one undo step, removes it in one undo step, and ignores a drop on itself", () => {
    const before = wiredToA();
    const moved = reduce(before, { type: "reconnect", from: toA, to: toB });
    expect(keys(moved)).toEqual([wireKey(toB)]);
    expect(moved.past.length).toBe(before.past.length + 1);

    const undone = reduce(moved, { type: "undo" });
    expect(keys(undone)).toEqual([wireKey(toA)]);

    const same = reduce(before, { type: "reconnect", from: toA, to: toA });
    expect(same).toBe(before);

    const detached = reduce(undone, { type: "reconnect", from: toA, to: null });
    expect(keys(detached)).toEqual([]);
    expect(detached.past.length).toBe(undone.past.length + 1);

    const restored = reduce(detached, { type: "undo" });
    expect(keys(restored)).toEqual([wireKey(toA)]);
  });
});
