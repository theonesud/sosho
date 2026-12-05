import { describe, expect, it } from "vitest";
import { agentNode, endNode, flow, NO_LOOKUP, port, startNode } from "../test-support";
import { copyText, pasteInto } from "./clipboard";
import { type EditorAction, initialState, isDirty, reduce, selectedIds } from "./editor-state";

const wire = { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" };

function base() {
  return initialState(
    flow([startNode("s", [port("topic")]), agentNode("a", "Write {topic}"), endNode("e", [])]),
    1,
    NO_LOOKUP,
  );
}

const run = (state: ReturnType<typeof base>, ...actions: EditorAction[]) =>
  actions.reduce(reduce, state);

let counter = 0;
const newId = () => `n${++counter}`;

describe("undo and redo", () => {
  it("covers nodes, wires, settings, and fixed values", () => {
    const start = run(base(), { type: "resolver", resolver: NO_LOOKUP });
    const edited = run(
      start,
      { type: "wire", wire },
      {
        type: "patch",
        nodeId: "a",
        change: (node) => ({ ...node, fixed: { topic: "x" } }),
      },
      {
        type: "patch",
        nodeId: "a",
        change: (node) =>
          node.type === "agent" ? { ...node, settings: { ...node.settings, role: "other" } } : node,
      },
      { type: "select", selection: { kind: "node", id: "e" } },
      { type: "delete-selection" },
    );
    expect(edited.workflow.nodes.map((n) => n.id)).toEqual(["s", "a"]);
    const back = run(
      edited,
      { type: "undo" },
      { type: "undo" },
      { type: "undo" },
      { type: "undo" },
    );
    expect(JSON.stringify(back.workflow)).toBe(JSON.stringify(start.workflow));
    const forward = run(
      back,
      { type: "redo" },
      { type: "redo" },
      { type: "redo" },
      { type: "redo" },
    );
    expect(JSON.stringify(forward.workflow)).toBe(JSON.stringify(edited.workflow));
  });

  it("merges the keystrokes of one node into one step and clears redo on a new edit", () => {
    const typed = (value: string): EditorAction => ({
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent"
          ? { ...node, settings: { ...node.settings, user_prompt: value } }
          : node,
    });
    const state = run(base(), typed("a"), typed("ab"), typed("abc"));
    expect(state.past).toHaveLength(1);
    const undone = run(state, { type: "undo" });
    expect(undone.future).toHaveLength(1);
    expect(run(undone, { type: "wire", wire }).future).toHaveLength(0);
  });
});

describe("selection and clipboard", () => {
  it("selects many nodes, toggles one, selects all, and deletes the group with its wires", () => {
    let state = run(base(), { type: "wire", wire }, { type: "select-all" });
    expect(selectedIds(state.selection)).toEqual(["s", "a", "e"]);
    state = run(state, { type: "toggle-node", id: "e" });
    expect(state.selection).toEqual({ kind: "nodes", ids: ["s", "a"] });
    state = run(state, { type: "toggle-node", id: "a" });
    expect(state.selection).toEqual({ kind: "node", id: "s" });
    state = run(state, { type: "select-nodes", ids: ["s", "a"] }, { type: "delete-selection" });
    expect(state.workflow.nodes.map((n) => n.id)).toEqual(["e"]);
    expect(state.workflow.wires).toEqual([]);
  });

  it("pastes new nodes with fresh ids and the wires between them, and skips a second Start", () => {
    const state = run(base(), { type: "wire", wire });
    const text = copyText(state.workflow, ["s", "a"]);
    const pasted = pasteInto(state.workflow, text, newId);
    expect(pasted?.ids).toEqual(["n1"]);
    expect(pasted?.workflow.wires).toHaveLength(1);
    const agents = copyText(state.workflow, ["a"]);
    const twice = run(
      state,
      { type: "paste", text: agents, newId },
      { type: "paste", text: agents, newId },
    );
    expect(twice.workflow.nodes.filter((n) => n.type === "agent")).toHaveLength(3);
    expect(pasteInto(state.workflow, "not json", newId)).toBeNull();
  });

  it("duplicates the selection with its inner wires and selects the copies", () => {
    let state = run(base(), { type: "wire", wire }, { type: "select-nodes", ids: ["a", "e"] });
    state = run(state, { type: "duplicate", newId });
    expect(state.workflow.nodes.filter((n) => n.type === "agent")).toHaveLength(2);
    expect(state.workflow.nodes.filter((n) => n.type === "end")).toHaveLength(1);
    expect(state.selection.kind).toBe("node");
  });

  it("loads another version without keeping history", () => {
    const state = run(base(), { type: "wire", wire });
    const loaded = run(state, {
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
