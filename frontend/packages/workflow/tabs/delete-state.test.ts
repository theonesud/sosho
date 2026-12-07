import { describe, expect, it } from "vitest";
import {
  askDelete,
  CLOSED,
  cancelDelete,
  deleteView,
  finishDelete,
  startDelete,
} from "./delete-state";

const TARGET = { id: "a", name: "Alpha" };

describe("J16 delete dialog keeps its text while it closes", () => {
  it("shows the target through ask, delete, and the exit after success", () => {
    expect(deleteView(CLOSED)).toBeNull();
    const asking = askDelete(TARGET);
    expect(deleteView(asking)).toEqual({ name: "Alpha", error: null, pending: false });
    const deleting = startDelete(TARGET);
    expect(deleteView(deleting)).toEqual({ name: "Alpha", error: null, pending: true });
    const closed = finishDelete(TARGET, null);
    expect(closed.kind).toBe("closed");
    expect(deleteView(closed)).toEqual({ name: "Alpha", error: null, pending: true });
    expect(deleteView(askDelete({ id: "b", name: "Beta" }))?.name).toBe("Beta");
  });

  it("keeps the name and error after cancel, and the error after failure", () => {
    const failed = finishDelete(TARGET, "busy");
    expect(deleteView(failed)).toEqual({ name: "Alpha", error: "busy", pending: false });
    const cancelled = cancelDelete(failed);
    expect(cancelled.kind).toBe("closed");
    expect(deleteView(cancelled)).toEqual({ name: "Alpha", error: "busy", pending: false });
    expect(cancelDelete(CLOSED)).toBe(CLOSED);
  });
});
