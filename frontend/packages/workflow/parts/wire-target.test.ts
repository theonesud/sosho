import { describe, expect, it } from "vitest";
import {
  agentNode,
  endNode,
  functionNode,
  makeWorkflow,
  port,
  startNode,
} from "../model/test-support";
import { NUMBER } from "../model/value-type";
import { layoutGraph } from "../scene/layout";
import { type EditorAction, initialState, reduce } from "./editor-state";
import { classifyTarget, inputNameFor } from "./wire-target";

function setup() {
  const ported = makeWorkflow([
    startNode("s", [port("topic"), port("count", NUMBER)]),
    functionNode("a", [port("topic")], [port("result")]),
    functionNode("b", [port("topic")], [port("result")]),
    agentNode("w", "Write"),
    endNode("e", []),
  ]);
  const start = initialState(ported, 1);
  const wires: EditorAction[] = [
    { type: "wire", wire: { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" } },
  ];
  const { workflow } = wires.reduce(reduce, start);
  const layout = layoutGraph({ ...ported, wires: workflow.wires }, new Map());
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

  it("matches types only on a fixed node and flags a wire that would close a cycle", () => {
    const { workflow, layout, outputOf } = setup();
    const count = { node: "s", port: "count" };
    const mismatch = classifyTarget(workflow, layout, count, { node: "b", port: "topic" }, null);
    expect(mismatch).toEqual({
      valid: false,
      reason: "The output type does not match this input.",
    });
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

  it("lets an open node take any type and names the input after the source", () => {
    const { workflow, layout, outputOf } = setup();
    const count = { node: "s", port: "count" };
    const anywhere = { node: "w", port: "*" };
    expect(classifyTarget(workflow, layout, count, anywhere, null)).toEqual({
      valid: true,
      replaces: null,
    });
    expect(inputNameFor(workflow, count, anywhere)).toBe("count");
    expect(inputNameFor(workflow, count, { node: "b", port: "topic" })).toBe("topic");
    expect(inputNameFor(workflow, { node: "s", port: "doc.meta.id" }, anywhere)).toBe("id");
    const wired = {
      ...workflow,
      wires: [
        ...workflow.wires,
        { from_node: "s", from_port: "count", to_node: "w", to_port: "count" },
      ],
    };
    expect(classifyTarget(wired, layout, count, anywhere, null)).toEqual({
      valid: false,
      reason: "This node already has an input named count.",
    });
    expect(classifyTarget(wired, layout, count, anywhere, "s:count>w:count")).toEqual({
      valid: true,
      replaces: null,
    });
    const loop = classifyTarget(
      wired,
      layout,
      { node: "w", port: outputOf("w") },
      { node: "w", port: "*" },
      null,
    );
    expect(loop).toEqual({ valid: false, reason: "A node cannot connect to itself." });
    const around = {
      ...workflow,
      wires: [
        ...workflow.wires,
        { from_node: "w", from_port: outputOf("w"), to_node: "b", to_port: "topic" },
      ],
    };
    const closing = { node: "b", port: outputOf("b") };
    expect(classifyTarget(around, layout, closing, anywhere, null)).toEqual({
      valid: false,
      reason: "This wire would make a cycle.",
    });
  });
});
