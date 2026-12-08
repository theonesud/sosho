import { describe, expect, it } from "vitest";
import { ApiError } from "../../../shell/api/http";
import { agentNode, makeWorkflow, plain, startNode } from "../model/test-support";
import { initialState, isDirty, reduce } from "./editor-state";
import { renameFailure, shapedLike } from "./rename";

describe("rename a node", () => {
  it("replaces the draft as one undoable edit that keeps the shape of the draft", () => {
    const before = plain(makeWorkflow([startNode("s", []), agentNode("a", "Hi")]));
    const start = initialState({ schema: 5, ...before }, 1);
    const renamed = {
      ...before,
      nodes: before.nodes.map((node) => (node.id === "a" ? { ...node, title: "Deep dive" } : node)),
    };
    const next = reduce(start, { type: "replace", workflow: shapedLike(start.workflow, renamed) });
    expect(next.workflow.nodes[1]?.title).toBe("Deep dive");
    expect(Object.keys(next.workflow)).toEqual(["schema", "id", "nodes", "wires"]);
    expect(isDirty(next)).toBe(true);
    expect(next.past).toHaveLength(1);
    const undone = reduce(next, { type: "undo" });
    expect(undone.workflow).toBe(start.workflow);
    expect(isDirty(undone)).toBe(false);
    const same = reduce(start, { type: "replace", workflow: shapedLike(start.workflow, before) });
    expect(same).toBe(start);
    const unsaved = shapedLike(plain(makeWorkflow([])), renamed);
    expect("schema" in unsaved).toBe(false);
  });

  it("reads the first problem message of a refused name", () => {
    const refused = new ApiError(422, "workflow_invalid", "The node cannot get this name.", null, [
      { code: "duplicate_name", message: "Another node has the name x." },
    ]);
    expect(renameFailure(refused)).toBe("Another node has the name x.");
    expect(renameFailure(new Error("offline"))).toBe("offline");
    expect(renameFailure("odd")).toBe("The name was not saved.");
  });
});
