import { describe, expect, it } from "vitest";
import type { Port } from "../../model/schema/workflow";
import { defaultText, freshName } from "./start-inputs";

const text = (name: string, value: Port["default"]): Port => ({
  name,
  type: { kind: "text" },
  default: value,
});

describe("start inputs", () => {
  it("picks the first free input name", () => {
    expect(freshName([])).toBe("input1");
    expect(freshName([text("input1", null), text("input3", null)])).toBe("input2");
  });

  it("shows a short default and nothing when there is no default", () => {
    expect(defaultText(text("a", null))).toBeNull();
    expect(defaultText(text("a", "dawn"))).toBe("dawn");
    expect(defaultText({ ...text("a", 5), type: { kind: "number" } })).toBe("5");
    expect(defaultText(text("a", "one\ntwo"))).toBe("one two");
    expect(defaultText(text("a", "x".repeat(40)))).toBe(`${"x".repeat(23)}…`);
  });
});
