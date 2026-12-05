import { describe, expect, it } from "vitest";
import type { Workflow } from "../api/schema";
import { signatureOfWorkflow } from "../editor/use-signatures";
import { flow, subWorkflow, workflowNode } from "../test-support";
import { dotPoint, type GraphLayout, layoutGraph, NODE_WIDTH, type Rect, wireEnds } from "./layout";

const INNER = subWorkflow("inner", ["topic"], ["topic"]);

function middle(): Workflow {
  const frame = workflowNode("deep", "inner", 1, signatureOfWorkflow(INNER));
  const base = subWorkflow("middle", ["topic"], ["topic"]);
  const nodes = [base.nodes[0], frame, base.nodes[1]].flatMap((node) => (node ? [node] : []));
  const wires = [
    { from_node: "start", from_port: "topic", to_node: "deep", to_port: "topic" },
    { from_node: "deep", from_port: "topic", to_node: "end", to_port: "topic" },
  ];
  return { id: "middle", nodes, wires };
}

function root(): Workflow {
  const frame = workflowNode("f", "middle", 1, signatureOfWorkflow(middle()));
  const base = subWorkflow("root", ["topic"], ["topic"]);
  const nodes = [base.nodes[0], frame, base.nodes[1]].flatMap((node) => (node ? [node] : []));
  const wires = [
    { from_node: "start", from_port: "topic", to_node: "f", to_port: "topic" },
    { from_node: "f", from_port: "topic", to_node: "end", to_port: "topic" },
  ];
  return { id: "root", nodes, wires };
}

const KNOWN: Readonly<Record<string, Workflow>> = { "inner@1": INNER, "middle@1": middle() };
const resolve = (id: string, version: number) => KNOWN[`${id}@${version}`];

function laid(collapsed: readonly string[] = []): GraphLayout {
  return layoutGraph(root(), new Map(), { frames: { resolve, collapsed: new Set(collapsed) } });
}

function apart(a: Rect, b: Rect): boolean {
  return (
    a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y
  );
}

function inside(inner: Rect, outer: Rect): boolean {
  return (
    inner.x >= outer.x &&
    inner.y >= outer.y &&
    inner.x + inner.width <= outer.x + outer.width &&
    inner.y + inner.height <= outer.y + outer.height
  );
}

function rect(layout: GraphLayout, path: string): Rect {
  const found = layout.nodes.get(path)?.rect;
  if (!found) throw new Error(`no layout for ${path}`);
  return found;
}

describe("compound frame layout", () => {
  it("puts every inner node inside its frame, two levels deep, with no overlap in any scope", () => {
    const layout = laid();
    expect([...layout.nodes.keys()].sort()).toEqual(
      ["start", "f", "end", "f/start", "f/deep", "f/end", "f/deep/start", "f/deep/end"].sort(),
    );
    for (const [path, node] of layout.nodes) {
      for (const [other, next] of layout.nodes) {
        const ancestor = other.startsWith(`${path}/`) || path.startsWith(`${other}/`);
        if (path < other && !ancestor)
          expect(apart(node.rect, next.rect), `${path} ${other}`).toBe(true);
      }
    }
    expect(inside(rect(layout, "f/deep"), rect(layout, "f"))).toBe(true);
    expect(inside(rect(layout, "f/deep/start"), rect(layout, "f/deep"))).toBe(true);
    expect(inside(rect(layout, "f/deep/end"), rect(layout, "f"))).toBe(true);
    expect(rect(layout, "f/deep/start").x).toBeGreaterThan(
      rect(layout, "f").x + (layout.nodes.get("f")?.frame?.inCol ?? 0),
    );
    expect(layout.nodes.get("f/deep")?.depth).toBe(1);
    expect(layout.nodes.get("f/deep/start")?.depth).toBe(2);
    expect(layout.scopes.map((scope) => scope.prefix)).toEqual(["", "f/", "f/deep/"]);
  });

  it("lists a frame before its inner nodes so that inner nodes paint above it", () => {
    const paths = laid().order.map((place) => place.path);
    expect(paths.indexOf("f")).toBeLessThan(paths.indexOf("f/start"));
    expect(paths.indexOf("f/deep")).toBeLessThan(paths.indexOf("f/deep/start"));
    expect(paths.indexOf("f/deep/end")).toBeLessThan(paths.indexOf("end"));
  });

  it("maps frame inputs and outputs to dots on the left and right frame edges", () => {
    const layout = laid();
    const frame = layout.nodes.get("f");
    expect(frame?.inputs.map((row) => row.name)).toEqual(["topic"]);
    expect(frame?.outputs.map((row) => row.name)).toEqual(["topic"]);
    const left = dotPoint(layout, "f", "in", "topic");
    const right = dotPoint(layout, "f", "out", "topic");
    const box = rect(layout, "f");
    expect(left?.x).toBe(box.x);
    expect(right?.x).toBe(box.x + box.width);
    const outer = wireEnds(layout, {
      from_node: "start",
      from_port: "topic",
      to_node: "f",
      to_port: "topic",
    });
    expect(outer?.dangling).toBe(false);
    expect(outer?.to).toEqual(left);
    const inner = wireEnds(
      layout,
      { from_node: "start", from_port: "topic", to_node: "deep", to_port: "topic" },
      "f/",
    );
    expect(inner?.dangling).toBe(false);
    expect(inner?.from.x).toBeGreaterThan(box.x);
  });

  it("collapses a frame to a compact node and lays out again without inner nodes", () => {
    const open = laid();
    const closed = laid(["f"]);
    expect(rect(closed, "f").width).toBe(NODE_WIDTH);
    expect(rect(closed, "f").height).toBeLessThan(rect(open, "f").height);
    expect(closed.nodes.get("f")?.frame?.expanded).toBe(false);
    expect([...closed.nodes.keys()].some((path) => path.startsWith("f/"))).toBe(false);
    expect(closed.scopes).toHaveLength(1);
    const inside2 = laid(["f/deep"]);
    expect(inside2.nodes.has("f/deep/start")).toBe(false);
    expect(inside2.nodes.has("f/start")).toBe(true);
  });

  it("draws a plain node when the sub-workflow is missing and stops a self-containing cycle", () => {
    const plain = layoutGraph(root(), new Map(), {
      frames: { resolve: () => undefined, collapsed: new Set() },
    });
    expect(plain.nodes.get("f")?.frame).toBeNull();
    const loop = flow([workflowNode("self", "loop", 1, { inputs: [], outputs: [] })]);
    const cyclic = layoutGraph(loop, new Map(), {
      frames: { resolve: () => loop, collapsed: new Set() },
    });
    expect(cyclic.nodes.get("self")?.frame?.expanded).toBe(true);
    expect(cyclic.nodes.get("self/self")?.frame?.problem?.kind).toBe("cycle");
    expect(cyclic.nodes.has("self/self/self")).toBe(false);
  });

  it("draws a frame with a message when the load failed and a cycle message for a cycle", () => {
    const failed = layoutGraph(root(), new Map(), {
      frames: {
        resolve: () => undefined,
        collapsed: new Set(["f"]),
        failures: new Map([["middle@1", "Version 1 was not found."]]),
      },
    });
    const frame = failed.nodes.get("f");
    expect(frame?.frame?.expanded).toBe(true);
    expect(frame?.frame?.problem?.kind).toBe("load");
    expect(frame?.frame?.problem?.title).toBe("This workflow version could not be loaded");
    expect(frame?.frame?.problem?.reason).toContain("Version 1 was not found.");
    expect(frame?.rect.width).toBeGreaterThan(NODE_WIDTH);
    const loading = layoutGraph(root(), new Map(), {
      frames: { resolve: () => undefined, collapsed: new Set(), failures: new Map() },
    });
    expect(loading.nodes.get("f")?.frame).toBeNull();
    const loop = flow([workflowNode("self", "loop", 1, { inputs: [], outputs: [] })]);
    const cyclic = layoutGraph(loop, new Map(), {
      frames: { resolve: () => loop, collapsed: new Set() },
    });
    const message = cyclic.nodes.get("self/self")?.frame?.problem;
    expect(message?.title).toBe("This workflow contains itself");
    expect(message?.reason).toContain("loop@1");
  });

  it("makes the frame port columns wide enough for long names and types", () => {
    const long = subWorkflow("long", ["a_very_long_port_name_here"], ["another_long_output_name"]);
    const node = workflowNode("f", "long", 1, signatureOfWorkflow(long));
    const wide = layoutGraph(flow([node]), new Map(), {
      frames: { resolve: () => long, collapsed: new Set() },
    });
    const info = wide.nodes.get("f")?.frame;
    expect(info?.inCol).toBeGreaterThanOrEqual(("a_very_long_port_name_here".length + 4) * 7);
    expect(info?.outCol).toBeGreaterThanOrEqual(("another_long_output_name".length + 4) * 7);
    const box = wide.nodes.get("f")?.rect;
    const start = wide.nodes.get("f/start")?.rect;
    expect(start && box && start.x >= box.x + (info?.inCol ?? 0)).toBe(true);
    expect(start && box && start.x + start.width <= box.x + box.width - (info?.outCol ?? 0)).toBe(
      true,
    );
  });
});
