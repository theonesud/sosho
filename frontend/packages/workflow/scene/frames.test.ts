import { describe, expect, it } from "vitest";
import { nodeRules } from "../editor/read-only";
import { signatureOfWorkflow } from "../editor/use-signatures";
import type { NodeUpdate, Workflow } from "../model/schema/workflow";
import {
  agentNode,
  makeWorkflow,
  NO_LOOKUP,
  subWorkflow,
  workflowNode,
} from "../model/test-support";
import { pendingUpdate, switchVersion } from "../model/workflow-ops";
import { initialState, isDirty, reduce } from "../parts/editor-state";
import {
  dotPoint,
  FRAME_BORDER_Y,
  type GraphLayout,
  HEADER_HEIGHT,
  layoutGraph,
  NODE_BORDER_Y,
  NODE_WIDTH,
  type Rect,
  STRIP_HEIGHT,
  wireEnds,
} from "./layout";
import { missingRefs, subKey } from "./subs";

const SIG = { inputs: [], outputs: [] };
const INNER = subWorkflow("inner", ["topic"], ["topic"]);

function middle(): Workflow {
  const frame = workflowNode("deep", "inner", 1, signatureOfWorkflow(INNER));
  const base = subWorkflow("middle", ["topic"], ["topic"]);
  const nodes = [base.nodes[0], frame, base.nodes[1]].flatMap((node) => (node ? [node] : []));
  const wires = [
    {
      from_node: "start",
      from_port: "topic",
      to_node: "deep",
      to_port: "topic",
    },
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

const KNOWN: Readonly<Record<string, Workflow>> = {
  "inner@1": INNER,
  "middle@1": middle(),
};
const resolve = (id: string, version: number) => KNOWN[`${id}@${version}`];

function laid(collapsed: readonly string[] = []): GraphLayout {
  return layoutGraph(root(), new Map(), {
    frames: { resolve, collapsed: new Set(collapsed) },
  });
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

function update(latest: number | null, available = true): NodeUpdate {
  return {
    workflow_id: "sub",
    version: 1,
    latest_version: latest,
    update_available: available,
  };
}

const selfLoop = () => makeWorkflow([workflowNode("self", "loop", 1, SIG)]);

describe("J5 frames and sub-workflows", () => {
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
    expect(rect(layout, "f/deep/start").y).toBeGreaterThan(rect(layout, "f").y + HEADER_HEIGHT);
    expect(layout.nodes.get("f/deep")?.depth).toBe(1);
    expect(layout.nodes.get("f/deep/start")?.depth).toBe(2);
    expect(layout.scopes.map((scope) => scope.prefix)).toEqual(["", "f/", "f/deep/"]);
    const paths = layout.order.map((place) => place.path);
    expect(paths.indexOf("f")).toBeLessThan(paths.indexOf("f/start"));
    expect(paths.indexOf("f/deep")).toBeLessThan(paths.indexOf("f/deep/start"));
    expect(paths.indexOf("f/deep/end")).toBeLessThan(paths.indexOf("end"));
  });

  it("maps frame inputs and outputs to dots on the top and bottom frame edges", () => {
    const layout = laid();
    const frame = layout.nodes.get("f");
    expect(frame?.inputs.map((row) => row.name)).toEqual(["topic"]);
    expect(frame?.outputs.map((row) => row.name)).toEqual(["topic"]);
    const top = dotPoint(layout, "f", "in", "topic");
    const bottom = dotPoint(layout, "f", "out", "topic");
    const box = rect(layout, "f");
    expect(top?.y).toBe(box.y);
    expect(bottom?.y).toBe(box.y + box.height);
    const outer = wireEnds(layout, {
      from_node: "start",
      from_port: "topic",
      to_node: "f",
      to_port: "topic",
    });
    expect(outer?.dangling).toBe(false);
    expect(outer?.to).toEqual(top);
    const inner = wireEnds(
      layout,
      {
        from_node: "start",
        from_port: "topic",
        to_node: "deep",
        to_port: "topic",
      },
      "f/",
    );
    expect(inner?.dangling).toBe(false);
    expect(inner?.from.y).toBeGreaterThan(box.y);
  });

  it("collapses a frame to a compact node and lays out again without inner nodes", () => {
    const open = laid();
    const closed = laid(["f"]);
    expect(rect(closed, "f").width).toBe(NODE_WIDTH);
    expect(rect(closed, "f").height).toBeLessThan(rect(open, "f").height);
    expect(closed.nodes.get("f")?.frame?.expanded).toBe(false);
    expect([...closed.nodes.keys()].some((path) => path.startsWith("f/"))).toBe(false);
    expect(closed.scopes).toHaveLength(1);
    const deepClosed = laid(["f/deep"]);
    expect(deepClosed.nodes.has("f/deep/start")).toBe(false);
    expect(deepClosed.nodes.has("f/start")).toBe(true);
  });

  it("draws a plain node for a missing sub-workflow and stops a self-containing cycle", () => {
    const plain = layoutGraph(root(), new Map(), {
      frames: { resolve: () => undefined, collapsed: new Set() },
    });
    expect(plain.nodes.get("f")?.frame).toBeNull();
    const loop = selfLoop();
    const cyclic = layoutGraph(loop, new Map(), {
      frames: { resolve: () => loop, collapsed: new Set() },
    });
    expect(cyclic.nodes.get("self")?.frame?.expanded).toBe(true);
    expect(cyclic.nodes.get("self/self")?.frame?.problem?.kind).toBe("cycle");
    expect(cyclic.nodes.has("self/self/self")).toBe(false);
    const message = cyclic.nodes.get("self/self")?.frame?.problem;
    expect(message?.title).toBe("This workflow contains itself");
    expect(message?.reason).toContain("loop@1");
  });

  it("draws a frame with a message when the load failed", () => {
    const failed = layoutGraph(root(), new Map(), {
      frames: {
        resolve: () => undefined,
        collapsed: new Set(["f"]),
        failures: new Map([["middle@1", "Version 1 was not found."]]),
      },
    });
    const problem = failed.nodes.get("f")?.frame?.problem;
    expect(problem?.title).toBe("This workflow version could not be loaded");
    expect(problem?.reason).toContain("Version 1 was not found.");
  });

  it("makes the frame wide enough for long port names", () => {
    const long = subWorkflow("long", ["a_very_long_port_name_here"], ["another_long_output_name"]);
    const node = workflowNode("f", "long", 1, signatureOfWorkflow(long));
    const wide = layoutGraph(makeWorkflow([node]), new Map(), {
      frames: { resolve: () => long, collapsed: new Set() },
    });
    const box = wide.nodes.get("f")?.rect;
    const start = wide.nodes.get("f/start")?.rect;
    expect(box?.width).toBeGreaterThan(NODE_WIDTH);
    expect(start && box && start.y >= box.y + HEADER_HEIGHT).toBe(true);
    expect(start && box && start.x >= box.x).toBe(true);
    expect(start && box && start.x + start.width <= box.x + box.width).toBe(true);
  });

  it("lists the sub-workflow versions that are not loaded yet", () => {
    const leaf = subWorkflow("leaf", ["a"], ["a"]);
    const mid: Workflow = {
      ...makeWorkflow([workflowNode("n", "leaf", 2, SIG)]),
      id: "mid",
    };
    const top = makeWorkflow([
      workflowNode("x", "mid", 1, SIG),
      workflowNode("blank", "", 0, SIG),
      workflowNode("y", "other", 3, SIG),
    ]);
    const keys = (found: ReturnType<typeof missingRefs>) =>
      found.map((ref) => subKey(ref.workflowId, ref.version));
    expect(keys(missingRefs(top, () => undefined))).toEqual(["mid@1", "other@3"]);
    const known = (id: string) => (id === "mid" ? mid : undefined);
    expect(keys(missingRefs(top, known))).toEqual(["leaf@2", "other@3"]);
    const all = (id: string) => (id === "leaf" ? leaf : known(id));
    expect(missingRefs(top, all).map((ref) => ref.workflowId)).toEqual(["other"]);
  });

  it("gives inner nodes no select, no wire, and no switch rights, and keeps the edit clean on an inner delete", () => {
    expect(nodeRules(0)).toEqual({
      readOnly: false,
      selectable: true,
      canWire: true,
      canSwitch: true,
    });
    for (const depth of [1, 2]) {
      expect(nodeRules(depth)).toEqual({
        readOnly: true,
        selectable: false,
        canWire: false,
        canSwitch: false,
      });
    }
    const sub = subWorkflow("sub", ["topic"], ["topic"]);
    const parent = makeWorkflow([workflowNode("f", "sub", 1, SIG), ...sub.nodes.slice(0, 1)]);
    let state = initialState(parent, 1, NO_LOOKUP);
    state = reduce(state, {
      type: "select",
      selection: { kind: "node", id: "f/start" },
    });
    state = reduce(state, { type: "delete-selection" });
    expect(isDirty(state)).toBe(false);
    expect(state.workflow.nodes).toHaveLength(2);
  });

  it("offers the newer version only for the same workflow and a lower node version", () => {
    const node = workflowNode("f", "sub", 1, SIG);
    expect(pendingUpdate(node, update(2))).toBe(2);
    expect(pendingUpdate(node, update(2, false))).toBeNull();
    expect(pendingUpdate(node, update(null))).toBeNull();
    expect(pendingUpdate(node, undefined)).toBeNull();
    expect(pendingUpdate(workflowNode("f", "other", 1, SIG), update(2))).toBeNull();
    expect(pendingUpdate(workflowNode("f", "sub", 2, SIG), update(2))).toBeNull();
  });

  it("switches the node as a local edit that the next save applies", () => {
    const start = initialState(makeWorkflow([workflowNode("f", "sub", 1, SIG)]), 3, NO_LOOKUP);
    const next = reduce(start, {
      type: "patch",
      nodeId: "f",
      change: (node) => switchVersion(node, 2),
    });
    const node = next.workflow.nodes[0];
    expect(node?.type === "workflow" ? node.settings.version : null).toBe(2);
    expect(isDirty(next)).toBe(true);
    expect(next.baseVersion).toBe(3);
    expect(node && pendingUpdate(node, update(2))).toBeNull();
    const agent = agentNode("a", "x");
    expect(switchVersion(agent, 5)).toBe(agent);
    const saved = reduce(next, {
      type: "saved",
      response: {
        workflow_id: "demo",
        version: 4,
        created_at: "t",
        derived: {},
        updates: {},
      },
      workflow: next.workflow,
    });
    const after = saved.workflow.nodes[0];
    expect(isDirty(saved)).toBe(false);
    expect(saved.baseVersion).toBe(4);
    expect(after?.type === "workflow" ? after.settings.version : null).toBe(2);
  });

  it("reserves border thickness in fixed node and frame heights", () => {
    const plain = makeWorkflow([
      workflowNode("zero", "missing", 1, SIG),
      {
        ...agentNode("a", "{in1}"),
        inputs: [
          {
            name: "in1",
            type: { kind: "text" },
            required: true,
            default: null,
          },
        ],
        outputs: [
          {
            name: "answer",
            type: { kind: "text" },
            required: true,
            default: null,
          },
        ],
      },
    ]);
    const layout = layoutGraph(plain, new Map());
    expect(layout.nodes.get("zero")?.rect.height).toBe(HEADER_HEIGHT + NODE_BORDER_Y);
    expect(layout.nodes.get("a")?.rect.height).toBe(
      HEADER_HEIGHT + STRIP_HEIGHT * 2 + NODE_BORDER_Y,
    );
    const open = laid();
    const frame = open.nodes.get("f");
    expect(frame?.frame?.expanded).toBe(true);
    expect(frame?.rect.height).toBeGreaterThan(HEADER_HEIGHT + STRIP_HEIGHT * 2 + FRAME_BORDER_Y);
  });
});
