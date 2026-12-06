import { describe, expect, it } from "vitest";
import { boxAdditive, clickMode, mergeSelection } from "./select-mode";

const none = { shiftKey: false, ctrlKey: false, metaKey: false };

describe("selection modifiers", () => {
  it("maps click and box modifiers to a selection result", () => {
    expect(clickMode(none)).toBe("replace");
    expect(clickMode({ ...none, shiftKey: true })).toBe("add");
    expect(clickMode({ ...none, ctrlKey: true })).toBe("toggle");
    expect(clickMode({ ...none, metaKey: true, shiftKey: true })).toBe("toggle");
    expect(boxAdditive(none)).toBe(false);
    expect(boxAdditive({ ...none, shiftKey: true })).toBe(true);
    expect(boxAdditive({ ...none, ctrlKey: true })).toBe(true);
    expect(boxAdditive({ ...none, metaKey: true })).toBe(true);
    expect(mergeSelection(["a", "b"], ["c"], false)).toEqual(["c"]);
    expect(mergeSelection(["a", "b"], ["b", "c"], true)).toEqual(["a", "b", "c"]);
    expect(mergeSelection(["a"], [], false)).toEqual([]);
  });
});
