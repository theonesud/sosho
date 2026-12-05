import { describe, expect, it } from "vitest";
import type { Problem } from "../api/schema";
import { agentNode, endNode, flow, makeNode, NO_LOOKUP, port, startNode } from "../test-support";
import { type EditorState, initialState, isDirty, reduce } from "./editor-state";
import { newNode, seedWorkflow } from "./workflow-ops";

const DEFAULTS = {
  role: "main",
  functionItem: "make_list",
  functionSettings: { item_type: { kind: "text" }, count: 2 },
};

function base() {
  return initialState(
    flow([startNode("s", [port("topic")]), endNode("e", []), agentNode("a", "")]),
    1,
    NO_LOOKUP,
  );
}

describe("editor state", () => {
  it("derives dots at once while the user types and drops a fixed value that lost its input", () => {
    let state = reduce(base(), {
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent"
          ? { ...node, settings: { ...node.settings, user_prompt: "Write in {tone}" } }
          : node,
    });
    expect(state.workflow.nodes[2]?.inputs.map((p) => p.name)).toEqual(["tone"]);
    state = reduce(state, {
      type: "patch",
      nodeId: "a",
      change: (node) => ({ ...node, fixed: { tone: "calm" } }),
    });
    expect(state.workflow.nodes[2]?.fixed).toEqual({ tone: "calm" });
    state = reduce(state, {
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent" ? { ...node, settings: { ...node.settings, user_prompt: "" } } : node,
    });
    expect(state.workflow.nodes[2]?.inputs).toEqual([]);
    expect(state.workflow.nodes[2]?.fixed).toEqual({});
    expect(isDirty(state)).toBe(true);
  });

  it("lets a wire replace an older wire and a fixed value, and keeps a wire whose port vanished", () => {
    let state = reduce(base(), {
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent"
          ? {
              ...node,
              settings: { ...node.settings, user_prompt: "{tone}" },
              fixed: { tone: "calm" },
            }
          : node,
    });
    state = reduce(state, {
      type: "wire",
      wire: { from_node: "s", from_port: "topic", to_node: "a", to_port: "tone" },
    });
    expect(state.workflow.nodes[2]?.fixed).toEqual({});
    expect(state.workflow.wires).toHaveLength(1);
    state = reduce(state, {
      type: "wire",
      wire: { from_node: "a", from_port: "answer", to_node: "a", to_port: "tone" },
    });
    expect(state.workflow.wires).toHaveLength(1);
    state = reduce(state, {
      type: "patch",
      nodeId: "s",
      change: (node) =>
        node.type === "start" ? { ...node, settings: { ...node.settings, inputs: [] } } : node,
    });
    expect(state.workflow.wires).toHaveLength(1);
    expect(state.workflow.nodes[0]?.outputs).toEqual([]);
  });

  it("clears the problems of an edited node, deletes a node with its wires, and marks a save as clean", () => {
    const problems: Problem[] = [
      { code: "x", message: "m1", node: "e", port: null, wire: null },
      { code: "y", message: "m2", node: "a", port: null, wire: null },
    ];
    let state: EditorState = { ...base(), problems };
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
  });

  it("seeds a new workflow with one Start and one End and builds the six node types", () => {
    const seed = seedWorkflow("demo");
    expect(seed.nodes.map((n) => n.type)).toEqual(["start", "end"]);
    const types = ["start", "end", "agent", "function", "human", "workflow"] as const;
    const built = types.map((type, at) => newNode(type, seed, `n${at}`, DEFAULTS));
    expect(built.map((n) => n.type)).toEqual([...types]);
    expect(built[0]?.title).toBe("Start 2");
    expect(makeNode({ id: "q", type: "human", settings: {} }).type).toBe("human");
  });
});
