import { describe, expect, it } from "vitest";
import { ApiError, workflowProblems } from "../api/client";
import { marksOf, portMarkId, problemsAt, problemsOfNode } from "../model/problems";
import type { Problem } from "../model/schema/workflow";
import { agentNode, endNode, makeWorkflow, port, startNode } from "../model/test-support";
import { initialState, isDirty, reduce } from "./editor-state";

const WIRE = { from_node: "s", from_port: "topic", to_node: "e", to_port: "out" };

function problem(partial: Partial<Problem> & { code: string; message: string }): Problem {
  return { node: null, port: null, wire: null, field: null, severity: "error", ...partial };
}

const WORKFLOW = makeWorkflow(
  [
    startNode("s", [port("topic")]),
    endNode("e", [{ name: "out", type: { kind: "text" } }]),
    agentNode("a", ""),
  ],
  [WIRE],
);

describe("J4 editor save and problems", () => {
  it("reads a refused save, keeps the edit, and keeps the problem structure", () => {
    const refused = new ApiError(422, "workflow_invalid", "The workflow has problems.", null, [
      {
        code: "type_mismatch",
        message: "wire bad",
        node: null,
        port: null,
        wire: WIRE,
        field: null,
        severity: "error",
      },
    ]);
    expect(workflowProblems(refused)[0]).toMatchObject({ wire: WIRE, severity: "error" });
    const shown = reduce(initialState(WORKFLOW, 1, 1), {
      type: "refused",
      message: "The workflow was not saved.",
    });
    expect(shown.baseVersion).toBe(1);
    expect(shown.status).toEqual({ kind: "failed", message: "The workflow was not saved." });
  });

  it("puts each problem on its wire, port, node, or field", () => {
    const list = [
      problem({ code: "type_mismatch", message: "wire bad", wire: WIRE }),
      problem({
        code: "missing_input",
        message: "needs a value",
        node: "e",
        port: "out",
        severity: "missing",
      }),
      problem({ code: "settings_invalid", message: "bad default", node: "s", port: "topic" }),
      problem({
        code: "decision_needs_outputs",
        message: "needs outputs",
        node: "a",
        field: ["settings", "output_fields"],
      }),
      problem({ code: "settings_invalid", message: "unknown port", node: "a", port: "zzz" }),
      problem({ code: "start_count", message: "one Start" }),
    ];
    const marks = marksOf(list, WORKFLOW);
    expect(marks.wires.get("s:topic>e:out")).toEqual(["wire bad"]);
    expect(marks.inputs.get(portMarkId("e", "out"))).toEqual(["needs a value"]);
    expect(marks.outputs.get(portMarkId("s", "topic"))).toEqual(["bad default"]);
    expect(marks.nodes.get("a")).toEqual(["needs outputs", "zzz: unknown port"]);
    expect(marks.workflow).toEqual(["one Start"]);

    expect(problemsOfNode(list, "a").map((p) => p.message)).toEqual([
      "needs outputs",
      "unknown port",
    ]);
    expect(problemsAt(list, "a", ["settings"]).map((p) => p.message)).toEqual(["needs outputs"]);
    expect(problemsAt(list, "a", ["settings", "role"])).toEqual([]);
    expect(problemsAt(list, "e", ["settings"])).toEqual([]);
    expect(problemsAt(list, "e", [], "missing")).toEqual([]);
    const located = [
      problem({
        code: "missing_input",
        message: "m",
        node: "e",
        field: ["fixed", "out"],
        severity: "missing",
      }),
    ];
    expect(problemsAt(located, "e", ["fixed"], "missing")).toHaveLength(1);
    expect(problemsAt(located, "e", ["fixed"], "error")).toEqual([]);
  });

  it("places a problem without a node by the list index in its field", () => {
    const marks = marksOf(
      [
        problem({ code: "settings_invalid", message: "bad role", field: ["nodes", 2, "settings"] }),
        problem({ code: "settings_invalid", message: "bad port", field: ["wires", 0, "to_port"] }),
        problem({ code: "settings_invalid", message: "lost", field: ["nodes", 9, "settings"] }),
        problem({ code: "settings_invalid", message: "newer", field: ["schema"] }),
      ],
      WORKFLOW,
    );
    expect(marks.nodes.get("a")).toEqual(["bad role"]);
    expect(marks.wires.get("s:topic>e:out")).toEqual(["bad port"]);
    expect(marks.workflow).toEqual(["lost", "newer"]);
  });

  it("deletes a node, saves clean, and loads another version", () => {
    let state = initialState(
      makeWorkflow([startNode("s", [port("topic")]), endNode("e", []), agentNode("a", "")]),
      1,
    );
    state = reduce(state, { type: "select", selection: { kind: "node", id: "a" } });
    state = reduce(state, { type: "delete-selection" });
    expect(state.workflow.nodes.map((n) => n.id)).toEqual(["s", "e"]);
    expect(state.selection).toEqual({ kind: "none" });
    expect(isDirty(state)).toBe(true);
    state = reduce(state, {
      type: "saved",
      response: { workflow_id: "demo", version: 2, created_at: "t", updates: {} },
      workflow: state.workflow,
    });
    expect(isDirty(state)).toBe(false);
    expect(state.baseVersion).toBe(2);
    expect(state.loadId).toBe(0);
    const loaded = reduce(state, {
      type: "load",
      workflow: makeWorkflow([startNode("s", [])]),
      baseVersion: 4,
      openedVersion: 2,
    });
    expect(loaded.past).toEqual([]);
    expect(loaded.baseVersion).toBe(4);
    expect(loaded.openedVersion).toBe(2);
    expect(loaded.loadId).toBe(1);
    expect(isDirty(loaded)).toBe(false);
  });
});
