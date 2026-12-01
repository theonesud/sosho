import { describe, expect, it } from "vitest";
import { ApiError } from "../api/client";
import type { Issue, RunStatus, RunSummary, WorkflowDraft } from "../api/schema";
import { type KeyValueStore, PANEL_KEY } from "../state/storage";
import { type HudState, hudVisibility, type RunButtonInput, runButtonView } from "./hud";
import {
  checkedState,
  createRequest,
  fingerprintOf,
  loadFailure,
  refusedState,
  saveOutcome,
  shownIssues,
  UNCHECKED,
} from "./issues";
import {
  ACTIVE_RUN_TEXT,
  deleteFailure,
  hasMoreRuns,
  initialRunWindow,
  MAX_RUN_WINDOW,
  nextAfterDelete,
  RUN_PAGE,
  readCollapsed,
  runRows,
  runWindowReducer,
  sortRuns,
  sortVersions,
  writeCollapsed,
} from "./panel";

const idle: HudState = {
  runMode: false,
  editable: true,
  canUndo: false,
  canRedo: false,
  canPaste: false,
  hasSelection: false,
  selectedCount: 0,
  nodeCount: 3,
};

describe("hud visibility", () => {
  it("shows only the select tool and select all on an idle graph", () => {
    expect(hudVisibility(idle)).toEqual({
      undo: false,
      redo: false,
      copy: false,
      paste: false,
      duplicate: false,
      remove: false,
      selectAll: true,
      boxTool: true,
      history: false,
      clipboard: false,
      selection: true,
    });
  });

  it("follows history, selection, and the clipboard buffer", () => {
    const v = hudVisibility({
      ...idle,
      canUndo: true,
      canPaste: true,
      hasSelection: true,
      selectedCount: 1,
    });
    expect(v).toMatchObject({ undo: true, redo: false, copy: true, paste: true, remove: true });
    expect(v.history && v.clipboard).toBe(true);
  });

  it("shows delete for a selected edge but not copy or duplicate", () => {
    const v = hudVisibility({ ...idle, hasSelection: true });
    expect(v).toMatchObject({ remove: true, copy: false, duplicate: false, clipboard: true });
  });

  it("hides select all when the graph is empty or fully selected", () => {
    expect(hudVisibility({ ...idle, nodeCount: 0 }).selectAll).toBe(false);
    expect(hudVisibility({ ...idle, selectedCount: 3, hasSelection: true }).selectAll).toBe(false);
  });

  it("hides every edit icon in run mode and on a read-only view", () => {
    const busy = {
      ...idle,
      canUndo: true,
      canRedo: true,
      canPaste: true,
      hasSelection: true,
      selectedCount: 1,
    };
    for (const state of [
      { ...busy, runMode: true },
      { ...busy, editable: false },
    ]) {
      expect(Object.values(hudVisibility(state)).every((on) => !on)).toBe(true);
    }
  });
});

const run = (
  run_id: string,
  status: RunStatus,
  created_at: number | null,
  workflow_id: string | null = "w1",
): RunSummary => ({
  run_id,
  status,
  dbos_status: "SUCCESS",
  workflow_id,
  version: 2,
  created_at,
  updated_at: created_at,
  app_version: null,
  forked_from: null,
  parent_run_id: null,
});

describe("panel rows", () => {
  it("lists versions newest first", () => {
    const versions = [1, 3, 2].map((version) => ({ version, name: "n", created_at: "t" }));
    expect(sortVersions(versions).map((item) => item.version)).toEqual([3, 2, 1]);
  });

  it("sorts waiting runs first, then newest first", () => {
    const runs = [
      run("old", "succeeded", 1),
      run("new", "failed", 9),
      run("wait-old", "waiting", 2),
      run("wait-new", "waiting", 8),
      run("none", "running", null),
    ];
    expect(sortRuns(runs).map((item) => item.run_id)).toEqual([
      "wait-new",
      "wait-old",
      "new",
      "old",
      "none",
    ]);
  });

  it("builds run rows with the workflow name and the run status", () => {
    const names = new Map([["w1", "Daily"]]);
    const rows = runRows([run("a", "succeeded", 5), run("b", "pending", 4, "gone")], names);
    expect(rows[0]).toMatchObject({ name: "Daily", version: 2, status: "succeeded" });
    expect(rows[1]).toMatchObject({ name: "Deleted workflow", status: "pending" });
  });
});

const runPage = (count: number) =>
  Array.from({ length: count }, (_, at) => run(`r${at}`, "succeeded", at));

describe("W5 run list window", () => {
  it("grows the window, refetches it whole, and takes hasMore from the last fetch", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: runPage(RUN_PAGE),
    });
    expect(hasMoreRuns(first)).toBe(true);
    const growing = runWindowReducer(first, { type: "grow" });
    expect(growing.limit).toBe(RUN_PAGE * 2);
    expect(growing.pending).toBe("grow");
    const done = runWindowReducer(growing, {
      type: "loaded",
      generation: growing.generation,
      items: runPage(RUN_PAGE + 3),
    });
    expect(done.items).toHaveLength(RUN_PAGE + 3);
    expect(hasMoreRuns(done)).toBe(false);
  });

  it("discards a late response from an older generation", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: runPage(RUN_PAGE),
    });
    const growing = runWindowReducer(first, { type: "grow" });
    const late = runWindowReducer(growing, { type: "loaded", generation: 0, items: runPage(2) });
    expect(late).toBe(growing);
    const refetched = runWindowReducer(growing, { type: "refetch" });
    const stale = runWindowReducer(refetched, {
      type: "loaded",
      generation: growing.generation,
      items: runPage(1),
    });
    expect(stale).toBe(refetched);
  });
});

describe("W5 run list window failures", () => {
  it("keeps the loaded runs and the old window when growing fails", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: runPage(RUN_PAGE),
    });
    const growing = runWindowReducer(first, { type: "grow" });
    const failed = runWindowReducer(growing, {
      type: "failed",
      generation: growing.generation,
      message: "down",
    });
    expect(failed.items).toHaveLength(RUN_PAGE);
    expect(failed.limit).toBe(RUN_PAGE);
    expect(failed.error).toBe("down");
    expect(hasMoreRuns(failed)).toBe(true);
  });

  it("stops growing at the engine limit", () => {
    let state = initialRunWindow();
    for (let at = 0; at < 10; at += 1) state = runWindowReducer(state, { type: "grow" });
    expect(state.limit).toBe(MAX_RUN_WINDOW);
    const full = runWindowReducer(state, {
      type: "loaded",
      generation: state.generation,
      items: runPage(MAX_RUN_WINDOW),
    });
    expect(hasMoreRuns(full)).toBe(false);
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

describe("panel state", () => {
  it("is open by default and remembers the choice", () => {
    const store = memoryStore();
    expect(readCollapsed(store)).toBe(false);
    writeCollapsed(true, store);
    expect(store.data.get(PANEL_KEY)).toBe("1");
    expect(readCollapsed(store)).toBe(true);
    writeCollapsed(false, store);
    expect(readCollapsed(store)).toBe(false);
  });

  it("ignores the collapsed value of the old default key", () => {
    const store = memoryStore();
    store.setItem("sosho.panel.collapsed", "1");
    expect(PANEL_KEY).not.toBe("sosho.panel.collapsed");
    expect(readCollapsed(store)).toBe(false);
  });

  it("stays open when storage is missing", () => {
    expect(readCollapsed(null)).toBe(false);
    expect(() => writeCollapsed(true, null)).not.toThrow();
  });

  it("opens the next workflow after a delete, else the previous, else none", () => {
    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(nextAfterDelete(items, "b")).toBe("c");
    expect(nextAfterDelete(items, "c")).toBe("b");
    expect(nextAfterDelete([{ id: "a" }], "a")).toBeNull();
    expect(nextAfterDelete(items, "z")).toBeNull();
  });

  it("explains a 409 delete failure", () => {
    const busy = new ApiError({ kind: "conflict", status: 409, message: "run r1 is not finished" });
    expect(deleteFailure(busy)).toBe(ACTIVE_RUN_TEXT);
    expect(deleteFailure(busy)).not.toContain("r1");
    expect(deleteFailure(new Error("boom"))).toBe("boom");
  });
});

const base: RunButtonInput = {
  runMode: false,
  status: null,
  latest: 3,
  dirty: false,
  inputError: null,
  starting: false,
  busy: false,
};

describe("run button view", () => {
  it("saves and runs the current edit in edit mode", () => {
    expect(runButtonView(base)).toEqual({
      kind: "run",
      label: "Run",
      tip: "Runs the saved version.",
      disabled: false,
    });
    expect(runButtonView({ ...base, dirty: true })).toEqual({
      kind: "run",
      label: "Save and run",
      tip: "Saves the current edit as a new version, then runs it.",
      disabled: false,
    });

    expect(runButtonView({ ...base, starting: true }).disabled).toBe(true);
  });

  it("is disabled until a version is saved or when the input is bad", () => {
    expect(runButtonView({ ...base, latest: null })).toMatchObject({
      disabled: true,
      tip: "Save first",
    });
    expect(runButtonView({ ...base, inputError: "Bad JSON" })).toMatchObject({
      disabled: true,
      tip: "Bad JSON",
    });
  });

  it("cancels an active run and offers edit for an ended run", () => {
    for (const status of ["pending", "running", "waiting"] as const) {
      expect(runButtonView({ ...base, runMode: true, status }).kind).toBe("cancel");
    }
    for (const status of ["succeeded", "failed", "cancelled"] as const) {
      expect(runButtonView({ ...base, runMode: true, status })).toMatchObject({
        kind: "edit",
        label: "Edit",
        disabled: false,
      });
    }
    expect(runButtonView({ ...base, runMode: true, status: "running", busy: true }).disabled).toBe(
      true,
    );
  });
});

const draftOf = (name: string): WorkflowDraft => ({
  name,
  nodes: [{ id: "t", kind: "trigger" }],
  entry: "t",
});
const issue = (code: string): Issue => ({ code, message: code, node: null, severity: "error" });

describe("issue freshness", () => {
  const draft = draftOf("a");
  const print = fingerprintOf(draft);

  it("shows validation issues only for the same workflow and draft", () => {
    const state = checkedState("w1", print, [issue("x")]);
    expect(shownIssues(state, UNCHECKED, "w1", print)).toEqual([issue("x")]);
    expect(shownIssues(state, UNCHECKED, "w2", print)).toEqual([]);
    expect(shownIssues(state, UNCHECKED, "w1", fingerprintOf(draftOf("b")))).toEqual([]);
  });

  it("drops the refused issues of a draft that changed or a workflow that closed", () => {
    const refused = refusedState("w1", print, [issue("r")]);
    expect(shownIssues(UNCHECKED, refused, "w1", print)).toEqual([issue("r")]);
    expect(shownIssues(UNCHECKED, refused, "w1", fingerprintOf(draftOf("b")))).toEqual([]);
    expect(shownIssues(UNCHECKED, refused, "w2", print)).toEqual([]);
  });

  it("lets a clean validation of the same draft clear refused issues", () => {
    const refused = refusedState("w1", print, [issue("r")]);
    expect(shownIssues(checkedState("w1", print, []), refused, "w1", print)).toEqual([]);
  });
});

describe("save outcome", () => {
  it("maps a version conflict to the reload action", () => {
    const error = new ApiError({ kind: "conflict", message: "stale", currentVersion: 5 });
    expect(saveOutcome(error)).toEqual({ kind: "conflict", currentVersion: 5 });
  });

  it("maps a refused draft to issues and anything else to a message", () => {
    const issues = [issue("cycle")];
    const refused = new ApiError({ kind: "validation", message: "bad", issues });
    expect(saveOutcome(refused)).toEqual({ kind: "refused", issues, message: null });
    const bare = new ApiError({ kind: "validation", message: "bad" });
    expect(saveOutcome(bare)).toEqual({ kind: "refused", issues: [], message: "bad" });
    expect(saveOutcome(new Error("boom"))).toEqual({ kind: "failed", message: "boom" });
  });
});

describe("create request", () => {
  it("sends the first draft in the same body as the workflow identity", () => {
    expect(createRequest("w1", "Flow", draftOf("old"))).toEqual({
      id: "w1",
      name: "Flow",
      draft: draftOf("Flow"),
    });
  });
});

describe("workflow load failure", () => {
  const missing = new ApiError({
    kind: "not_found",
    message: "workflow wf-x not found",
    status: 404,
  });
  const broken = new ApiError({ kind: "http", message: "HTTP 500", status: 500 });

  it("shows the not-found state and no toast text for a missing workflow", () => {
    expect(loadFailure(missing, null)).toEqual({ missing: true, message: null });
    expect(loadFailure(null, missing)).toEqual({ missing: true, message: null });
  });

  it("keeps the toast text for other failures and for no failure", () => {
    expect(loadFailure(broken, null)).toEqual({ missing: false, message: "HTTP 500" });
    expect(loadFailure(null, null)).toEqual({ missing: false, message: null });
  });
});
