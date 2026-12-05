import { describe, expect, it } from "vitest";
import { makeNote } from "./note";

describe("makeNote", () => {
  it("uses the info tone when no tone is given", () => {
    expect(makeNote("Copied 2 nodes.", undefined, 5)).toEqual({
      text: "Copied 2 nodes.",
      tone: "info",
      at: 5,
    });
  });

  it("keeps the danger tone for a failure note", () => {
    expect(makeNote("Copy failed.", "danger", 7).tone).toBe("danger");
  });
});
