import { describe, expect, it } from "vitest";
import { versionChoice, versionFromChoice, workflowAdvancedSummary } from "./workflow-logic";

describe("sub-workflow version choice", () => {
  it("maps null to the latest choice and back", () => {
    expect(versionChoice(null)).toBe("latest");
    expect(versionChoice(3)).toBe("3");
    expect(versionFromChoice("latest")).toBeNull();
    expect(versionFromChoice("3")).toBe(3);
  });

  it("says in the summary whether the node follows the latest version", () => {
    expect(workflowAdvancedSummary(null)).toBe("Follows the latest version");
    expect(workflowAdvancedSummary(2)).toBe("Pinned to v2");
  });
});
