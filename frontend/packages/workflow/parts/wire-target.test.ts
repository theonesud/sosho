import { describe, expect, it } from "vitest";
import { agentNode, makeWorkflow, NO_LOOKUP, port, startNode } from "../model/test-support";
import { layoutGraph } from "../scene/layout";
import { type EditorAction, initialState, reduce } from "./editor-state";
import { classifyTarget } from "./wire-target";

function setup() {
  const start = initialState(
    makeWorkflow([
      startNode("s", [port("topic")]),
      agentNode("a", "Write {topic}"),
      agentNode("b", "Read {topic}"),
    ]),
    1,
    NO_LOOKUP,
  );
  const wires: EditorAction[] = [
    { type: "resolver", resolver: NO_LOOKUP },
    { type: "wire", wire: { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" } },
  ];
  const { workflow } = wires.reduce(reduce, start);
  const layout = layoutGraph(workflow, new Map());
  const outputOf = (node: string) => layout.nodes.get(node)?.outputs[0]?.path ?? "";
  return { workflow, layout, outputOf };
}

describe("wire target classification", () => {
  it("accepts a free input, flags a replaced wire, and gives a reason for invalid targets", () => {
    const { workflow, layout, outputOf } = setup();
    const source = { node: "s", port: "topic" };
    expect(classifyTarget(workflow, layout, source, { node: "b", port: "topic" }, null)).toEqual({
      valid: true,
      replaces: null,
    });
    const other = { node: "b", port: outputOf("b") };
    const replaced = classifyTarget(workflow, layout, other, { node: "a", port: "topic" }, null);
    expect(replaced).toEqual({ valid: true, replaces: "s:topic>a:topic" });
    expect(
      classifyTarget(workflow, layout, source, { node: "a", port: "topic" }, "s:topic>a:topic"),
    ).toEqual({ valid: true, replaces: null });
    const self = classifyTarget(workflow, layout, source, { node: "s", port: "topic" }, null);
    expect(self.valid).toBe(false);
    const missing = classifyTarget(workflow, layout, source, { node: "b", port: "nope" }, null);
    expect(missing).toEqual({ valid: false, reason: "This port does not exist." });
  });

  it("flags a wire that would close a cycle", () => {
    const { workflow, layout, outputOf } = setup();
    const chained = {
      ...workflow,
      wires: [
        ...workflow.wires,
        { from_node: "a", from_port: outputOf("a"), to_node: "b", to_port: "topic" },
      ],
    };
    const check = classifyTarget(
      chained,
      layout,
      { node: "b", port: outputOf("b") },
      { node: "a", port: "topic" },
      null,
    );
    expect(check).toEqual({ valid: false, reason: "This wire would make a cycle." });
  });
});
