import { describe, expect, it } from "vitest";
import type { WorkflowSummary } from "../../model/schema/workflow";
import { freshWorkflows, subWorkflowChoices } from "./sub-workflow-choices";

function summary(id: string, name: string, latest: number | null): WorkflowSummary {
  return { id, name, latest_version: latest } as WorkflowSummary;
}

describe("sub-workflow picker", () => {
  it("prefers the fetched list, then hides itself and unsaved workflows", () => {
    const loaded = [summary("a", "Old name", 1)];
    expect(freshWorkflows(loaded, null)).toBe(loaded);
    const fetched = [
      summary("a", "New name", 2),
      summary("me", "Me", 1),
      summary("b", "Fresh", 1),
      summary("c", "Empty", null),
    ];
    const fresh = freshWorkflows(loaded, fetched);
    expect(subWorkflowChoices(fresh, "me").map((entry) => [entry.id, entry.name])).toEqual([
      ["a", "New name"],
      ["b", "Fresh"],
    ]);
  });
});
