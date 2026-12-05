import { describe, expect, it, vi } from "vitest";
import { submitRename } from "./inline-rename";

describe("submitRename", () => {
  it("ignores a submit while one is pending", async () => {
    const onRename = vi.fn();
    expect(await submitRename("new", "old", true, onRename)).toEqual({ kind: "busy" });
    expect(onRename).not.toHaveBeenCalled();
  });

  it("cancels for an empty or unchanged name without a call", async () => {
    const onRename = vi.fn();
    expect(await submitRename("  ", "old", false, onRename)).toEqual({ kind: "cancel" });
    expect(await submitRename(" old ", "old", false, onRename)).toEqual({ kind: "cancel" });
    expect(onRename).not.toHaveBeenCalled();
  });

  it("saves the trimmed name", async () => {
    const onRename = vi.fn().mockResolvedValue(null);
    expect(await submitRename(" new ", "old", false, onRename)).toEqual({ kind: "saved" });
    expect(onRename).toHaveBeenCalledWith("new");
  });

  it("reports the failure text", async () => {
    const onRename = vi.fn().mockResolvedValue("name taken");
    expect(await submitRename("new", "old", false, onRename)).toEqual({
      kind: "failed",
      message: "name taken",
    });
  });
});
