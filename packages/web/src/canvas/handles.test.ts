import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import catalogJson from "../api/fixtures/catalog.json";
import workflowJson from "../api/fixtures/workflow.json";
import { catalog, type Node, type NodeKind, workflow } from "../api/schema";
import { minNodeHeight, outputOffset } from "../state/branches";
import { canAddAfter } from "../state/graph";
import { OutputHandles } from "./canvas";
import { layoutGraph } from "./layout";

const kinds = catalog.parse(catalogJson).kinds;
const flow = workflow.parse(workflowJson);

function markup(id: string): string {
  const node = flow.nodes.find((entry) => entry.id === id);
  if (node === undefined) throw new Error(`no node ${id}`);
  const edit = {
    canAddAfter: (source: string, kind: NodeKind) => canAddAfter(flow, source, kind),
    addAfter: () => undefined,
  };
  return renderToStaticMarkup(
    createElement(OutputHandles, { node, kinds, edit, onPointerDown: () => {} }),
  );
}

describe("output handles", () => {
  it("shows one plain add handle for every kind without branches", () => {
    for (const node of flow.nodes) {
      if (node.kind === "router" || node.kind === "human") continue;
      const html = markup(node.id);
      expect(html, node.kind).toContain('class="cv-handle"');
      expect(html, node.kind).not.toContain("cv-handle-branch");
    }
  });

  it("shows one labelled handle for each router branch and human action", () => {
    for (const node of flow.nodes) {
      if (node.kind !== "router" && node.kind !== "human") continue;
      const html = markup(node.id);
      expect(html, node.kind).toContain("cv-handle-branch");
      expect(html, node.kind).not.toContain('class="cv-handle"');
      const count = html.split("cv-handle-branch").length - 1;
      expect(count, node.kind).toBe(
        node.kind === "router"
          ? node.branches.length
          : (node.actions ?? ["approve", "reject"]).length,
      );
    }
  });

  it("lays out a branching node with the height of all its pills", () => {
    const node = flow.nodes.find((entry) => entry.kind === "router");
    if (node === undefined) throw new Error("no router");
    const { rects } = layoutGraph([node], [], new Map([[node.id, { width: 176, height: 30 }]]));
    const rect = rects.get(node.id);
    expect(rect?.height).toBe(minNodeHeight(node));
    const half = (rect?.height ?? 0) / 2;
    const first = node.branches[0]?.name;
    expect(Math.abs(outputOffset(node, first))).toBeLessThan(half);
  });

  it("stacks branch targets in pill order so edges do not cross", () => {
    const names = ["a", "b", "c"];
    const nodes: Node[] = [
      { id: "r", kind: "router", branches: names.map((name) => ({ name, when: { path: "x" } })) },
      ...names.map((name): Node => ({ id: `w-${name}`, kind: "wait", seconds: 1 })),
    ];
    const edges = names.map((name) => ({ source: "r", target: `w-${name}`, when: name }));
    const { rects } = layoutGraph(nodes, edges, new Map());
    const ys = names.map((name) => rects.get(`w-${name}`)?.y ?? 0);
    expect(ys).toEqual([...ys].sort((x, y) => x - y));
  });

  it("keeps branch order when edges of other sources sit between them", () => {
    const names = ["x", "y"];
    const nodes: Node[] = [
      { id: "r", kind: "router", branches: names.map((name) => ({ name, when: { path: "p" } })) },
      { id: "s", kind: "wait", seconds: 1 },
      { id: "t1", kind: "wait", seconds: 1 },
      { id: "t2", kind: "wait", seconds: 1 },
      { id: "t3", kind: "wait", seconds: 1 },
    ];
    const edges = [
      { source: "r", target: "t1", when: "x" },
      { source: "s", target: "t2" },
      { source: "r", target: "t3", when: "y" },
    ];
    const first = layoutGraph(nodes, edges, new Map());
    const again = layoutGraph(nodes, [...edges].reverse(), new Map());
    expect(first.rects.get("t1")?.y ?? 0).toBeLessThan(first.rects.get("t3")?.y ?? 0);
    expect(again.rects.get("t1")?.y ?? 0).toBeLessThan(again.rects.get("t3")?.y ?? 0);
  });
});
