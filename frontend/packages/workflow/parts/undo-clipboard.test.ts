import { describe, expect, it } from "vitest";
import { copyText, pasteInto } from "../model/clipboard";
import {
  agentNode,
  endNode,
  makeWorkflow,
  NO_LOOKUP,
  port,
  startNode,
} from "../model/test-support";
import { type EditorAction, initialState, reduce } from "./editor-state";

const wire = { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" };

function base() {
  return initialState(
    makeWorkflow([
      startNode("s", [port("topic")]),
      agentNode("a", "Write {topic}"),
      endNode("e", []),
    ]),
    1,
    NO_LOOKUP,
  );
}

const run = (state: ReturnType<typeof base>, ...actions: EditorAction[]) =>
  actions.reduce(reduce, state);

function idMaker() {
  let count = 0;
  return () => {
    count += 1;
    return `n${count}`;
  };
}

describe("J2 editor undo, redo, and clipboard", () => {
  it("undoes and redoes nodes, wires, settings, and fixed values", () => {
    const start = run(base(), { type: "resolver", resolver: NO_LOOKUP });
    const edited = run(
      start,
      { type: "wire", wire },
      { type: "patch", nodeId: "a", change: (node) => ({ ...node, fixed: { topic: "x" } }) },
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
    const undo: EditorAction = { type: "undo" };
    const back = run(edited, undo, undo, undo, undo);
    expect(JSON.stringify(back.workflow)).toBe(JSON.stringify(start.workflow));
    const redo: EditorAction = { type: "redo" };
    const forward = run(back, redo, redo, redo, redo);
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

  it("pastes new nodes with fresh ids and the wires between them, and skips a second Start", () => {
    const newId = idMaker();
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

  it("duplicates the selection with its inner wires, selects the copies,", () => {
    const state = run(
      base(),
      { type: "wire", wire },
      { type: "select-nodes", ids: ["a", "e"] },
      { type: "duplicate", newId: idMaker() },
    );
    expect(state.workflow.nodes.filter((n) => n.type === "agent")).toHaveLength(2);
    expect(state.workflow.nodes.filter((n) => n.type === "end")).toHaveLength(1);
    expect(state.selection.kind).toBe("node");
  });

  it("pastes at the cursor with the copied spacing, and undo removes nodes and positions together", () => {
    const where = new Map([
      ["s", { x: 100, y: 50 }],
      ["a", { x: 160, y: 130 }],
    ]);
    const state = run(base(), { type: "wire", wire });
    const text = copyText(state.workflow, ["a", "s"], where);
    const at = { x: 1000, y: 500 };
    const pasted = pasteInto(
      { ...state.workflow, nodes: state.workflow.nodes.filter((n) => n.id !== "s") },
      text,
      idMaker(),
      at,
    );
    expect([...(pasted?.positions ?? [])]).toEqual([
      ["n1", { x: 1000, y: 500 }],
      ["n2", { x: 1060, y: 580 }],
    ]);
    const agents = copyText(state.workflow, ["a"], where);
    const after = run(state, { type: "paste", text: agents, newId: idMaker(), at });
    expect(after.positions.get("n1")).toEqual(at);
    const undone = run(after, { type: "undo" });
    expect(undone.workflow.nodes.map((n) => n.id)).toEqual(["s", "a", "e"]);
    expect(undone.positions.size).toBe(0);
  });

  it("keeps today's behavior for a payload without positions", () => {
    const state = run(base(), { type: "wire", wire });
    const plain = copyText(state.workflow, ["a"]);
    expect(pasteInto(state.workflow, plain, idMaker(), { x: 5, y: 5 })?.positions.size).toBe(0);
    const after = run(state, { type: "paste", text: plain, newId: idMaker(), at: { x: 5, y: 5 } });
    expect(after.positions.size).toBe(0);
  });

  it("duplicates the selection at the cursor with the source spacing", () => {
    const where = new Map([
      ["a", { x: 10, y: 20 }],
      ["e", { x: 40, y: 20 }],
    ]);
    const state = run(
      base(),
      { type: "select-nodes", ids: ["a", "e"] },
      { type: "duplicate", newId: idMaker(), where, at: { x: 300, y: 400 } },
    );
    expect(state.positions.get("n1")).toEqual({ x: 300, y: 400 });
    expect(state.positions.size).toBe(1);
    const undone = run(state, { type: "undo" });
    expect(undone.positions.size).toBe(0);
    expect(undone.workflow.nodes).toHaveLength(3);
  });
});
