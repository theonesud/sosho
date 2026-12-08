import { describe, expect, it } from "vitest";
import { advancedSummary } from "./advanced";
import { portStateLabel } from "./port-state";

describe("advancedSummary", () => {
  it("joins the shown parts on one line", () => {
    expect(advancedSummary(["2 skills", false, null, "latest version"])).toBe(
      "2 skills, latest version",
    );
  });

  it("names the defaults when no part is shown", () => {
    expect(advancedSummary([null, false, ""])).toBe("Defaults");
  });
});

describe("portStateLabel", () => {
  it("gives each input state its own text", () => {
    const labels = (["wired", "typed", "default", "missing"] as const).map(portStateLabel);
    expect(new Set(labels).size).toBe(4);
  });
});
