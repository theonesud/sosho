import { describe, expect, it } from "vitest";
import type { Edge, Node, WorkflowDraft } from "../api/schema";
import {
  type EditorAction,
  HISTORY_LIMIT,
  initialState,
  isDirty,
  reduce,
  selectedIds,
  singleNode,
  toggleNode,
} from "./editor";
import {
  bufferHasNodes,
  CLIPBOARD_KEY,
  canSave,
  copySelection,
  duplicateId,
  duplicateName,
  freshIssues,
  issuesByNode,
  issuesFromDetail,
  latestOfList,
  minimalDraft,
  nextVersion,
  planPaste,
  readBuffer,
  reid,
  validTargets,
  workflowIssues,
  writeBuffer,
} from "./graph";
import { draftKey, type KeyValueStore, loadDraft, saveDraft } from "./storage";

const wait = (id: string): Node => ({ id, kind: "wait", seconds: 1 });
const base: WorkflowDraft = {
  name: "demo",
  nodes: [{ id: "t", kind: "trigger" }],
  edges: [],
  entry: "t",
};

function run(actions: readonly EditorAction[]) {
  const start = reduce(initialState(), {
    type: "load",
    workflowId: "demo",
    baseline: base,
    baseVersion: 3,
  });
  return actions.reduce(reduce, start);
}

describe("editor reducer", () => {
  it("edits the graph, tracks selection, and undoes and redoes", () => {
    let s = run([
      { type: "addNode", node: wait("a"), from: "t", when: "x" },
      { type: "addNode", node: wait("a"), from: "a" },
      { type: "connect", source: "t", target: "a_2" },
      { type: "updateEdge", id: "t>a_2", when: "y" },
    ]);
    expect(s.workflow.nodes.map((n) => n.id)).toEqual(["t", "a", "a_2"]);
    expect(s.workflow.edges).toEqual([
      { source: "t", target: "a", when: "x" },
      { source: "a", target: "a_2" },
      { source: "t", target: "a_2", when: "y" },
    ]);
    expect(isDirty(s)).toBe(true);
    expect(reduce(s, { type: "connect", source: "t", target: "a_2" })).toBe(s);

    s = reduce(s, { type: "updateNode", id: "a", node: wait("b") });
    expect(s.workflow.edges?.[0]).toEqual({ source: "t", target: "b", when: "x" });
    s = reduce(s, { type: "selectNodes", ids: ["b"] });
    s = reduce(s, { type: "deleteSelection" });
    expect(s.workflow.nodes.map((n) => n.id)).toEqual(["t", "a_2"]);
    expect(s.workflow.edges).toEqual([{ source: "t", target: "a_2", when: "y" }]);

    const undone = reduce(s, { type: "undo" });
    expect(undone.workflow.nodes).toHaveLength(3);
    expect(reduce(undone, { type: "redo" }).workflow).toBe(s.workflow);
    const reset = Array.from({ length: 6 }).reduce<typeof s>(
      (acc) => reduce(acc, { type: "undo" }),
      s,
    );
    expect(reset.workflow).toBe(reset.baseline);
    expect(isDirty(reset)).toBe(false);
  });

  it("caps history at the limit and drops redo after a new edit", () => {
    let s = run([]);
    for (let i = 0; i < HISTORY_LIMIT + 20; i += 1) {
      s = reduce(s, { type: "addNode", node: wait(`n${i}`) });
    }
    expect(s.past).toHaveLength(HISTORY_LIMIT);
    s = reduce(s, { type: "undo" });
    expect(s.future).toHaveLength(1);
    s = reduce(s, { type: "addNode", node: wait("z") });
    expect(s.future).toHaveLength(0);
  });

  it("blocks edits in run mode and restores them after exit", () => {
    const s = run([{ type: "enterRun", runId: "r1" }]);
    expect(s.mode).toEqual({ kind: "run", runId: "r1" });
    expect(reduce(s, { type: "addNode", node: wait("a") })).toBe(s);
    const back = reduce(s, { type: "exitRun" });
    expect(reduce(back, { type: "addNode", node: wait("a") }).workflow.nodes).toHaveLength(2);
  });

  it("persists drafts per workflow and clears them on save", () => {
    const data = new Map<string, string>();
    const storage: KeyValueStore = {
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
      removeItem: (k: string) => void data.delete(k),
    };
    saveDraft("demo", { baseVersion: 3, workflow: base }, storage);
    saveDraft("demo", { baseVersion: 2, workflow: { ...base, name: "older" } }, storage);
    expect(loadDraft("demo", 3, storage)).toEqual({ baseVersion: 3, workflow: base });
    expect(loadDraft("demo", 2, storage)?.workflow.name).toBe("older");
    expect(loadDraft("demo", 4, storage)).toBeNull();
    expect(loadDraft("other", 3, storage)).toBeNull();
    expect(draftKey("demo", 3)).not.toBe(draftKey("demo", 2));
    data.set(draftKey("demo", 3), "not json");
    expect(loadDraft("demo", 3, storage)).toBeNull();
    const saved = reduce(run([{ type: "addNode", node: wait("a") }]), {
      type: "markSaved",
      version: 4,
    });
    expect(isDirty(saved)).toBe(false);
    expect(saved.baseVersion).toBe(4);
  });

  it("patches an edge with loop settings and clears them when loop is off", () => {
    let s = run([
      { type: "addNode", node: wait("a"), from: "t" },
      { type: "patchEdge", id: "t>a", patch: { loop: true, max_iterations: 3, when: "x" } },
    ]);
    expect(s.workflow.edges).toEqual([
      { source: "t", target: "a", when: "x", loop: true, max_iterations: 3 },
    ]);
    s = reduce(s, { type: "patchEdge", id: "t>a", patch: { loop: false, when: null } });
    expect(s.workflow.edges).toEqual([{ source: "t", target: "a" }]);
  });
});

const saved: WorkflowDraft = minimalDraft("demo");

describe("workflow ops", () => {
  it("builds a valid minimal spec and duplicate names", () => {
    expect(minimalDraft("x")).toMatchObject({ entry: "start", nodes: [{ kind: "trigger" }] });
    expect(duplicateId("a", new Set(["a-copy"]))).toBe("a-copy_2");
    expect(duplicateName("a")).toBe("a copy");
  });

  it("groups issues by node and picks the latest workflow", () => {
    const grouped = issuesByNode([
      { code: "a", message: "m1", node: "n" },
      { code: "b", message: "m2", node: "n" },
      { code: "c", message: "m3", node: null },
    ]);
    expect(grouped.get("n")?.map((issue) => issue.message)).toEqual(["m1", "m2"]);
    expect(grouped.size).toBe(1);
    expect(
      workflowIssues([
        { code: "a", message: "m1", node: "n" },
        { code: "c", message: "no entry", node: null },
      ]),
    ).toEqual(["no entry"]);
    expect(
      latestOfList([
        { id: "a", created_at: "2026-01-01" },
        { id: "b", created_at: "2026-02-01" },
      ]),
    ).toBe("b");
    expect(latestOfList([])).toBeNull();
  });

  it("maps a schema 422 detail to the node and field", () => {
    const body = {
      detail: [
        {
          type: "string_pattern_mismatch",
          loc: ["body", "draft", "nodes", 1, "router", "branches", 0, "name"],
          msg: "String should match pattern",
        },
        { type: "missing", loc: ["body", "draft", "entry"], msg: "Field required" },
      ],
    };
    expect(issuesFromDetail(body, [{ id: "a" }, { id: "r" }])).toEqual([
      {
        code: "string_pattern_mismatch",
        message: "branches.0.name: String should match pattern",
        node: "r",
        field: "branches",
      },
      { code: "missing", message: "entry: Field required", node: null },
    ]);
    expect(issuesFromDetail("oops", [])).toEqual([]);
  });

  it("enables Save as vN for edits or for an opened old version", () => {
    const base = { dirty: false, opened: 3, latest: 3, saving: false };
    expect(canSave(base)).toBe(false);
    expect(canSave({ ...base, dirty: true })).toBe(true);
    expect(canSave({ ...base, opened: 2 })).toBe(true);
    expect(canSave({ ...base, dirty: true, saving: true })).toBe(false);
    expect(nextVersion(3)).toBe(4);
    expect(nextVersion(null)).toBe(1);
  });

  it("a replaced draft is dirty and save clears it", () => {
    let s = reduce(initialState(), {
      type: "load",
      workflowId: "demo",
      baseline: { ...saved, name: "v3" },
      baseVersion: 3,
    });
    expect(isDirty(s)).toBe(false);
    s = reduce(s, { type: "replace", workflow: { ...saved, name: "v1" } });
    expect(isDirty(s)).toBe(true);
    s = reduce(s, { type: "markSaved", version: 4 });
    expect(isDirty(s)).toBe(false);
    expect(s.baseVersion).toBe(4);
  });

  it("drops server issues of a node that changed since the check", () => {
    const a = { id: "a", kind: "trigger" } as const;
    const b = { id: "b", kind: "wait", seconds: 1 } as const;
    const issues = [
      { code: "x", message: "on a", node: "a" },
      { code: "y", message: "on b", node: "b" },
      { code: "z", message: "general", node: null },
    ];
    expect(freshIssues(issues, [a, b], [a, b])).toEqual(issues);
    const edited = { ...a, mode: "webhook" } as const;
    expect(freshIssues(issues, [a, b], [edited, b]).map((issue) => issue.code)).toEqual(["y", "z"]);
    expect(freshIssues(issues, [a, b], [a]).map((issue) => issue.code)).toEqual(["x", "z"]);
  });
});

const trigger = (id: string): Node => ({ id, kind: "trigger" });
const edge = (source: string, target: string): Edge => ({ source, target });

const graph: WorkflowDraft = {
  name: "demo",
  nodes: [trigger("t"), wait("a"), wait("b"), wait("c")],
  edges: [edge("t", "a"), edge("a", "b"), edge("b", "c")],
  entry: "t",
};

function start(workflow: WorkflowDraft = graph) {
  return reduce(initialState(), {
    type: "load",
    workflowId: "demo",
    baseline: workflow,
    baseVersion: 1,
  });
}

function runOn(actions: readonly EditorAction[], workflow: WorkflowDraft = graph) {
  return actions.reduce(reduce, start(workflow));
}

describe("multi-select", () => {
  it("toggles, replaces, selects all, and expands only a single node", () => {
    let s = runOn([{ type: "toggleNode", id: "a" }]);
    expect(singleNode(s.selection)).toBe("a");
    s = reduce(s, { type: "toggleNode", id: "b" });
    expect(selectedIds(s.selection)).toEqual(["a", "b"]);
    expect(singleNode(s.selection)).toBeNull();
    s = reduce(s, { type: "toggleNode", id: "a" });
    expect(selectedIds(s.selection)).toEqual(["b"]);
    expect(toggleNode(s.selection, "b")).toEqual({ kind: null });
    expect(reduce(s, { type: "selectAll" }).selection).toEqual({
      kind: "nodes",
      ids: ["t", "a", "b", "c"],
    });
    expect(reduce(s, { type: "selectNodes", ids: [] }).selection).toEqual({ kind: null });
  });

  it("ignores selection edits in run mode except a direct node pick", () => {
    const s = runOn([{ type: "enterRun", runId: "r1" }]);
    expect(reduce(s, { type: "selectAll" })).toBe(s);
    expect(reduce(s, { type: "toggleNode", id: "a" })).toBe(s);
    expect(singleNode(reduce(s, { type: "selectNodes", ids: ["a"] }).selection)).toBe("a");
  });

  it("deletes all selected nodes with their edges as one undo step", () => {
    let s = runOn([{ type: "selectNodes", ids: ["a", "b"] }, { type: "deleteSelection" }]);
    expect(s.workflow.nodes.map((n) => n.id)).toEqual(["t", "c"]);
    expect(s.workflow.edges).toEqual([]);
    expect(s.past).toHaveLength(1);
    s = reduce(s, { type: "undo" });
    expect(s.workflow).toBe(s.baseline);
  });

  it("moves the entry when the entry node is deleted", () => {
    const s = runOn([{ type: "selectNodes", ids: ["t", "a"] }, { type: "deleteSelection" }]);
    expect(s.workflow.entry).toBe("b");
  });
});

describe("copy and paste", () => {
  it("copies only the edges between selected nodes", () => {
    const text = copySelection(graph, ["a", "b"]) ?? "";
    expect(JSON.parse(text).edges).toEqual([edge("a", "b")]);
    expect(copySelection(graph, ["zzz"])).toBeNull();
  });

  it("pastes with new ids and internal edges, never an edge to the existing graph", () => {
    const text = copySelection(graph, ["a", "b"]) ?? "";
    let s = runOn([]);
    s = reduce(s, { type: "paste", text });
    expect(s.workflow.nodes.map((n) => n.id)).toEqual(["t", "a", "b", "c", "a_2", "b_2"]);
    expect(s.workflow.edges?.slice(3)).toEqual([edge("a_2", "b_2")]);
    expect(s.selection).toEqual({ kind: "nodes", ids: ["a_2", "b_2"] });
    expect(s.past).toHaveLength(1);
    const outside = JSON.stringify({
      tag: "sosho.nodes",
      nodes: [wait("a")],
      edges: [edge("t", "a"), edge("a", "c")],
    });
    const plan = planPaste(graph, outside);
    expect(plan?.edges).toEqual([]);
  });

  it("pastes into another workflow and rejects invalid clipboard data", () => {
    const text = copySelection(graph, ["a", "b"]) ?? "";
    const other = start({ name: "x", nodes: [trigger("start")], edges: [], entry: "start" });
    const pasted = reduce(other, { type: "paste", text });
    expect(pasted.workflow.nodes.map((n) => n.id)).toEqual(["start", "a", "b"]);
    expect(planPaste(graph, "not json")).toBeNull();
    expect(planPaste(graph, JSON.stringify({ tag: "other", nodes: [], edges: [] }))).toBeNull();
    expect(reduce(other, { type: "paste", text: "{}" })).toBe(other);
  });

  it("makes ids unique when names collide", () => {
    const taken = new Set(["a", "a_2", "a_3"]);
    const out = reid({ nodes: [wait("a"), wait("b")], edges: [edge("a", "b")] }, taken);
    expect(out.nodes.map((n) => n.id)).toEqual(["a_4", "b"]);
    expect(out.edges).toEqual([edge("a_4", "b")]);
    const twice = reid({ nodes: [wait("n"), wait("n_2")], edges: [] }, new Set(["n"]));
    expect(twice.nodes.map((n) => n.id)).toEqual(["n_2", "n_2_2"]);
  });

  it("duplicates a selection as one undo step", () => {
    const base = runOn([{ type: "selectNodes", ids: ["b", "c"] }]);
    const text = copySelection(base.workflow, selectedIds(base.selection)) ?? "";
    const s = reduce(base, { type: "paste", text });
    expect(s.workflow.edges?.at(-1)).toEqual(edge("b_2", "c_2"));
    expect(reduce(s, { type: "undo" }).workflow).toBe(base.workflow);
  });
});

describe("one trigger per workflow", () => {
  it("skips a pasted trigger and drops the edges that touch it", () => {
    const text = copySelection(graph, ["t", "a", "b"]) ?? "";
    const plan = planPaste(graph, text);
    expect(plan?.skippedTrigger).toBe(true);
    expect(plan?.nodes.map((n) => n.id)).toEqual(["a_2", "b_2"]);
    expect(plan?.edges).toEqual([edge("a_2", "b_2")]);
    const s = reduce(start(), { type: "paste", text });
    expect(s.workflow.nodes.filter((n) => n.kind === "trigger")).toHaveLength(1);
  });

  it("does nothing when only a trigger is pasted into a workflow that has one", () => {
    const s = start();
    expect(reduce(s, { type: "paste", text: copySelection(graph, ["t"]) ?? "" })).toBe(s);
  });

  it("allows a trigger after the only trigger is deleted, and keeps one from a clip", () => {
    const text = copySelection(graph, ["t"]) ?? "";
    let s = runOn([{ type: "selectNodes", ids: ["t"] }, { type: "deleteSelection" }]);
    s = reduce(s, { type: "paste", text });
    expect(s.workflow.nodes.filter((n) => n.kind === "trigger")).toHaveLength(1);
    const two = JSON.stringify({
      tag: "sosho.nodes",
      nodes: [trigger("x"), trigger("y")],
      edges: [],
    });
    expect(planPaste({ ...graph, nodes: [wait("a")] }, two)?.nodes).toHaveLength(1);
  });

  it("refuses to add a second trigger node", () => {
    const s = start();
    expect(reduce(s, { type: "addNode", node: trigger("t2"), from: "a" })).toBe(s);
  });
});

function memoryStore(): KeyValueStore & { readonly data: Map<string, string> } {
  const data = new Map<string, string>();
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, value),
    removeItem: (key) => void data.delete(key),
  };
}

describe("in-app clipboard buffer", () => {
  const text =
    copySelection(
      { name: "x", nodes: [{ id: "a", kind: "wait", seconds: 1 }], edges: [], entry: "a" },
      ["a"],
    ) ?? "";

  it("stores the copied JSON under one key and reads it back", () => {
    const store = memoryStore();
    expect(readBuffer(store)).toBeNull();
    writeBuffer(text, store);
    expect(store.data.get(CLIPBOARD_KEY)).toBe(text);
    expect(readBuffer(store)).toBe(text);
  });

  it("counts only a valid node payload as content", () => {
    expect(bufferHasNodes(text)).toBe(true);
    expect(bufferHasNodes(null)).toBe(false);
    expect(bufferHasNodes("not json")).toBe(false);
    expect(bufferHasNodes(JSON.stringify({ tag: "sosho.nodes", nodes: [], edges: [] }))).toBe(
      false,
    );
  });

  it("survives a missing or failing store", () => {
    expect(readBuffer(null)).toBeNull();
    expect(() => writeBuffer(text, null)).not.toThrow();
    const broken: KeyValueStore = {
      getItem: () => {
        throw new Error("denied");
      },
      setItem: () => {
        throw new Error("denied");
      },
      removeItem: () => undefined,
    };
    expect(readBuffer(broken)).toBeNull();
    expect(() => writeBuffer(text, broken)).not.toThrow();
  });
});

const kinds = ["trigger", "llm", "agent", "router"].map((kind) => ({ kind }));

describe("validTargets", () => {
  it("hides trigger as a target of a trigger", () => {
    expect(validTargets("trigger", kinds).map((entry) => entry.kind)).toEqual([
      "llm",
      "agent",
      "router",
    ]);
  });

  it("keeps the current list for other kinds", () => {
    expect(validTargets("llm", kinds)).toEqual(kinds);
  });
});
