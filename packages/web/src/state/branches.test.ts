import { describe, expect, it } from "vitest";
import type { Node, WorkflowDraft } from "../api/schema";
import {
  edgeLabelled,
  edgeProblem,
  HANDLE_GAP,
  HANDLE_HEIGHT,
  handlesHeight,
  linkRefusal,
  minNodeHeight,
  outputNames,
  outputOffset,
  outputReach,
  syncBranches,
  upstreamNodes,
} from "./branches";
import { initialState, reduce } from "./editor";

const wait = (id: string): Node => ({ id, kind: "wait", seconds: 1 });
const router = (names: readonly string[], fallback?: string): Node => ({
  id: "r",
  kind: "router",
  branches: names.map((name) => ({ name, when: { path: "input.x" } })),
  ...(fallback === undefined ? {} : { default: fallback }),
});

const draft: WorkflowDraft = {
  name: "w",
  nodes: [{ id: "t", kind: "trigger" }, router(["yes", "no"], "no"), wait("a"), wait("b")],
  edges: [
    { source: "t", target: "r" },
    { source: "r", target: "a", when: "yes" },
    { source: "r", target: "b", when: "no" },
  ],
  entry: "t",
};

describe("branch edges", () => {
  it("renames the edge condition and the default when a branch is renamed", () => {
    const after = router(["yes", "other"], "other");
    const next = syncBranches(
      { ...draft, nodes: draft.nodes.map((n) => (n.id === "r" ? after : n)) },
      router(["yes", "no"], "no"),
      after,
    );
    expect(next.edges?.map((e) => e.when)).toEqual([undefined, "yes", "other"]);
  });

  it("keeps the edge and flags it when a branch is removed, and drops the stale default", () => {
    const before = router(["yes", "no"], "no");
    const after = router(["yes"], "no");
    const moved = { ...draft, nodes: draft.nodes.map((n) => (n.id === "r" ? after : n)) };
    const next = syncBranches(moved, before, after);
    const gone = next.edges?.find((e) => e.when === "no");
    expect(gone && edgeProblem(next, gone)).toContain("no longer exists");
    expect(next.nodes.find((n) => n.id === "r")).not.toHaveProperty("default");
  });

  it("does not move edges when two branches share a name", () => {
    const before = router(["a", "a"]);
    const after = router(["a", "b"]);
    const wf = { ...draft, nodes: draft.nodes.map((n) => (n.id === "r" ? after : n)) };
    const edges = [{ source: "r", target: "a", when: "a" }];
    expect(syncBranches({ ...wf, edges }, before, after).edges).toEqual(edges);
  });

  it("keeps the edge and the default while a branch name is empty", () => {
    const before = router(["yes", "no"], "yes");
    const after = router(["", "no"], "yes");
    const wf = { ...draft, nodes: draft.nodes.map((n) => (n.id === "r" ? after : n)) };
    const next = syncBranches(wf, before, after);
    expect(next.edges?.map((e) => e.when)).toEqual([undefined, "yes", "no"]);
    expect(next.nodes.find((n) => n.id === "r")).toMatchObject({ default: "yes" });
  });

  it("keeps the edge and the default when a cleared branch name is typed again", () => {
    const cleared = router(["", "no"], "yes");
    const typed = router(["m", "no"], "yes");
    const wf = { ...draft, nodes: draft.nodes.map((n) => (n.id === "r" ? typed : n)) };
    const next = syncBranches(wf, cleared, typed);
    expect(next.edges?.map((e) => e.when)).toEqual([undefined, "m", "no"]);
    expect(next.nodes.find((n) => n.id === "r")).toMatchObject({ default: "m" });
  });

  it("resets a human default action that is no longer an action", () => {
    const before: Node = { id: "h", kind: "human", prompt: "p", actions: ["approve", "reject"] };
    const after: Node = { ...before, actions: ["approve"], default_action: "reject" };
    const wf: WorkflowDraft = { ...draft, nodes: [{ id: "t", kind: "trigger" }, after] };
    expect(syncBranches(wf, before, after).nodes[1]).toMatchObject({ default_action: "approve" });
  });

  it("applies the sync through the editor reducer", () => {
    const start = reduce(initialState(), {
      type: "load",
      workflowId: "w",
      baseline: draft,
      baseVersion: 1,
    });
    const next = reduce(start, {
      type: "updateNode",
      id: "r",
      node: router(["yes", "maybe"], "maybe"),
      at: 0,
    });
    expect(next.workflow.edges?.map((e) => e.when)).toEqual([undefined, "yes", "maybe"]);
  });
});

describe("output handles", () => {
  it("lists one handle per unique branch and offsets edges to match", () => {
    const node = router(["yes", "", "no", "yes"]);
    expect(outputNames(node)).toEqual(["yes", "no"]);
    const step = HANDLE_HEIGHT + HANDLE_GAP;
    expect(outputOffset(node, "yes")).toBe(-step / 2);
    expect(outputOffset(node, "no")).toBe(step / 2);
    expect(outputOffset(node, "other")).toBe(0);
    expect(outputOffset(node, null)).toBe(0);
    expect(outputOffset(wait("w"), "yes")).toBe(0);
  });

  it("uses the default human actions", () => {
    expect(outputNames({ id: "h", kind: "human", prompt: "p" })).toEqual(["approve", "reject"]);
  });
});

describe("link refusal and upstream", () => {
  it("explains why a drop is refused", () => {
    expect(linkRefusal(draft, "r", "t")).toBe("A trigger cannot be a target.");
    expect(linkRefusal(draft, "r", "a")).toBe("These nodes are already linked.");
    expect(linkRefusal(draft, "a", "b")).toBe("Add a Join to merge inputs.");
    expect(linkRefusal(draft, "a", "r")).toBeNull();
    expect(linkRefusal(draft, "t", "a", "x")).toContain("Only a Router or Human");
  });

  it("lists only nodes that run before a node", () => {
    expect(upstreamNodes(draft, "a").map((n) => n.id)).toEqual(["t", "r"]);
    expect(upstreamNodes(draft, "t")).toEqual([]);
  });
});

describe("handle sizing and labels", () => {
  const manual = (names: readonly string[]) => router(names);

  it("computes the height that fits every pill", () => {
    expect(handlesHeight(0)).toBe(0);
    expect(handlesHeight(3)).toBe(3 * HANDLE_HEIGHT + 2 * HANDLE_GAP);
    expect(minNodeHeight(wait("w"))).toBe(0);
    expect(minNodeHeight(manual(["a", "b", "c"]))).toBeGreaterThan(handlesHeight(3));
    expect(outputReach(wait("w"))).toBe(0);
    expect(outputReach(manual(["a"]))).toBeGreaterThan(0);
  });

  it("keeps the first and last pill inside the card", () => {
    const node = manual(["a", "b", "c"]);
    const half = minNodeHeight(node) / 2;
    const step = HANDLE_HEIGHT + HANDLE_GAP;
    expect(Math.abs(outputOffset(node, "a")) + HANDLE_HEIGHT / 2).toBeLessThanOrEqual(half);
    expect(outputOffset(node, "c") - outputOffset(node, "a")).toBe(2 * step);
  });

  it("hides the label of a branch edge and keeps the stale flag", () => {
    const node = manual(["a", "b"]);
    expect(edgeLabelled({ source: "r", target: "x", when: "a" }, node)).toBe(false);
    expect(edgeLabelled({ source: "r", target: "x", when: "gone" }, node)).toBe(true);
    expect(edgeLabelled({ source: "r", target: "x" }, node)).toBe(false);
    expect(edgeLabelled({ source: "r", target: "x", when: "a", loop: true }, node)).toBe(true);
    expect(edgeLabelled({ source: "w", target: "x", when: "a" }, wait("w"))).toBe(true);
    const human: Node = { id: "h", kind: "human", prompt: "p" };
    expect(edgeLabelled({ source: "h", target: "x", when: "approve" }, human)).toBe(false);
  });
});
