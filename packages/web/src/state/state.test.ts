import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { Edge, Node, WorkflowDraft } from "../api/schema";
import { workflow as workflowSchema } from "../api/schema";
import {
  baseVersionOf,
  type EditorAction,
  HISTORY_LIMIT,
  initialState,
  isDirty,
  reduce,
  selectedIds,
  singleNode,
  toggleNode,
  unloadGuard,
} from "./editor";
import {
  bufferHasNodes,
  canAddAfter,
  canLabel,
  canLink,
  canSave,
  copySelection,
  duplicateId,
  duplicateName,
  graphIssues,
  issuesByNode,
  latestOfList,
  loopPatch,
  minimalDraft,
  nextVersion,
  parseClipboard,
  planPaste,
  readBuffer,
  reid,
  uniqueId,
  workflowIssues,
  writeBuffer,
} from "./graph";
import {
  CLIPBOARD_KEY,
  clearDraft,
  draftKey,
  forgetWorkflow,
  KEY_PREFIX,
  type KeyValueStore,
  loadDraft,
  loadRunInput,
  MAX_SENT_RUNS,
  MUTE_KEY,
  PANEL_KEY,
  rememberSentInput,
  SENT_INDEX_KEY,
  saveDraft,
  saveRunInput,
  sentInput,
} from "./storage";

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
    const pick: Node = {
      id: "pick",
      kind: "router",
      branches: [{ name: "yes", when: { path: "input.x", op: "truthy" } }],
    };
    let s = run([
      { type: "addNode", node: pick, from: "t" },
      { type: "addNode", node: wait("a"), from: "pick", when: "yes" },
      { type: "addNode", node: wait("a"), from: "pick" },
      { type: "patchEdge", id: "pick>a_2", patch: { when: "y" } },
    ]);
    expect(s.workflow.nodes.map((n) => n.id)).toEqual(["t", "pick", "a", "a_2"]);
    expect(s.workflow.edges).toEqual([
      { source: "t", target: "pick" },
      { source: "pick", target: "a", when: "yes" },
      { source: "pick", target: "a_2", when: "y" },
    ]);
    expect(isDirty(s)).toBe(true);
    expect(reduce(s, { type: "connect", source: "t", target: "a_2" })).toBe(s);

    s = reduce(s, { type: "updateNode", id: "a", node: wait("b"), at: 0 });
    expect(s.workflow.edges?.[1]).toEqual({ source: "pick", target: "b", when: "yes" });
    s = reduce(s, { type: "selectNodes", ids: ["b"] });
    s = reduce(s, { type: "deleteSelection" });
    expect(s.workflow.nodes.map((n) => n.id)).toEqual(["t", "pick", "a_2"]);
    expect(s.workflow.edges).toEqual([
      { source: "t", target: "pick" },
      { source: "pick", target: "a_2", when: "y" },
    ]);

    const undone = reduce(s, { type: "undo" });
    expect(undone.workflow.nodes).toHaveLength(4);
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
});

describe("editor reducer modes and drafts", () => {
  it("blocks edits in run mode and restores them after exit", () => {
    const s = run([{ type: "enterRun", runId: "r1" }]);
    expect(s.mode).toEqual({ kind: "run", runId: "r1" });
    expect(reduce(s, { type: "addNode", node: wait("a") })).toBe(s);
    const back = reduce(s, { type: "exitRun" });
    expect(reduce(back, { type: "addNode", node: wait("a") }).workflow.nodes).toHaveLength(2);
  });

  it("persists drafts per workflow and clears them on save", () => {
    const storage = memoryStore();
    const data = storage.data;
    saveDraft({ workflowId: "demo", baseVersion: 3, workflow: base }, storage);
    saveDraft(
      { workflowId: "demo", baseVersion: 2, workflow: { ...base, name: "older" } },
      storage,
    );
    expect(loadDraft("demo", 3, storage)).toEqual({
      workflowId: "demo",
      baseVersion: 3,
      workflow: base,
    });
    expect(loadDraft("demo", 2, storage)?.workflow.name).toBe("older");
    expect(loadDraft("demo", 4, storage)).toBeNull();
    expect(loadDraft("other", 3, storage)).toBeNull();
    expect(draftKey("demo", 3)).not.toBe(draftKey("demo", 2));
    data.set(draftKey("demo", 3), "not json");
    expect(loadDraft("demo", 3, storage)).toBeNull();
    const edited = run([{ type: "addNode", node: wait("a") }]);
    const saved = reduce(edited, { type: "markSaved", version: 4, saved: edited.workflow });
    expect(isDirty(saved)).toBe(false);
    expect(saved.baseVersion).toBe(4);
  });
});

describe("editor reducer loop edges", () => {
  it("patches a loop edge and refuses to turn the loop off when that makes a cycle", () => {
    const gate: Node = {
      id: "gate",
      kind: "router",
      branches: [{ name: "again", when: { path: "input.x", op: "truthy" } }],
    };
    let s = run([
      { type: "addNode", node: wait("a"), from: "t" },
      { type: "addNode", node: gate, from: "a" },
      { type: "connect", source: "gate", target: "a" },
    ]);
    expect(s.workflow.edges?.at(-1)).toEqual({
      source: "gate",
      target: "a",
      loop: true,
      max_iterations: 3,
      on_limit: "exit",
    });
    s = reduce(s, {
      type: "patchEdge",
      id: "gate>a",
      patch: { when: "again", max_iterations: 5, on_limit: "fail" },
    });
    expect(s.workflow.edges?.at(-1)).toEqual({
      source: "gate",
      target: "a",
      when: "again",
      loop: true,
      max_iterations: 5,
      on_limit: "fail",
    });
    expect(reduce(s, { type: "patchEdge", id: "gate>a", patch: { loop: false } })).toBe(s);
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

  it("enables Save as vN for edits or for an opened old version", () => {
    const base = { dirty: false, opened: 3, latest: 3, saving: false };
    expect(canSave(base)).toBe(false);
    expect(canSave({ ...base, dirty: true })).toBe(true);
    expect(canSave({ ...base, opened: 2 })).toBe(true);
    expect(canSave({ ...base, dirty: true, saving: true })).toBe(false);
    expect(nextVersion(3)).toBe(4);
    expect(nextVersion(null)).toBe(1);
  });
});

describe("workflow save state", () => {
  it("a loaded draft is dirty and save clears it", () => {
    let s = reduce(initialState(), {
      type: "load",
      workflowId: "demo",
      baseline: { ...saved, name: "v3" },
      baseVersion: 3,
    });
    expect(isDirty(s)).toBe(false);
    s = reduce(s, {
      type: "load",
      workflowId: "demo",
      baseline: { ...saved, name: "v3" },
      baseVersion: 3,
      draft: { ...saved, name: "v1" },
    });
    expect(isDirty(s)).toBe(true);
    s = reduce(s, { type: "markSaved", version: 4, saved: s.workflow });
    expect(isDirty(s)).toBe(false);
    expect(s.baseVersion).toBe(4);
  });

  it("keeps an edit made while the save was in flight dirty", () => {
    const sent = run([{ type: "addNode", node: wait("a") }]);
    const during = reduce(sent, { type: "addNode", node: wait("b") });
    const after = reduce(during, { type: "markSaved", version: 4, saved: sent.workflow });
    expect(after.baseVersion).toBe(4);
    expect(after.workflow).toBe(during.workflow);
    expect(isDirty(after)).toBe(true);
  });

  it("compares the draft by structure, not by reference", () => {
    const edited = run([{ type: "addNode", node: wait("a") }]);
    const copy = structuredClone(edited.workflow);
    const same = reduce(edited, { type: "markSaved", version: 4, saved: copy });
    expect(isDirty(same)).toBe(false);
    const undone = reduce(edited, { type: "undo" });
    expect(isDirty(undone)).toBe(false);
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
    key: (at) => [...data.keys()][at] ?? null,
    get length() {
      return data.size;
    },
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
      key: () => null,
      length: 0,
    };
    expect(readBuffer(broken)).toBeNull();
    expect(() => writeBuffer(text, broken)).not.toThrow();
  });
});

const human = (id: string, prompt: string): Node => ({ id, kind: "human", prompt });
const router = (id: string, path: string): Node => ({
  id,
  kind: "router",
  branches: [{ name: "yes", when: { path, op: "truthy" } }],
});
const refs: WorkflowDraft = {
  name: "refs",
  nodes: [
    trigger("t"),
    wait("a"),
    human("h", "Use {{ nodes.a.output.text }} now"),
    router("r", "nodes.a.ok"),
  ],
  edges: [edge("t", "a"), edge("a", "h"), edge("h", "r")],
  entry: "t",
};

describe("W8 references follow identifier changes", () => {
  it("rewrites template references and condition paths when a node is renamed", () => {
    const s = runOn([{ type: "updateNode", id: "a", node: wait("x"), at: 0 }], refs);
    const prompts = s.workflow.nodes.map((n) => (n.kind === "human" ? n.prompt : null));
    expect(prompts).toContain("Use {{ nodes.x.output.text }} now");
    const branch = s.workflow.nodes.find((n) => n.kind === "router");
    expect(branch?.kind === "router" ? branch.branches[0]?.when.path : null).toBe("nodes.x.ok");
  });

  it("does not touch a longer identifier that starts with the renamed one", () => {
    const longer = { ...refs, nodes: [...refs.nodes, human("h2", "{{ nodes.a2.output }}")] };
    const s = runOn([{ type: "updateNode", id: "a", node: wait("x"), at: 0 }], longer);
    const last = s.workflow.nodes.at(-1);
    expect(last?.kind === "human" ? last.prompt : null).toBe("{{ nodes.a2.output }}");
  });

  it("drops references to a deleted node", () => {
    const s = runOn([{ type: "selectNodes", ids: ["a"] }, { type: "deleteSelection" }], refs);
    const prompts = s.workflow.nodes.map((n) => (n.kind === "human" ? n.prompt : null));
    expect(prompts).toContain("Use  now");
  });

  it("remaps references inside a pasted set to the new identifiers", () => {
    const text = copySelection(refs, ["a", "h"]) ?? "";
    const s = reduce(start(refs), { type: "paste", text });
    const pasted = s.workflow.nodes.find((n) => n.id === "h_2");
    expect(pasted?.kind === "human" ? pasted.prompt : null).toBe(
      "Use {{ nodes.a_2.output.text }} now",
    );
  });
});

describe("W9 the entry is always the trigger", () => {
  it("clears the entry when the trigger is deleted", () => {
    const s = runOn([{ type: "selectNodes", ids: ["t", "a"] }, { type: "deleteSelection" }]);
    expect(s.workflow.entry).toBe("");
  });

  it("does not use a non-trigger node as the entry", () => {
    const empty: WorkflowDraft = { name: "x", nodes: [], edges: [], entry: "" };
    const s = runOn([{ type: "addNode", node: wait("a") }], empty);
    expect(s.workflow.entry).toBe("");
    const withTrigger = reduce(s, { type: "addNode", node: trigger("go") });
    expect(withTrigger.workflow.entry).toBe("go");
  });

  it("keeps the entry on the trigger when a paste adds nodes to an empty workflow", () => {
    const empty: WorkflowDraft = { name: "x", nodes: [], edges: [], entry: "" };
    const text = copySelection(graph, ["a", "t"]) ?? "";
    const s = reduce(start(empty), { type: "paste", text });
    expect(s.workflow.entry).toBe("t");
  });

  it("follows the trigger when it is renamed", () => {
    const s = runOn([{ type: "updateNode", id: "t", node: trigger("go"), at: 0 }]);
    expect(s.workflow.entry).toBe("go");
  });
});

describe("W10 connect uses the link rules", () => {
  it("refuses an edge into a trigger", () => {
    const s = runOn([{ type: "addNode", node: wait("d"), from: "c" }]);
    expect(reduce(s, { type: "connect", source: "d", target: "t" })).toBe(s);
  });

  it("refuses a second forward input into a node that is not a join", () => {
    const s = start();
    expect(reduce(s, { type: "connect", source: "t", target: "c" })).toBe(s);
  });

  it("refuses a when label on an edge from a source that is not a router or human", () => {
    const s = start();
    expect(reduce(s, { type: "patchEdge", id: "t>a", patch: { when: "yes" } })).toBe(s);
  });
});

const linkCases = z
  .array(
    z.strictObject({
      name: z.string(),
      workflow: workflowSchema,
      expected_issue_codes: z.array(z.string()),
    }),
  )
  .parse(
    JSON.parse(readFileSync(join(import.meta.dirname, "fixtures", "link-cases.json"), "utf8")),
  );

describe("graph rules match the engine link cases", () => {
  it("has the committed cases", () => {
    expect(linkCases).toHaveLength(13);
  });

  it.each(linkCases.map((item) => [item.name, item] as const))(
    "gives the engine result for %s",
    (_name, item) => {
      expect(graphIssues(item.workflow)).toEqual(item.expected_issue_codes);
    },
  );

  const LINK_CODES = new Set(["trigger_input", "when_source", "missing_join", "cycle"]);

  it.each(linkCases.map((item) => [item.name, item] as const))(
    "canLink agrees with the engine on the edges of %s",
    (_name, item) => {
      const edges = item.workflow.edges ?? [];
      const accepted = edges.map((edge) =>
        canLink(
          { ...item.workflow, edges: edges.filter((other) => other !== edge) },
          edge.source,
          edge.target,
          { when: edge.when, loop: edge.loop === true },
        ),
      );
      const linkRule = item.expected_issue_codes.some((code) => LINK_CODES.has(code));
      if (linkRule) expect(accepted).toContain(false);
      if (item.expected_issue_codes.length === 0) expect(accepted).not.toContain(false);
    },
  );
});

describe("canLink is the one link check", () => {
  it("rejects an edge into a trigger, a self edge, an unknown node, and a duplicate", () => {
    expect(canLink(graph, "a", "t")).toBe(false);
    expect(canLink(graph, "a", "a")).toBe(false);
    expect(canLink(graph, "a", "zzz")).toBe(false);
    expect(canLink(graph, "a", "b")).toBe(false);
  });

  it("rejects a second forward input unless the target is a join", () => {
    expect(canLink(graph, "t", "c")).toBe(false);
    const withJoin: WorkflowDraft = {
      ...graph,
      nodes: [...graph.nodes, { id: "j", kind: "join" }],
      edges: [...(graph.edges ?? []), edge("a", "j")],
    };
    expect(canLink(withJoin, "b", "j")).toBe(true);
  });

  it("rejects a forward cycle and accepts a loop edge that points back", () => {
    expect(canLink(graph, "c", "a")).toBe(false);
    expect(canLink(graph, "c", "a", { loop: true })).toBe(true);
    expect(canLink(graph, "a", "c", { loop: true })).toBe(false);
  });

  it("allows when only on router and human sources", () => {
    const wf: WorkflowDraft = {
      name: "w",
      nodes: [trigger("t"), human("h", "ok"), wait("a"), wait("b")],
      edges: [edge("t", "h")],
      entry: "t",
    };
    expect(canLink(wf, "h", "a", { when: "approve" })).toBe(true);
    expect(canLink(wf, "t", "a", { when: "x" })).toBe(false);
    expect(canLabel(graph, edge("a", "b"))).toBe(false);
    expect(canLabel(wf, edge("t", "h"))).toBe(false);
  });

  it("offers every kind except trigger after a node", () => {
    expect(canAddAfter(graph, "a", "llm")).toBe(true);
    expect(canAddAfter(graph, "a", "join")).toBe(true);
    expect(canAddAfter(graph, "a", "trigger")).toBe(false);
    expect(canAddAfter(graph, "zzz", "llm")).toBe(false);
  });
});

describe("generated identifiers and clipboard identifiers", () => {
  it("caps a generated identifier at 64 characters", () => {
    const long = "n".repeat(80);
    expect(uniqueId(long, new Set()).length).toBe(64);
    const taken = new Set([long.slice(0, 64)]);
    const next = uniqueId(long, taken);
    expect(next.length).toBe(64);
    expect(next.endsWith("_2")).toBe(true);
  });

  it("rejects a clipboard payload with duplicate identifiers", () => {
    const text = JSON.stringify({ tag: "sosho.nodes", nodes: [wait("a"), wait("a")], edges: [] });
    expect(parseClipboard(text)).toBeNull();
    expect(planPaste(graph, text)).toBeNull();
  });
});

describe("W1 edits merge into one history step", () => {
  const edit = (name: string, at: number): EditorAction => ({
    type: "updateNode",
    id: "a",
    node: { ...wait("a"), name },
    at,
  });

  it("merges edits of one node within 500 milliseconds", () => {
    const s = runOn([edit("x", 1000), edit("xy", 1400), edit("xyz", 1899)]);
    expect(s.past).toHaveLength(1);
    expect(s.workflow.nodes[1]).toMatchObject({ name: "xyz" });
    expect(s.lastEdit).toEqual({ nodeId: "a", at: 1899 });
    expect(reduce(s, { type: "undo" }).workflow).toBe(s.baseline);
  });

  it("starts a new history step after the window or for another node", () => {
    expect(runOn([edit("x", 1000), edit("xy", 1501)]).past).toHaveLength(2);
    const other: EditorAction = { type: "updateNode", id: "b", node: wait("b"), at: 1100 };
    expect(runOn([edit("x", 1000), other]).past).toHaveLength(2);
  });

  it("clears lastEdit on any other action", () => {
    const s = runOn([edit("x", 1000), { type: "selectNodes", ids: ["a"] }]);
    expect(s.lastEdit).toBeNull();
    expect(runOn([edit("x", 1000), { type: "selectAll" }, edit("y", 1100)]).past).toHaveLength(2);
    expect(runOn([edit("x", 1000), { type: "undo" }]).lastEdit).toBeNull();
  });

  it("follows a renamed node", () => {
    const rename: EditorAction = { type: "updateNode", id: "a", node: wait("z"), at: 1100 };
    const s = runOn([edit("x", 1000), rename]);
    expect(s.past).toHaveLength(1);
    expect(s.lastEdit).toEqual({ nodeId: "z", at: 1100 });
  });
});

describe("loop toggle patch", () => {
  const plain: Edge = { source: "a", target: "b" };

  it("turns the loop on with the default bound and exit policy", () => {
    expect(loopPatch(plain, true)).toEqual({ loop: true, max_iterations: 3, on_limit: "exit" });
  });

  it("keeps the bound and policy that the edge already has", () => {
    expect(loopPatch({ ...plain, max_iterations: 7, on_limit: "fail" }, true)).toEqual({
      loop: true,
      max_iterations: 7,
      on_limit: "fail",
    });
  });

  it("turns the loop off with a bare flag", () => {
    expect(loopPatch({ ...plain, loop: true, max_iterations: 3, on_limit: "exit" }, false)).toEqual(
      { loop: false },
    );
  });
});

describe("browser storage", () => {
  it("owns every key under one prefix", () => {
    for (const key of [CLIPBOARD_KEY, PANEL_KEY, MUTE_KEY, SENT_INDEX_KEY, draftKey("a", 1)]) {
      expect(key.startsWith(KEY_PREFIX)).toBe(true);
    }
  });

  it("refuses a draft envelope that belongs to another workflow", () => {
    const store = memoryStore();
    saveDraft({ workflowId: "other", baseVersion: 3, workflow: base }, store);
    store.data.set(draftKey("demo", 3), store.data.get(draftKey("other", 3)) ?? "");
    expect(loadDraft("demo", 3, store)).toBeNull();
    expect(loadDraft("other", 3, store)?.workflowId).toBe("other");
  });

  it("clears every draft and the run input of a deleted workflow", () => {
    const store = memoryStore();
    saveDraft({ workflowId: "gone", baseVersion: 1, workflow: base }, store);
    saveDraft({ workflowId: "gone", baseVersion: 2, workflow: base }, store);
    saveDraft({ workflowId: "kept", baseVersion: 1, workflow: base }, store);
    saveRunInput("gone", '{"a":1}', store);
    expect(forgetWorkflow("gone", store)).toEqual({ ok: true });
    expect(loadDraft("gone", 1, store)).toBeNull();
    expect(loadDraft("gone", 2, store)).toBeNull();
    expect(loadRunInput("gone", store)).toBe("{}");
    expect(loadDraft("kept", 1, store)).not.toBeNull();
    expect(clearDraft("kept", 1, store)).toEqual({ ok: true });
  });

  it("reports a failed write instead of swallowing it", () => {
    const full: KeyValueStore = {
      ...memoryStore(),
      setItem: () => {
        throw new Error("quota exceeded");
      },
    };
    const result = saveDraft({ workflowId: "a", baseVersion: 1, workflow: base }, full);
    expect(result).toEqual({ ok: false, message: "Browser storage failed: quota exceeded." });
    expect(saveRunInput("a", "{}", full).ok).toBe(false);
    expect(rememberSentInput("r", {}, full).ok).toBe(false);
  });

  it("prunes the oldest run input records", () => {
    const store = memoryStore();
    for (let at = 0; at < MAX_SENT_RUNS + 3; at += 1) rememberSentInput(`run${at}`, { at }, store);
    expect(sentInput("run0", store)).toBeNull();
    expect(sentInput("run2", store)).toBeNull();
    expect(sentInput("run3", store)).toEqual({ at: 3 });
    expect(sentInput(`run${MAX_SENT_RUNS + 2}`, store)).toEqual({ at: MAX_SENT_RUNS + 2 });
    expect(JSON.parse(store.data.get(SENT_INDEX_KEY) ?? "[]")).toHaveLength(MAX_SENT_RUNS);
  });
});

describe("a corrupt run-sent index", () => {
  it("counts as empty and is overwritten by the next mark", () => {
    for (const corrupt of ["{not json", '{"a":1}', "[1,2]"]) {
      const store = memoryStore();
      store.setItem(SENT_INDEX_KEY, corrupt);
      expect(rememberSentInput("r1", { a: 1 }, store)).toEqual({ ok: true });
      expect(sentInput("r1", store)).toEqual({ a: 1 });
      expect(JSON.parse(store.data.get(SENT_INDEX_KEY) ?? "null")).toEqual(["r1"]);
    }
  });
});

describe("unload guard", () => {
  const leave = () => ({
    calls: 0,
    returnValue: "x",
    preventDefault() {
      this.calls += 1;
    },
  });

  it("asks the browser to confirm only when the editor is dirty", () => {
    const dirty = leave();
    unloadGuard(true)(dirty);
    expect(dirty.calls).toBe(1);
    expect(dirty.returnValue).toBe("");
    const clean = leave();
    unloadGuard(false)(clean);
    expect(clean.calls).toBe(0);
    expect(clean.returnValue).toBe("x");
  });
});

describe("W11 save sends the version the draft is based on", () => {
  it("keeps the opened version until this tab saves", () => {
    const opened = run([{ type: "addNode", node: wait("a"), from: "t" }]);
    expect(baseVersionOf(opened)).toBe(3);
    const saved = reduce(opened, { type: "markSaved", version: 5, saved: opened.workflow });
    expect(baseVersionOf(saved)).toBe(5);
  });

  it("is zero when no version is open", () => {
    expect(baseVersionOf(initialState())).toBe(0);
  });
});
