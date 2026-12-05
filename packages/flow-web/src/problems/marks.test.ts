import { describe, expect, it } from "vitest";
import type { Problem } from "../api/schema";
import { agentNode, endNode, flow, port, startNode } from "../test-support";
import { marksOf, portMarkId, withoutNodeProblems } from "./marks";

const WIRE = { from_node: "s", from_port: "topic", to_node: "e", to_port: "out" };

function problem(partial: Partial<Problem> & { code: string; message: string }): Problem {
  return { node: null, port: null, wire: null, ...partial };
}

const WORKFLOW = flow(
  [
    { ...startNode("s", [port("topic")]), outputs: [port("topic")] },
    { ...endNode("e", [{ name: "out", type: { kind: "text" } }]), inputs: [port("out")] },
    agentNode("a", ""),
  ],
  [WIRE],
);

describe("problem marks", () => {
  it("puts each backend problem on the node, input, output, or wire it names", () => {
    const marks = marksOf(
      [
        problem({ code: "type_mismatch", message: "wire bad", wire: WIRE }),
        problem({ code: "missing_input", message: "needs a value", node: "e", port: "out" }),
        problem({ code: "settings_invalid", message: "bad default", node: "s", port: "topic" }),
        problem({ code: "decision_needs_outputs", message: "needs outputs", node: "a" }),
        problem({ code: "settings_invalid", message: "unknown port", node: "a", port: "zzz" }),
        problem({ code: "start_count", message: "one Start" }),
      ],
      WORKFLOW,
    );
    expect(marks.wires.get("s:topic>e:out")).toEqual(["wire bad"]);
    expect(marks.inputs.get(portMarkId("e", "out"))).toEqual(["needs a value"]);
    expect(marks.outputs.get(portMarkId("s", "topic"))).toEqual(["bad default"]);
    expect(marks.nodes.get("a")).toEqual(["needs outputs", "zzz: unknown port"]);
    expect(marks.workflow).toEqual(["one Start"]);
  });

  it("maps a refused save by the list position in its message", () => {
    const marks = marksOf(
      [
        problem({
          code: "settings_invalid",
          message: "nodes.2.settings.role: String should have at least 1 character",
        }),
        problem({ code: "settings_invalid", message: "wires.0.to_port: Field required" }),
        problem({ code: "settings_invalid", message: "nodes.9.settings: lost" }),
      ],
      WORKFLOW,
    );
    expect(marks.nodes.get("a")).toEqual([
      "settings.role: String should have at least 1 character",
    ]);
    expect(marks.wires.get("s:topic>e:out")).toEqual(["to_port: Field required"]);
    expect(marks.workflow).toEqual(["nodes.9.settings: lost"]);
  });

  it("drops the marks of an edited node and of the wires that touch it", () => {
    const kept = withoutNodeProblems(
      [
        problem({ code: "a", message: "1", node: "e" }),
        problem({ code: "b", message: "2", wire: WIRE }),
        problem({ code: "c", message: "3", node: "a" }),
      ],
      "e",
    );
    expect(kept.map((item) => item.message)).toEqual(["3"]);
  });
});
