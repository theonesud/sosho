import { describe, expect, it } from "vitest";
import { agentNode, endNode, flow, port, startNode } from "../test-support";
import { dotPoint, layoutGraph, NODE_WIDTH, wireEnds } from "./layout";

const OBJECT = {
  kind: "object",
  fields: [
    { name: "title", type: { kind: "text" } },
    { name: "meta", type: { kind: "object", fields: [{ name: "id", type: { kind: "number" } }] } },
  ],
} as const;

function withPorts() {
  const start = {
    ...startNode("s", [port("topic"), port("doc", OBJECT)]),
    outputs: [port("topic"), port("doc", OBJECT)],
  };
  const end = { ...endNode("e", [{ name: "out", type: { kind: "text" } }]), inputs: [port("out")] };
  return flow([end, start], [{ from_node: "s", from_port: "topic", to_node: "e", to_port: "out" }]);
}

describe("graph layout", () => {
  it("places a wire target to the right of its source without overlap", () => {
    const layout = layoutGraph(withPorts(), new Map());
    const source = layout.nodes.get("s")?.rect;
    const target = layout.nodes.get("e")?.rect;
    expect(source && target && target.x >= source.x + source.width).toBe(true);
    expect(source?.width).toBe(NODE_WIDTH);
  });

  it("grows a node for expanded object fields and keeps the dot rows in order", () => {
    const closed = layoutGraph(withPorts(), new Map());
    const open = layoutGraph(withPorts(), new Map([["s", new Set(["doc", "doc.meta"])]]));
    const rows = open.nodes.get("s")?.outputs.map((row) => row.path);
    expect(rows).toEqual(["topic", "doc", "doc.title", "doc.meta", "doc.meta.id"]);
    expect(
      (open.nodes.get("s")?.rect.height ?? 0) > (closed.nodes.get("s")?.rect.height ?? 0),
    ).toBe(true);
    const first = dotPoint(open, "s", "out", "doc.title");
    const second = dotPoint(open, "s", "out", "doc.meta.id");
    expect(first && second && second.y > first.y).toBe(true);
  });

  it("opens a path by itself when a wire starts at a field, and marks a missing port as dangling", () => {
    const base = withPorts();
    const wired = {
      ...base,
      wires: [
        ...base.wires,
        { from_node: "s", from_port: "doc.title", to_node: "e", to_port: "gone" },
      ],
    };
    const layout = layoutGraph(wired, new Map());
    expect(layout.nodes.get("s")?.outputs.some((row) => row.path === "doc.title")).toBe(true);
    const ends = wireEnds(layout, {
      from_node: "s",
      from_port: "doc.title",
      to_node: "e",
      to_port: "gone",
    });
    expect(ends?.dangling).toBe(true);
    expect(
      wireEnds(layout, { from_node: "s", from_port: "topic", to_node: "e", to_port: "out" })
        ?.dangling,
    ).toBe(false);
    expect(
      wireEnds(layout, { from_node: "x", from_port: "a", to_node: "e", to_port: "out" }),
    ).toBeNull();
  });

  it("is stable for the same input", () => {
    const a = layoutGraph(withPorts(), new Map());
    const b = layoutGraph(withPorts(), new Map());
    expect([...a.nodes.entries()]).toEqual([...b.nodes.entries()]);
    expect(agentNode("a", "x").type).toBe("agent");
  });
});
