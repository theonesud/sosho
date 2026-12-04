import { describe, expect, it } from "vitest";
import type { Workflow } from "../api/schema";
import { flow, subWorkflow, workflowNode } from "../test-support";
import { missingRefs, subKey } from "./subs";

const SIG = { inputs: [], outputs: [] };

describe("missing sub-workflow references", () => {
  it("lists unloaded versions, descends into loaded ones, and skips an unset node", () => {
    const leaf = subWorkflow("leaf", ["a"], ["a"]);
    const mid: Workflow = {
      ...flow([workflowNode("n", "leaf", 2, SIG)]),
      id: "mid",
    };
    const root = flow([
      workflowNode("x", "mid", 1, SIG),
      workflowNode("blank", "", 0, SIG),
      workflowNode("y", "other", 3, SIG),
    ]);
    const none = () => undefined;
    expect(missingRefs(root, none).map((ref) => subKey(ref.workflowId, ref.version))).toEqual([
      "mid@1",
      "other@3",
    ]);
    const known = (id: string) => (id === "mid" ? mid : undefined);
    expect(missingRefs(root, known).map((ref) => subKey(ref.workflowId, ref.version))).toEqual([
      "leaf@2",
      "other@3",
    ]);
    const all = (id: string) => (id === "leaf" ? leaf : known(id));
    expect(missingRefs(root, all).map((ref) => ref.workflowId)).toEqual(["other"]);
  });
});
