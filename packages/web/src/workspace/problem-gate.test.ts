import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { catalog as catalogSchema, type Node, type WorkflowDraft } from "../api/schema";
import { mergeProblems, workflowProblems } from "../form/node-problems";
import {
  FIELD_PROBLEM_MESSAGE,
  liveBlockText,
  NO_PROBLEMS,
  setProblem,
} from "../state/field-problems";
import { problemGate } from "./problem-gate";

const raw: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "../api/fixtures/catalog.json"), "utf8"),
);
const catalog = catalogSchema.parse(raw);

const llm = (id: string, prompt: string, name?: string): Node => ({
  id,
  kind: "llm",
  role: "chat",
  prompt,
  ...(name === undefined ? {} : { name }),
});

const flow = (...nodes: Node[]): WorkflowDraft => ({
  name: "demo",
  nodes: [{ id: "t", kind: "trigger" }, ...nodes],
  edges: [],
  entry: "t",
});

describe("required field problems of every node", () => {
  it("finds an empty prompt on a node whose card is closed", () => {
    const found = workflowProblems(flow(llm("a", ""), llm("b", "Say hi")), catalog);
    expect([...found.keys()]).toEqual(["a"]);
    expect(found.get("a")?.get("prompt")).toBe("Enter text.");
  });

  it("finds nothing without a catalog or when every field is filled", () => {
    expect(workflowProblems(flow(llm("a", "")), null)).toBe(NO_PROBLEMS);
    expect(workflowProblems(flow(llm("a", "Say hi")), catalog)).toBe(NO_PROBLEMS);
  });

  it("finds the missing cron of a schedule trigger", () => {
    const trigger: Node = { id: "t", kind: "trigger", mode: "cron", cron: "" };
    const found = workflowProblems({ ...flow(), nodes: [trigger] }, catalog);
    expect([...found]).toEqual([["t", new Map([["trigger.cron", "Enter a cron expression."]])]]);
  });
});

describe("problem cache", () => {
  it("gives each catalog its own result for the same node object", () => {
    const relaxed = {
      ...catalog,
      kinds: catalog.kinds.map((item) =>
        item.kind === "llm" ? { ...item, json_schema: { type: "object", properties: {} } } : item,
      ),
    };
    const workflow = flow(llm("a", ""));
    expect(workflowProblems(workflow, catalog).get("a")?.get("prompt")).toBe("Enter text.");
    expect(workflowProblems(workflow, relaxed)).toBe(NO_PROBLEMS);
    expect(workflowProblems(workflow, catalog).get("a")?.get("prompt")).toBe("Enter text.");
  });
});

describe("live block text", () => {
  it("clears a stored block message when nothing blocks now", () => {
    expect(liveBlockText(FIELD_PROBLEM_MESSAGE, null)).toBeNull();
  });

  it("keeps a stored message that is not a block message and passes null through", () => {
    expect(liveBlockText("Save failed.", null)).toBe("Save failed.");
    expect(liveBlockText("Save failed.", FIELD_PROBLEM_MESSAGE)).toBe("Save failed.");
    expect(liveBlockText(null, FIELD_PROBLEM_MESSAGE)).toBeNull();
  });
});

describe("problem gate", () => {
  it("blocks and names the node by its display name", () => {
    const gate = problemGate(flow(llm("a", "", "Write intro")), NO_PROBLEMS, catalog);
    expect(gate.blocked).toBe("Fix the invalid field in Write intro before you save or run.");
    expect(gate.firstNodeId).toBe("a");
  });

  it("does not block a clean workflow", () => {
    const gate = problemGate(flow(llm("a", "Say hi")), NO_PROBLEMS, catalog);
    expect(gate.blocked).toBeNull();
    expect(gate.firstNodeId).toBeNull();
  });

  it("keeps a control problem on a node that has no schema problem", () => {
    const local = setProblem(NO_PROBLEMS, "a", "args#json", "Enter valid JSON.");
    const gate = problemGate(flow(llm("a", "Say hi")), local, catalog);
    expect([...gate.problems]).toEqual([["a", new Map([["args#json", "Enter valid JSON."]])]]);
    expect(gate.blocked).toBe("Fix the invalid field in Untitled LLM node before you save or run.");
  });

  it("does not count the same message twice for one node", () => {
    const local = setProblem(NO_PROBLEMS, "a", "prompt", "Enter text.");
    const computed = workflowProblems(flow(llm("a", "")), catalog);
    const merged = mergeProblems(local, computed);
    expect([...merged]).toEqual([["a", new Map([["prompt", "Enter text."]])]]);
  });

  it("names the nodes that are blocked now and targets the first of them", () => {
    const first = problemGate(
      flow(llm("a", "", "Alpha"), llm("b", "", "Beta")),
      NO_PROBLEMS,
      catalog,
    );
    expect(first.blocked).toBe("Fix the invalid field in Alpha, Beta before you save or run.");
    expect(first.firstNodeId).toBe("a");
    const fixed = problemGate(
      flow(llm("a", "Say hi", "Alpha"), llm("b", "", "Beta")),
      NO_PROBLEMS,
      catalog,
    );
    expect(fixed.blocked).toBe("Fix the invalid field in Beta before you save or run.");
    expect(fixed.firstNodeId).toBe("b");
    expect(liveBlockText(FIELD_PROBLEM_MESSAGE, fixed.blocked)).toBe(fixed.blocked);
  });

  it("caps the node names in the message", () => {
    const nodes = ["a", "b", "c", "d", "e"].map((id) => llm(id, "", id.toUpperCase()));
    const gate = problemGate(flow(...nodes), NO_PROBLEMS, catalog);
    expect(gate.blocked).toBe(
      "Fix the invalid field in A, B, C and 2 more before you save or run.",
    );
  });
});
