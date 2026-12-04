import { describe, expect, it } from "vitest";
import { builtinSignature } from "./library";

describe("join_list signature", () => {
  it("takes a list of text and gives text, with or without a separator", () => {
    for (const settings of [{}, { separator: ", " }]) {
      const found = builtinSignature("join_list", settings);
      expect(found?.problems).toEqual([]);
      expect(found?.inputs.map((port) => [port.name, port.type])).toEqual([
        ["items", { kind: "list", item: { kind: "text" } }],
      ]);
      expect(found?.outputs.map((port) => [port.name, port.type])).toEqual([
        ["text", { kind: "text" }],
      ]);
    }
  });

  it("refuses a separator that is not text and an unknown setting", () => {
    expect(builtinSignature("join_list", { separator: 3 })?.problems.length).toBe(1);
    expect(builtinSignature("join_list", { glue: "," })?.problems.length).toBe(1);
  });
});
