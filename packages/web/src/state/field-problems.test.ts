import { describe, expect, it } from "vitest";
import type { Node, WorkflowDraft } from "../api/schema";
import { type EditorAction, initialState, reduce } from "./editor";
import {
  blockMessage,
  FIELD_PROBLEM_MESSAGE,
  hasProblems,
  keepNodes,
  liveBlockText,
  NO_PROBLEMS,
  setProblem,
} from "./field-problems";

const wait = (id: string): Node => ({ id, kind: "wait", seconds: 1 });
const base: WorkflowDraft = {
  name: "demo",
  nodes: [{ id: "t", kind: "trigger" }, wait("a"), wait("b")],
  edges: [],
  entry: "t",
};

const load = (): ReturnType<typeof initialState> =>
  reduce(initialState(), { type: "load", workflowId: "demo", baseline: base, baseVersion: 1 });

const report = (nodeId: string, path: string, message: string | null): EditorAction => ({
  type: "fieldProblem",
  nodeId,
  path,
  message,
});

describe("field problem model", () => {
  it("reports a problem per node and path and clears it again", () => {
    const one = setProblem(NO_PROBLEMS, "a", "seconds", "Must be at least 1.");
    const two = setProblem(one, "a", "id", "Another node uses this id.");
    expect(two.get("a")).toEqual(
      new Map([
        ["seconds", "Must be at least 1."],
        ["id", "Another node uses this id."],
      ]),
    );
    const cleared = setProblem(setProblem(two, "a", "seconds", null), "a", "id", null);
    expect(cleared).toBe(NO_PROBLEMS);
    expect(hasProblems(cleared)).toBe(false);
  });

  it("returns the same model when a report changes nothing", () => {
    const one = setProblem(NO_PROBLEMS, "a", "seconds", "bad");
    expect(setProblem(one, "a", "seconds", "bad")).toBe(one);
    expect(setProblem(one, "a", "other", null)).toBe(one);
    expect(setProblem(NO_PROBLEMS, "a", "seconds", null)).toBe(NO_PROBLEMS);
  });

  it("keeps only the problems of nodes that still exist", () => {
    const model = setProblem(setProblem(NO_PROBLEMS, "a", "x", "bad"), "b", "y", "bad");
    const kept = keepNodes(model, new Set(["b"]));
    expect([...kept.keys()]).toEqual(["b"]);
    expect(keepNodes(model, new Set(["a", "b"]))).toBe(model);
    expect(keepNodes(model, new Set())).toBe(NO_PROBLEMS);
  });
});

describe("save and run gate", () => {
  it("blocks while any node has a problem and opens when the last one clears", () => {
    expect(blockMessage(NO_PROBLEMS)).toBeNull();
    let state = reduce(load(), report("a", "seconds", "bad"));
    state = reduce(state, report("b", "id", "bad"));
    expect(blockMessage(state.problems)).toBe(FIELD_PROBLEM_MESSAGE);
    state = reduce(state, report("a", "seconds", null));
    expect(blockMessage(state.problems)).toBe(FIELD_PROBLEM_MESSAGE);
    state = reduce(state, report("b", "id", null));
    expect(blockMessage(state.problems)).toBeNull();
  });
});

describe("live block text", () => {
  it("shows the current block message for a stored block refusal", () => {
    const live = "Fix the invalid field in b before you save or run.";
    expect(liveBlockText(FIELD_PROBLEM_MESSAGE, live)).toBe(live);
    expect(liveBlockText(FIELD_PROBLEM_MESSAGE, null)).toBeNull();
    expect(liveBlockText("Request failed.", live)).toBe("Request failed.");
    expect(liveBlockText(null, live)).toBeNull();
  });
});

describe("field problems in the editor", () => {
  it("clears the problems of a node that the owner deletes", () => {
    const state = reduce(load(), report("a", "seconds", "bad"));
    const gone = reduce(reduce(state, { type: "selectNodes", ids: ["a"] }), {
      type: "deleteSelection",
    });
    expect(gone.workflow.nodes.map((node) => node.id)).toEqual(["t", "b"]);
    expect(hasProblems(gone.problems)).toBe(false);
  });

  it("keeps the problems of the other nodes when one node is deleted", () => {
    let state = reduce(load(), report("a", "seconds", "bad"));
    state = reduce(state, report("b", "seconds", "bad"));
    state = reduce(reduce(state, { type: "selectNodes", ids: ["a"] }), {
      type: "deleteSelection",
    });
    expect([...state.problems.keys()]).toEqual(["b"]);
  });

  it("clears all problems and counts a load when a reload replaces the draft", () => {
    const state = reduce(load(), report("a", "seconds", "bad"));
    const reloaded = reduce(state, {
      type: "load",
      workflowId: "demo",
      baseline: base,
      baseVersion: 2,
    });
    expect(hasProblems(reloaded.problems)).toBe(false);
    expect(reloaded.loads).toBe(state.loads + 1);
  });

  it("drops the problems of the old id when the owner renames a node", () => {
    const state = reduce(load(), report("a", "seconds", "bad"));
    const renamed = reduce(state, { type: "updateNode", id: "a", node: wait("c"), at: 1 });
    expect(renamed.problems.has("a")).toBe(false);
    expect(renamed.problems.has("c")).toBe(false);
    expect(hasProblems(renamed.problems)).toBe(false);
  });

  it("does not change the problems when a node is edited", () => {
    const state = reduce(load(), report("a", "seconds", "bad"));
    const edited = reduce(state, { type: "updateNode", id: "a", node: wait("a"), at: 1 });
    expect(edited.problems.get("a")?.get("seconds")).toBe("bad");
  });
});

describe("advanced panel state", () => {
  const open = (id: string): EditorAction => ({ type: "advanced", id, open: true });

  it("keeps a node panel open when the owner renames the node", () => {
    const state = reduce(load(), open("a"));
    const renamed = reduce(state, { type: "updateNode", id: "a", node: wait("c"), at: 1 });
    expect(renamed.advanced).toEqual(["c"]);
  });

  it("closes only on request and forgets a deleted node", () => {
    let state = reduce(reduce(load(), open("a")), open("b"));
    expect(state.advanced).toEqual(["a", "b"]);
    state = reduce(state, { type: "advanced", id: "a", open: false });
    expect(state.advanced).toEqual(["b"]);
    state = reduce(reduce(state, { type: "selectNodes", ids: ["b"] }), { type: "deleteSelection" });
    expect(state.advanced).toEqual([]);
  });
});

describe("advanced auto open record", () => {
  it("keeps the record through a close, follows a rename, and prunes a delete or a load", () => {
    let state = reduce(load(), { type: "autoOpened", id: "a" });
    state = reduce(state, { type: "autoOpened", id: "a" });
    expect(state.autoOpened).toEqual(["a"]);
    state = reduce(state, { type: "advanced", id: "a", open: false });
    expect(state.autoOpened).toEqual(["a"]);
    const gone = reduce(reduce(state, { type: "selectNodes", ids: ["a"] }), {
      type: "deleteSelection",
    });
    expect(gone.autoOpened).toEqual([]);
    expect(load().autoOpened).toEqual([]);
    expect(
      reduce(state, { type: "load", workflowId: "x", baseline: base, baseVersion: 1 }).autoOpened,
    ).toEqual([]);
  });
});
