import { describe, expect, it } from "vitest";
import { KINDS, NODE_TYPES } from "./kinds";
import { draftOf, sourceName, withPorts } from "./ports";
import { agentNode, endNode, makeWorkflow, plain, port, startNode } from "./test-support";

describe("ports from the check", () => {
  it("fills the ports of each node from the derived map and gives none to an unknown node", () => {
    const plain = makeWorkflow([startNode("s", []), agentNode("a", "")]);
    const found = withPorts(plain, { a: { inputs: [port("x")], outputs: [port("answer")] } });
    expect(found.nodes[0]).toMatchObject({ id: "s", inputs: [], outputs: [] });
    expect(found.nodes[1]?.inputs.map((p) => p.name)).toEqual(["x"]);
  });

  it("adds the input of a new wire to an open node until the check confirms it", () => {
    const flow = {
      ...makeWorkflow([startNode("s", [port("topic")]), agentNode("a", ""), endNode("e", [])]),
      wires: [
        { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" },
        { from_node: "a", from_port: "a", to_node: "e", to_port: "a" },
        { from_node: "a", from_port: "a", to_node: "e", to_port: "renamed" },
      ],
    };
    const derived = {
      s: { inputs: [], outputs: [port("topic")] },
      a: { inputs: [], outputs: [port("a")] },
      e: { inputs: [], outputs: [port("a")] },
    };
    const shown = withPorts(plain(flow), derived);
    expect(shown.nodes[1]?.inputs.map((p) => p.name)).toEqual(["topic"]);
    expect(shown.nodes[2]?.inputs.map((p) => p.name)).toEqual(["a", "renamed"]);
    expect(shown.nodes[2]?.outputs).toEqual([]);
    const confirmed = withPorts(plain(flow), {
      ...derived,
      a: { inputs: [port("topic")], outputs: [port("a")] },
    });
    expect(confirmed.nodes[1]?.inputs.map((p) => p.name)).toEqual(["topic"]);
    expect(sourceName("doc.meta.id")).toBe("id");
    expect(sourceName("topic")).toBe("topic");
  });

  it("sends a draft without node ports and with schema 4", () => {
    const sent = draftOf(makeWorkflow([startNode("s", [port("t")]), endNode("e", [])]));
    expect(sent.schema).toBe(4);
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
