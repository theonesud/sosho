import { expect, it } from "vitest";
import { agentNode, endNode, makeWorkflow, startNode } from "../model/test-support";
import { addableTypes } from "./addable";

it("hides Start and End once the workflow has one of each", () => {
  const empty = addableTypes(makeWorkflow([agentNode("a", "x")]));
  expect(empty).toContain("start");
  expect(empty).toContain("end");
  const full = addableTypes(
    makeWorkflow([startNode("s", []), endNode("e", []), agentNode("a", "x")]),
  );
  expect(full).not.toContain("start");
  expect(full).not.toContain("end");
  expect(full).toContain("agent");
  const onlyStart = addableTypes(makeWorkflow([startNode("s", [])]));
  expect(onlyStart).not.toContain("start");
  expect(onlyStart).toContain("end");
});
