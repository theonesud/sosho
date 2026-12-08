import { describe, expect, it } from "vitest";
import { decideName, nameKey } from "./inline-name";

describe("inline name decisions", () => {
  it("keeps the name when the draft is empty or unchanged", () => {
    expect(decideName("   ", "Research")).toEqual({ kind: "keep" });
    expect(decideName("Research", "Research")).toEqual({ kind: "keep" });
    expect(decideName(" Research ", "Research")).toEqual({ kind: "keep" });
  });

  it("commits the trimmed draft when it differs", () => {
    expect(decideName("  Review report ", "Research")).toEqual({
      kind: "commit",
      name: "Review report",
    });
  });

  it("maps Enter to commit and Escape to cancel", () => {
    expect(nameKey("Enter")).toBe("commit");
    expect(nameKey("Escape")).toBe("cancel");
    expect(nameKey("a")).toBeNull();
  });
});
