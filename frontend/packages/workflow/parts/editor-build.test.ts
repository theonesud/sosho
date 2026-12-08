import { describe, expect, it } from "vitest";
import { dotNear, dropTarget } from "../../../shell/canvas/anchors";
import { nodesInBox } from "../../../shell/canvas/box-select";
import { KINDS, NODE_TYPES } from "../model/kinds";
import { agentNode, endNode, makeNode, makeWorkflow, port, startNode } from "../model/test-support";
import { newNode, seedWorkflow } from "../model/workflow-ops";
import { dotPoint, layoutGraph, NODE_WIDTH, wireEnds } from "../scene/layout";
import { sceneOf } from "../scene/scene";
import { initialState, isDirty, reduce, selectedIds } from "./editor-state";

const DEFAULTS = {
  role: "main",
  functionItem: "make_list",
  functionSettings: { item_type: { kind: "text" }, count: 2 },
};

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
  return makeWorkflow(
    [end, start],
    [{ from_node: "s", from_port: "topic", to_node: "e", to_port: "out" }],
  );
}

function twoInputs() {
  const start = { ...startNode("s", [port("a")]), outputs: [port("a")] };
  const end = {
    ...endNode("e", [
      { name: "one", type: { kind: "text" } },
      { name: "two", type: { kind: "text" } },
    ]),
    inputs: [port("one"), port("two")],
  };
  return layoutGraph(makeWorkflow([start, end], []), new Map());
}

describe("J1 editor build", () => {
  it("seeds a workflow, builds all node types from the registry, and keeps typed values", () => {
    const seed = seedWorkflow("demo");
    expect(seed.nodes.map((n) => n.type)).toEqual(["start", "end"]);
    const types = ["start", "end", "agent", "function", "human", "workflow"] as const;
    const built = types.map((type, at) => newNode(type, seed, `n${at}`, DEFAULTS));
    expect(built.map((n) => n.type)).toEqual([...types]);
    expect(built[0]?.title).toBe("Start 2");
    expect(NODE_TYPES.filter((type) => KINDS[type].unique)).toEqual(["start", "end"]);
    expect(built.map((n) => KINDS[n.type].label)).toEqual(built.map((n) => n.title.split(" ")[0]));
    expect(makeNode({ id: "q", type: "human", settings: {} }).type).toBe("human");

    let state = initialState(
      makeWorkflow([startNode("s", [port("topic")]), endNode("e", []), agentNode("a", "")]),
      1,
    );
    state = reduce(state, {
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent"
          ? { ...node, settings: { ...node.settings, user_prompt: "Write in {tone}" } }
          : node,
    });
    expect(state.workflow.nodes[2]).toMatchObject({ settings: { user_prompt: "Write in {tone}" } });
    state = reduce(state, {
      type: "patch",
      nodeId: "a",
      change: (node) => ({ ...node, fixed: { tone: "calm" } }),
    });
    expect(state.workflow.nodes[2]?.fixed).toEqual({ tone: "calm" });
    state = reduce(state, {
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent" ? { ...node, settings: { ...node.settings, user_prompt: "" } } : node,
    });
    expect(state.workflow.nodes[2]?.fixed).toEqual({ tone: "calm" });
    expect(isDirty(state)).toBe(true);

    const at = { x: 120, y: 80 };
    const placed = reduce(state, {
      type: "add-node",
      node: newNode("human", state.workflow, "h", DEFAULTS),
      at,
    });
    expect(placed.positions.get("h")).toEqual(at);
    const unplaced = reduce(state, {
      type: "add-node",
      node: newNode("human", state.workflow, "h", DEFAULTS),
    });
    expect(unplaced.positions.has("h")).toBe(false);
  });

  it("lets a wire replace an older wire and a fixed value, and keeps a wire after a setting change", () => {
    let state = initialState(
      makeWorkflow([startNode("s", [port("topic")]), endNode("e", []), agentNode("a", "")]),
      1,
    );
    state = reduce(state, {
      type: "patch",
      nodeId: "a",
      change: (node) =>
        node.type === "agent"
          ? {
              ...node,
              settings: { ...node.settings, user_prompt: "{tone}" },
              fixed: { tone: "calm" },
            }
          : node,
    });
    state = reduce(state, {
      type: "wire",
      wire: { from_node: "s", from_port: "topic", to_node: "a", to_port: "tone" },
    });
    expect(state.workflow.nodes[2]?.fixed).toEqual({});
    expect(state.workflow.wires).toHaveLength(1);
    state = reduce(state, {
      type: "wire",
      wire: { from_node: "a", from_port: "a", to_node: "a", to_port: "tone" },
    });
    expect(state.workflow.wires).toHaveLength(1);
    state = reduce(state, {
      type: "patch",
      nodeId: "s",
      change: (node) =>
        node.type === "start" ? { ...node, settings: { ...node.settings, inputs: [] } } : node,
    });
    expect(state.workflow.wires).toHaveLength(1);
  });

  it("lays out the graph, opens object fields, and marks a missing port as dangling", () => {
    const closed = layoutGraph(withPorts(), new Map());
    const source = closed.nodes.get("s")?.rect;
    const target = closed.nodes.get("e")?.rect;
    expect(source && target && target.y >= source.y + source.height).toBe(true);
    expect(source?.width).toBe(NODE_WIDTH);
    const open = layoutGraph(withPorts(), new Map([["s", new Set(["doc", "doc.meta"])]]));
    expect(open.nodes.get("s")?.outputs.map((row) => row.path)).toEqual([
      "topic",
      "doc",
      "doc.title",
      "doc.meta",
      "doc.meta.id",
    ]);
    expect(open.nodes.get("s")?.rect.width).toBe(closed.nodes.get("s")?.rect.width);
    expect(open.nodes.get("s")?.rect.width).toBe(NODE_WIDTH);
    const first = dotPoint(open, "s", "out", "doc.title");
    const second = dotPoint(open, "s", "out", "doc.meta.id");
    expect(first && second && second.x > first.x).toBe(true);

    const base = withPorts();
    const dangling = { from_node: "s", from_port: "doc.title", to_node: "e", to_port: "gone" };
    const wired = layoutGraph({ ...base, wires: [...base.wires, dangling] }, new Map());
    expect(wired.nodes.get("s")?.outputs.some((row) => row.path === "doc.title")).toBe(true);
    expect(wireEnds(wired, dangling)?.dangling).toBe(true);
    const good = { from_node: "s", from_port: "topic", to_node: "e", to_port: "out" };
    expect(wireEnds(wired, good)?.dangling).toBe(false);
    expect(wireEnds(wired, { ...good, from_node: "x" })).toBeNull();
    const again = layoutGraph(withPorts(), new Map());
    expect([...closed.nodes.entries()]).toEqual([...again.nodes.entries()]);
  });

  it("drops a wire on the nearest input dot and ignores output dots and far points", () => {
    const layout = twoInputs();
    const one = dotPoint(layout, "e", "in", "one");
    const two = dotPoint(layout, "e", "in", "two");
    const out = dotPoint(layout, "s", "out", "a");
    expect(one && two && out).toBeTruthy();
    if (!one || !two || !out) return;
    expect(dropTarget(sceneOf(layout), one)).toEqual({ node: "e", port: "one" });
    expect(dropTarget(sceneOf(layout), { x: two.x - 8, y: two.y + 4 })).toEqual({
      node: "e",
      port: "two",
    });
    expect(dropTarget(sceneOf(layout), out)).toBeNull();
    expect(dotNear(sceneOf(layout), "out", { x: out.x + 6, y: out.y - 5 })).toEqual({
      node: "s",
      port: "a",
    });
    expect(dropTarget(sceneOf(layout), { x: -500, y: -500 })).toBeNull();
  });

  it("selects nodes by a box in either direction and deletes the group with its wires", () => {
    const wire = { from_node: "s", from_port: "topic", to_node: "a", to_port: "topic" };
    const ported = makeWorkflow([
      startNode("s", [port("topic")]),
      agentNode("a", "Write {topic}"),
      endNode("e", []),
    ]);
    let state = initialState(ported, 1);
    const rect = layoutGraph(ported, new Map()).nodes.get("s")?.rect;
    expect(rect).toBeDefined();
    if (!rect) return;
    const inside = { x: rect.x + 5, y: rect.y + 5 };
    const corner = { x: rect.x + 20, y: rect.y + 20 };
    const layout = layoutGraph(ported, new Map());
    expect(nodesInBox(sceneOf(layout), inside, corner)).toEqual(["s"]);
    expect(nodesInBox(sceneOf(layout), corner, inside)).toEqual(["s"]);
    expect(nodesInBox(sceneOf(layout), { x: -900, y: -900 }, { x: -800, y: -800 })).toEqual([]);

    state = reduce(state, { type: "wire", wire });
    state = reduce(state, { type: "select-all" });
    expect(selectedIds(state.selection)).toEqual(["s", "a", "e"]);
    state = reduce(state, { type: "toggle-node", id: "e" });
    expect(state.selection).toEqual({ kind: "nodes", ids: ["s", "a"] });
    state = reduce(state, { type: "toggle-node", id: "a" });
    expect(state.selection).toEqual({ kind: "node", id: "s" });
    state = reduce(state, { type: "select-nodes", ids: ["s", "a"] });
    state = reduce(state, { type: "delete-selection" });
    expect(state.workflow.nodes.map((n) => n.id)).toEqual(["e"]);
    expect(state.workflow.wires).toEqual([]);
  });
});
