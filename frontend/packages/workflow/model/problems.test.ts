import { describe, expect, it } from "vitest";
import { fieldProblem, marksOf, nodeMarkId, portMarkId } from "./problems";
import type { Problem } from "./schema/workflow";
import { agentNode, endNode, makeWorkflow, startNode } from "./test-support";

const base: Problem = {
  code: "x",
  message: "",
  node: "writer",
  port: null,
  wire: null,
  field: null,
  severity: "error",
};

describe("fieldProblem", () => {
  const problems: Problem[] = [
    { ...base, message: "Needs a value.", field: ["settings", "user_prompt"], severity: "missing" },
    { ...base, message: "Bad text.", field: ["settings", "user_prompt"] },
    { ...base, message: "Other node.", node: "end", field: ["settings", "user_prompt"] },
  ];

  it("prefers an error over a missing value at the same field", () => {
    expect(fieldProblem(problems, "writer", ["settings", "user_prompt"])).toEqual({
      severity: "error",
      message: "Bad text.",
    });
  });

  it("returns the missing problem when it is the only one", () => {
    expect(fieldProblem(problems.slice(0, 1), "writer", ["settings"])).toEqual({
      severity: "missing",
      message: "Needs a value.",
    });
  });

  it("returns null when no problem sits at the field", () => {
    expect(fieldProblem(problems, "writer", ["settings", "role"])).toBeNull();
    expect(fieldProblem(problems, "reviewer", ["settings"])).toBeNull();
  });
});

describe("marksOf soft marks", () => {
  const flow = makeWorkflow([
    startNode("s", []),
    agentNode("writer", "Write {topic}"),
    endNode("e", []),
  ]);
  it("marks a port with only missing problems as soft", () => {
    const marks = marksOf(
      [{ ...base, port: "topic", message: "No value.", severity: "missing" }],
      flow,
    );
    expect(marks.soft.has(portMarkId("writer", "topic"))).toBe(true);
  });
  it("keeps a node with an error out of the soft set", () => {
    const marks = marksOf(
      [
        { ...base, message: "Soft.", severity: "missing" },
        { ...base, message: "Hard." },
      ],
      flow,
    );
    expect(marks.soft.has(nodeMarkId("writer"))).toBe(false);
    expect(marks.nodes.get("writer")).toEqual(["Soft.", "Hard."]);
  });
});
