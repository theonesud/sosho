import { describe, expect, it } from "vitest";
import { buildFixFirst } from "./fix-first";

const GROUPS = [
  { key: "a", title: "A", tone: "warning" },
  { key: "b", title: "B", tone: "danger" },
  { key: "c", title: "C", tone: "warning" },
  { key: "d", title: "D", tone: "danger" },
] as const;

describe("buildFixFirst", () => {
  it("sorts by severity, then count, and folds empty groups", () => {
    const list = buildFixFirst(GROUPS, { a: 2, b: 1, c: 5, d: 0 });
    expect(list.rows.map((row) => row.key)).toEqual(["b", "c", "a"]);
    expect(list.rows.map((row) => row.count)).toEqual([1, 5, 2]);
    expect(list.emptyTitles).toEqual(["D"]);
  });

  it("keeps the input order for equal severity and count", () => {
    const list = buildFixFirst(GROUPS, { a: 3, b: 3, c: 3, d: 3 });
    expect(list.rows.map((row) => row.key)).toEqual(["b", "d", "a", "c"]);
    expect(list.emptyTitles).toEqual([]);
  });

  it("folds every group when nothing is found", () => {
    const list = buildFixFirst(GROUPS, { a: 0, b: 0, c: 0, d: 0 });
    expect(list.rows).toEqual([]);
    expect(list.emptyTitles).toEqual(["A", "B", "C", "D"]);
  });
});
