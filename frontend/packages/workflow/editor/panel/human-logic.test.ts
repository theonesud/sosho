import { describe, expect, it } from "vitest";
import type { HumanQuestion, Port, Wire } from "../../model/schema/workflow";
import { freshQuestion, questionNameTaken, reviewRows, unwiredInputs } from "./human-logic";

const port = (name: string): Port => ({ name, type: { kind: "text" }, default: null });
const wire = (to: string, from: string): Wire => ({
  from_node: "start",
  from_port: from,
  to_node: "ask",
  to_port: to,
});

describe("data to review", () => {
  const inputs = [port("topic"), port("tone")];
  const wires = [wire("topic", "topic"), { ...wire("topic", "x"), to_node: "other" }];

  it("lists the wired inputs with their wires and leaves the others for typed values", () => {
    expect(reviewRows("ask", inputs, wires).map((row) => row.port.name)).toEqual(["topic"]);
    expect(unwiredInputs("ask", inputs, wires).map((p) => p.name)).toEqual(["tone"]);
    expect(reviewRows("none", inputs, wires)).toEqual([]);
  });
});

describe("extra questions", () => {
  const questions: HumanQuestion[] = [{ name: "question1", type: { kind: "text" } }];

  it("picks a name that no question and no input uses", () => {
    expect(freshQuestion(questions, [port("question2")]).name).toBe("question3");
    expect(freshQuestion([], []).name).toBe("question1");
  });

  it("refuses a name that an input or another question already has", () => {
    const inputs = [port("topic")];
    expect(questionNameTaken(questions, inputs, 0, "topic")).toBe(true);
    expect(questionNameTaken(questions, inputs, 0, "question1")).toBe(false);
    expect(questionNameTaken(questions, inputs, 1, "question1")).toBe(true);
  });
});
