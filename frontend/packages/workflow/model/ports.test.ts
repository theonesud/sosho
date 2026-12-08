import { describe, expect, it } from "vitest";
import { KINDS, NODE_TYPES } from "./kinds";
import { draftOf, withPorts } from "./ports";
import { agentNode, endNode, makeWorkflow, port, startNode } from "./test-support";

describe("ports from the check", () => {
  it("fills the ports of each node from the derived map and gives none to an unknown node", () => {
    const plain = makeWorkflow([startNode("s", []), agentNode("a", "")]);
    const found = withPorts(plain, { a: { inputs: [port("x")], outputs: [port("answer")] } });
    expect(found.nodes[0]).toMatchObject({ id: "s", inputs: [], outputs: [] });
    expect(found.nodes[1]?.inputs.map((p) => p.name)).toEqual(["x"]);
  });

  it("sends a draft without node ports and with schema 2", () => {
    const sent = draftOf(makeWorkflow([startNode("s", [port("t")]), endNode("e", [])]));
    expect(sent.schema).toBe(2);
    for (const node of sent.nodes) {
      expect("inputs" in node).toBe(false);
      expect("outputs" in node).toBe(false);
    }
    expect(JSON.stringify(sent)).not.toContain("required");
  });

  it("holds one registry entry for each node type", () => {
    expect(Object.keys(KINDS).sort()).toEqual([...NODE_TYPES].sort());
    expect(KINDS.start.canRerun).toBe(false);
    expect(KINDS.human.lead).toEqual({ status: "waiting", kind: "ask" });
    expect(KINDS.agent.lead).toEqual({ status: "running", kind: "live" });
  });
});
