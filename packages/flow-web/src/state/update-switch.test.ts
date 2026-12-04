import { describe, expect, it } from "vitest";
import type { NodeUpdate } from "../api/schema";
import { agentNode, flow, NO_LOOKUP, workflowNode } from "../test-support";
import { initialState, isDirty, reduce } from "./editor-state";
import { pendingUpdate, switchVersion } from "./workflow-ops";

const SIG = { inputs: [], outputs: [] };

function update(latest: number | null, available = true): NodeUpdate {
  return { workflow_id: "sub", version: 1, latest_version: latest, update_available: available };
}

describe("update available switch", () => {
  it("offers the newer version only for the same workflow and a lower node version", () => {
    const node = workflowNode("f", "sub", 1, SIG);
    expect(pendingUpdate(node, update(2))).toBe(2);
    expect(pendingUpdate(node, update(2, false))).toBeNull();
    expect(pendingUpdate(node, update(null))).toBeNull();
    expect(pendingUpdate(node, undefined)).toBeNull();
    expect(pendingUpdate(workflowNode("f", "other", 1, SIG), update(2))).toBeNull();
    expect(pendingUpdate(workflowNode("f", "sub", 2, SIG), update(2))).toBeNull();
  });

  it("switches the node as a local edit that the next save applies", () => {
    const start = initialState(flow([workflowNode("f", "sub", 1, SIG)]), 3, NO_LOOKUP);
    const next = reduce(start, {
      type: "patch",
      nodeId: "f",
      change: (node) => switchVersion(node, 2),
    });
    const node = next.workflow.nodes[0];
    expect(node?.type === "workflow" ? node.settings.version : null).toBe(2);
    expect(isDirty(next)).toBe(true);
    expect(next.baseVersion).toBe(3);
    expect(node && pendingUpdate(node, update(2))).toBeNull();
    const agent = agentNode("a", "x");
    expect(switchVersion(agent, 5)).toBe(agent);
  });
});
