import { describe, expect, it } from "vitest";
import {
  changedTuning,
  functionAdvancedSummary,
  startingSettings,
  tuningProperties,
} from "./function-logic";

const SCHEMA = {
  properties: {
    language: { type: "string", default: "en" },
    screens: { type: "integer", default: 4 },
  },
};

describe("function tuning settings", () => {
  it("hides the settings that the wires decide", () => {
    expect(Object.keys(tuningProperties("youtube_transcript", SCHEMA))).toEqual([
      "language",
      "screens",
    ]);
    expect(tuningProperties("make_list", SCHEMA)).toEqual({});
    expect(tuningProperties("convert_type", SCHEMA)).toEqual({});
    expect(tuningProperties("code:inline", SCHEMA)).toEqual({});
  });

  it("names the settings that differ from their default in the summary", () => {
    const same = { language: "en", screens: 4 };
    expect(changedTuning("x", SCHEMA, same)).toEqual([]);
    expect(changedTuning("x", SCHEMA, { ...same, language: "fr" })).toEqual(["language"]);
    expect(functionAdvancedSummary([], 2)).toBe("Defaults");
    expect(functionAdvancedSummary(["language"], 2)).toBe("language changed");
    expect(functionAdvancedSummary([], 0)).toBe("No settings");
  });

  it("starts a wire-derived item with no settings and other items with their examples", () => {
    const example = { count: 2 };
    expect(startingSettings("make_list", example)).toEqual({});
    expect(startingSettings("embed", example)).toEqual(example);
    expect(startingSettings("convert_type", example)).toEqual({});
  });
});
