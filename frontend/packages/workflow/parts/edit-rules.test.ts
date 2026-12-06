import { describe, expect, it } from "vitest";
import { copyText } from "../model/clipboard";
import { agentNode, makeWorkflow, NO_LOOKUP, port, startNode } from "../model/test-support";
import {
  copiedText,
  keyDecision,
  NOTHING_TO_PASTE,
  pasteAction,
  pasteDecision,
  selectionText,
  skippedNote,
} from "./edit-rules";
import { initialState, reduce } from "./editor-state";

const WORKFLOW = makeWorkflow([
  startNode("s", [port("t")]),
  agentNode("a", "x"),
  agentNode("b", "y"),
]);

describe("J14 edit shortcuts and clipboard rules", () => {
  it("decides each key and paste from the selection, then copies the selected nodes", () => {
    let state = initialState(WORKFLOW, 1, NO_LOOKUP, 1);
    expect(selectionText(state)).toBeNull();
    expect(keyDecision("escape", state, false)).toEqual({ kind: "none" });
    expect(keyDecision("delete", state, false)).toEqual({ kind: "none" });
    expect(keyDecision(null, state, false)).toEqual({ kind: "none" });
    expect(keyDecision("undo", state, false)).toEqual({
      kind: "dispatch",
      action: { type: "undo" },
      prevent: true,
    });
    expect(keyDecision("redo", state, false)).toMatchObject({ action: { type: "redo" } });
    expect(keyDecision("selectAll", state, false)).toMatchObject({
      action: { type: "select-all" },
      prevent: true,
    });
    expect(keyDecision("duplicate", state, false)).toEqual({ kind: "duplicate" });
    expect(keyDecision("tidy", state, false)).toMatchObject({
      action: { type: "tidy" },
      prevent: true,
    });

    state = reduce(state, { type: "select-nodes", ids: ["a", "b"] });
    expect(copiedText(state)).toBe("Copied 2 nodes.");
    expect(keyDecision("delete", state, false)).toEqual({
      kind: "dispatch",
      action: { type: "delete-selection" },
      prevent: true,
    });
    expect(keyDecision("escape", state, true)).toEqual({ kind: "none" });
    expect(keyDecision("escape", state, false)).toEqual({
      kind: "dispatch",
      action: { type: "select", selection: { kind: "none" } },
      prevent: false,
    });
    state = reduce(state, { type: "select", selection: { kind: "node", id: "a" } });
    expect(copiedText(state)).toBe("Copied 1 node.");
    const text = selectionText(state);
    expect(text).toBe(copyText(WORKFLOW, ["a"]));

    expect(pasteDecision("", null)).toEqual({ kind: "ignore" });
    expect(pasteDecision("plain", null)).toEqual({ kind: "paste", text: "plain" });
    expect(pasteDecision("plain", "buffer")).toEqual({ kind: "paste", text: "buffer" });
    expect(pasteDecision(text ?? "", "buffer")).toEqual({ kind: "paste", text });
    const newId = () => "n1";
    expect(pasteAction("plain", newId)).toBe(NOTHING_TO_PASTE);
    expect(pasteAction(text ?? "", newId)).toEqual({ type: "paste", text, newId });
  });

  it("names the Start and End nodes that a paste skips, and many plain nodes copy whole", () => {
    const all = copyText(WORKFLOW, ["s", "a", "b"]);
    expect(skippedNote(WORKFLOW, all)).toBe("Skipped Start. A workflow has one of each.");
    expect(skippedNote(WORKFLOW, copyText(WORKFLOW, ["a", "b"]))).toBeNull();
    expect(skippedNote(WORKFLOW, "not json")).toBeNull();
    let ids = 0;
    const newId = () => `c${++ids}`;
    const action = pasteAction(all, newId);
    expect(typeof action === "string").toBe(false);
    const state = reduce(initialState(WORKFLOW, 1, NO_LOOKUP, 1), {
      type: "paste",
      text: all,
      newId,
    });
    expect(state.workflow.nodes.map((node) => node.id)).toEqual(["s", "a", "b", "c1", "c2"]);
  });
});
