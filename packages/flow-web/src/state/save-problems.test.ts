import { describe, expect, it } from "vitest";
import { type Problem, saveResponseSchema } from "../api/schema";
import { marksOf, portMarkId } from "../problems/marks";
import { agentNode, endNode, flow, NO_LOOKUP, port, startNode } from "../test-support";
import { type EditorState, initialState, isDirty, reduce } from "./editor-state";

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

describe("J4 editor save and problems", () => {
  it("reads a refused save, marks each problem where it belongs, and keeps the edit", () => {
    const response = saveResponseSchema.parse({
      workflow_id: "demo",
      version: 2,
      created_at: "2026-12-04T00:00:00Z",
      problems: [
        { code: "type_mismatch", message: "wire bad", node: null, port: null, wire: WIRE },
      ],
      derived: {},
      updates: {},
    });
    expect(response.problems[0]?.wire).toEqual(WIRE);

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

    const byPosition = marksOf(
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
    expect(byPosition.nodes.get("a")).toEqual([
      "settings.role: String should have at least 1 character",
    ]);
    expect(byPosition.wires.get("s:topic>e:out")).toEqual(["to_port: Field required"]);
    expect(byPosition.workflow).toEqual(["nodes.9.settings: lost"]);
  });

  it("clears the problems of an edited node, deletes a node, saves clean, and loads another version", () => {
    const problems: Problem[] = [
      { code: "x", message: "m1", node: "e", port: null, wire: null },
      { code: "y", message: "m2", node: "a", port: null, wire: null },
    ];
    const start = initialState(
      flow([startNode("s", [port("topic")]), endNode("e", []), agentNode("a", "")]),
      1,
      NO_LOOKUP,
    );
    let state: EditorState = { ...start, problems };
    state = reduce(state, {
      type: "patch",
      nodeId: "e",
      change: (node) => ({ ...node, title: "Done" }),
    });
    expect(state.problems.map((p) => p.message)).toEqual(["m2"]);
    state = reduce(state, { type: "select", selection: { kind: "node", id: "a" } });
    state = reduce(state, { type: "delete-selection" });
    expect(state.workflow.nodes.map((n) => n.id)).toEqual(["s", "e"]);
    expect(state.selection).toEqual({ kind: "none" });
    expect(isDirty(state)).toBe(true);
    state = reduce(state, {
      type: "saved",
      response: {
        workflow_id: "demo",
        version: 2,
        created_at: "t",
        problems: [],
        derived: {},
        updates: {},
      },
      workflow: state.workflow,
    });
    expect(isDirty(state)).toBe(false);
    expect(state.baseVersion).toBe(2);
    const loaded = reduce(state, {
      type: "load",
      workflow: flow([startNode("s", [])]),
      baseVersion: 4,
      openedVersion: 2,
    });
    expect(loaded.past).toEqual([]);
    expect(loaded.baseVersion).toBe(4);
    expect(loaded.openedVersion).toBe(2);
    expect(isDirty(loaded)).toBe(false);
  });
});
