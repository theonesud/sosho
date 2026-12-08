import { describe, expect, it } from "vitest";
import type { Port, ValueSource } from "../../model/schema/workflow";
import { agentAdvancedSummary, insertAtCursor, missingNames, wiredNames } from "./agent-logic";

const port = (name: string): Port => ({ name, type: { kind: "text" }, default: null });

describe("insertAtCursor", () => {
  it("puts the name in braces at the cursor and moves the cursor after it", () => {
    expect(insertAtCursor("Summarize ", 10, 10, "report")).toEqual({
      text: "Summarize {report}",
      cursor: 18,
    });
    expect(insertAtCursor("ab", 1, 1, "x")).toEqual({ text: "a{x}b", cursor: 4 });
  });

  it("replaces the selected text and clamps a cursor past the end", () => {
    expect(insertAtCursor("Say hello now", 4, 9, "word")).toEqual({
      text: "Say {word} now",
      cursor: 10,
    });
    expect(insertAtCursor("hi", 99, 99, "a")).toEqual({ text: "hi{a}", cursor: 5 });
    expect(insertAtCursor("", 0, 0, "a").text).toBe("{a}");
  });
});

describe("input names by state", () => {
  const inputs = [port("research"), port("topic"), port("tone"), port("limit")];
  const sources: Record<string, ValueSource> = {
    research: "wired",
    topic: "missing",
    tone: "typed",
    limit: "missing",
  };

  it("lists the wired names for the Insert row", () => {
    expect(wiredNames(inputs, sources)).toEqual(["research"]);
  });

  it("lists the placeholders that have no wire and no value", () => {
    expect(missingNames(inputs, sources)).toEqual(["topic", "limit"]);
    expect(missingNames(inputs, {})).toEqual([]);
  });
});

describe("agentAdvancedSummary", () => {
  it("names what is set", () => {
    expect(agentAdvancedSummary({ system_prompt: "", tools: [] })).toBe("Nothing set");
    expect(agentAdvancedSummary({ system_prompt: "  ", tools: [] })).toBe("Nothing set");
    expect(agentAdvancedSummary({ system_prompt: "Be brief.", tools: ["a", "b"] })).toBe(
      "System prompt set, 2 tools",
    );
    expect(agentAdvancedSummary({ system_prompt: "", tools: ["a"] })).toBe("1 tool");
  });
});
