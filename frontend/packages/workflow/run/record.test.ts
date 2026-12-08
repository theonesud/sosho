import { describe, expect, it } from "vitest";
import { fillTemplate, humanOutcome, isLong, renderPrompt, triggerText } from "./record";

describe("run record", () => {
  it("renders the prompt as sent and appends unused inputs", () => {
    expect(renderPrompt("Research {topic} now", { topic: "bees" })).toBe("Research bees now");
    expect(renderPrompt("Research {topic}", { topic: "bees", extra: "x" })).toBe(
      "Research bees\n\nextra\nx",
    );
    expect(renderPrompt("Use {missing}", {})).toBe("Use {missing}");
  });

  it("fills the human message without adding unused inputs", () => {
    expect(fillTemplate("Check {note}.", { note: "hello world", extra: "x" })).toBe(
      "Check hello world.",
    );
  });

  it("names the trigger", () => {
    expect(triggerText({ kind: "manual" })).toBe("Manual");
  });

  it("tells answered, rejected, and waiting apart", () => {
    expect(humanOutcome("running", null, true)).toBe("waiting");
    expect(humanOutcome("done", "completed", false)).toBe("answered");
    expect(humanOutcome("stopped", "rejected", false)).toBe("rejected");
    expect(humanOutcome("not_run", null, false)).toBe("none");
  });

  it("marks long values for the focus view", () => {
    expect(isLong("short")).toBe(false);
    expect(isLong("a\nb\nc\nd\ne")).toBe(true);
    expect(isLong("x".repeat(200))).toBe(true);
  });
});
