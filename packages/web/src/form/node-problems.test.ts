import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { IssueList, parseJson } from "./controls";
import { fieldsFromSchema } from "./field-model";
import { clientProblems, placeProblems } from "./field-rules";
import { rejectedProblems } from "./node-rules";

describe("rejected node edits", () => {
  it("names the field and the expected type for a value the node schema refuses", () => {
    const wait = { id: "w", kind: "wait" };
    expect(rejectedProblems(wait).get("seconds")).toBe("Enter a number.");
    const tool = { id: "t", kind: "tool", tool: "x", args: [] };
    expect(rejectedProblems(tool).get("args")).toBe("Enter a JSON object.");
    expect(rejectedProblems({ id: "t", kind: "tool", tool: "x", args: {} })).toEqual(new Map());
  });
});

describe("server issues on a generic node", () => {
  const fields = fieldsFromSchema({
    properties: { seconds: { type: "number" }, system: { type: "string" } },
    required: ["seconds"],
    type: "object",
  });
  const issue = (message: string, field?: string) => ({
    code: "x",
    message,
    node: "n",
    severity: "error" as const,
    ...(field === undefined ? {} : { field }),
  });

  it("marks the field that an issue names and lists only the others", () => {
    const placed = placeProblems(
      fields,
      [issue("too small", "seconds"), issue("no field"), issue("hidden", "retry")],
      null,
    );
    expect(placed.problems.get("seconds")).toBe("too small");
    expect(placed.loose).toEqual(["no field", "hidden"]);
  });

  it("treats a null field as no field and keeps one message for one field", () => {
    const prompt = fieldsFromSchema({
      properties: { prompt: { type: "string" } },
      required: ["prompt"],
      type: "object",
    });
    const server = { ...issue("llm field prompt must not be empty"), code: "empty_field" };
    const placed = placeProblems(
      prompt,
      [
        { ...server, field: null },
        { ...server, field: "prompt" },
      ],
      null,
    );
    expect(placed.loose).toEqual(["llm field prompt must not be empty"]);
    expect([...placed.problems.keys()]).toEqual(["prompt"]);
    expect(clientProblems(prompt, { prompt: "" }).get("prompt")).toBe("Enter text.");
  });

  it("lets a rejected edit replace a server message on the same field", () => {
    const placed = placeProblems(fields, [issue("old", "seconds")], { id: "w", kind: "wait" });
    expect(placed.problems.get("seconds")).toBe("Enter a number.");
  });
});

describe("issue list tone", () => {
  it("marks warnings with the warning tone and a warning label", () => {
    const html = renderToStaticMarkup(
      createElement(IssueList, { tone: "warning", messages: ["retry repeats a side effect"] }),
    );
    expect(html).toContain('data-tone="warning"');
    expect(html).toContain("Validation warnings");
    expect(renderToStaticMarkup(createElement(IssueList, { messages: ["bad"] }))).toContain(
      "Validation issues",
    );
  });
});

describe("client problems", () => {
  const fields = fieldsFromSchema({
    $defs: {
      Retry: {
        properties: { max_attempts: { maximum: 10, minimum: 1, type: "integer" } },
        type: "object",
      },
    },
    properties: {
      seconds: { minimum: 1, type: "number" },
      name: { pattern: "^[a-z]+$", type: "string" },
      retry: { $ref: "#/$defs/Retry" },
      tags: { items: { type: "string" }, minItems: 2, type: "array" },
    },
    type: "object",
  });

  it("finds range, pattern, minItems and nested problems by field path", () => {
    const found = clientProblems(fields, {
      seconds: 0,
      name: "A1",
      retry: { max_attempts: 11 },
      tags: ["x"],
    });
    expect([...found.keys()].sort()).toEqual(["name", "retry.max_attempts", "seconds", "tags"]);
    expect(found.get("retry.max_attempts")).toBe("Must be at most 10.");
  });

  it("finds nothing for a clean draft", () => {
    const clean = { seconds: 2, name: "ok", retry: { max_attempts: 3 }, tags: ["a", "b"] };
    expect(clientProblems(fields, clean)).toEqual(new Map());
  });

  it("finds a human default action that is not a chosen action", () => {
    const human = fieldsFromSchema({
      properties: { default_action: { type: "string" } },
      type: "object",
    });
    const draft = { kind: "human", actions: ["approve"], default_action: "reject" };
    expect(clientProblems(human, draft).get("default_action")).toBe(
      "Choose one of the selected actions.",
    );
  });

  it("parses empty text as null and refuses broken json", () => {
    expect(parseJson("")).toBeNull();
    expect(parseJson('{"a": 1}')).toEqual({ a: 1 });
    expect(parseJson("{")).toBeUndefined();
  });
});
