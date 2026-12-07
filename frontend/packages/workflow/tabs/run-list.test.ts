/** @vitest-environment jsdom */
import { describe, expect, it } from "vitest";
import { PANEL_KEY, readCollapsed, writeCollapsed } from "../../../shell/lib/storage";
import { ApiError } from "../api/client";
import type { RunRecord } from "../model/schema/run";
import { deleteFailure } from "./action-rules";
import { nextAfterDelete } from "./ids";
import {
  hasMoreRuns,
  initialRunWindow,
  MAX_RUN_WINDOW,
  RUN_PAGE,
  runRows,
  runWindowReducer,
  sortVersions,
} from "./run-list";
import { newWaitingIds, waitingLabel } from "./waiting";

const run = (id: string, status: RunRecord["status"], at: string, workflow = "w1"): RunRecord => ({
  id,
  workflow_id: workflow,
  version: 2,
  status,
  inputs: {},
  outputs: {},
  error: null,
  failed_node: null,
  started_at: at,
  finished_at: null,
  parent_run_id: null,
  parent_node_id: null,
});
const page = (count: number) =>
  Array.from({ length: count }, (_, at) => run(`r${at}`, "done", "2026-12-04T10:00:00Z"));

describe("panel rows", () => {
  it("lists versions newest first", () => {
    const entries = [1, 3, 2].map((version) => ({ version, created_at: `t${version}` }));
    expect(sortVersions(entries).map((entry) => entry.created_at)).toEqual(["t3", "t2", "t1"]);
  });

  it("puts waiting runs first, then newest first, with the workflow name and status", () => {
    const rows = runRows(
      [
        run("old", "done", "2026-12-04T09:00:00Z"),
        run("new", "failed", "2026-12-04T11:00:00Z", "gone"),
        run("hold", "running", "2026-12-04T08:00:00Z"),
      ],
      new Map([["w1", "Demo"]]),
      new Set(["hold"]),
    );
    expect(rows.map((row) => row.runId)).toEqual(["hold", "new", "old"]);
    expect(rows.map((row) => row.status)).toEqual(["waiting", "failed", "succeeded"]);
    expect(rows.map((row) => row.name)).toEqual(["Demo", "Deleted workflow", "Demo"]);
  });
});

describe("run list window", () => {
  it("grows the window, refetches it whole, and takes hasMore from the last fetch", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: page(RUN_PAGE),
    });
    expect(hasMoreRuns(first)).toBe(true);
    const growing = runWindowReducer(first, { type: "grow" });
    expect(growing.limit).toBe(RUN_PAGE * 2);
    const done = runWindowReducer(growing, {
      type: "loaded",
      generation: growing.generation,
      items: page(RUN_PAGE + 3),
    });
    expect(done.items).toHaveLength(RUN_PAGE + 3);
    expect(hasMoreRuns(done)).toBe(false);
  });

  it("discards a late response and keeps the window when growing fails", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: page(RUN_PAGE),
    });
    const growing = runWindowReducer(first, { type: "grow" });
    expect(runWindowReducer(growing, { type: "loaded", generation: 0, items: page(2) })).toBe(
      growing,
    );
    const failed = runWindowReducer(growing, {
      type: "failed",
      generation: growing.generation,
      message: "down",
    });
    expect(failed.items).toHaveLength(RUN_PAGE);
    expect(failed.limit).toBe(RUN_PAGE);
    expect(failed.error).toBe("down");
    expect(failed.errorFrom).toBe("grow");
  });

  it("tells a failed refresh from a failed load more", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: page(RUN_PAGE),
    });
    const refetching = runWindowReducer(first, { type: "refetch" });
    const failed = runWindowReducer(refetching, {
      type: "failed",
      generation: refetching.generation,
      message: "offline",
    });
    expect(failed).toMatchObject({ error: "offline", errorFrom: "refresh" });
    expect(runWindowReducer(failed, { type: "grow" }).errorFrom).toBeNull();
  });

  it("stops growing at the limit", () => {
    let state = initialRunWindow();
    for (let at = 0; at < 10; at += 1) state = runWindowReducer(state, { type: "grow" });
    expect(state.limit).toBe(MAX_RUN_WINDOW);
  });
});

describe("J10 workspace run list", () => {
  it("lists versions newest first and runs with waiting first, then newest first", () => {
    const entries = [1, 3, 2].map((version) => ({ version, created_at: `t${version}` }));
    expect(sortVersions(entries).map((entry) => entry.created_at)).toEqual(["t3", "t2", "t1"]);
    const rows = runRows(
      [
        run("old", "done", "2026-12-04T09:00:00Z"),
        run("new", "failed", "2026-12-04T11:00:00Z", "gone"),
        run("hold", "running", "2026-12-04T08:00:00Z"),
      ],
      new Map([["w1", "Demo"]]),
      new Set(["hold"]),
    );
    expect(rows.map((row) => row.runId)).toEqual(["hold", "new", "old"]);
    expect(rows.map((row) => row.status)).toEqual(["waiting", "failed", "succeeded"]);
    expect(rows.map((row) => row.name)).toEqual(["Demo", "Deleted workflow", "Demo"]);
  });

  it("grows the window, refetches it whole, drops a late response, and keeps it when growing fails", () => {
    const first = runWindowReducer(initialRunWindow(), {
      type: "loaded",
      generation: 0,
      items: page(RUN_PAGE),
    });
    expect(hasMoreRuns(first)).toBe(true);
    const growing = runWindowReducer(first, { type: "grow" });
    expect(growing.limit).toBe(RUN_PAGE * 2);
    expect(runWindowReducer(growing, { type: "loaded", generation: 0, items: page(2) })).toBe(
      growing,
    );
    const failed = runWindowReducer(growing, {
      type: "failed",
      generation: growing.generation,
      message: "down",
    });
    expect(failed.items).toHaveLength(RUN_PAGE);
    expect(failed.limit).toBe(RUN_PAGE);
    expect(failed.error).toBe("down");
    const done = runWindowReducer(growing, {
      type: "loaded",
      generation: growing.generation,
      items: page(RUN_PAGE + 3),
    });
    expect(done.items).toHaveLength(RUN_PAGE + 3);
    expect(hasMoreRuns(done)).toBe(false);
    let state = initialRunWindow();
    for (let at = 0; at < 10; at += 1) state = runWindowReducer(state, { type: "grow" });
    expect(state.limit).toBe(MAX_RUN_WINDOW);
  });

  it("reads the panel choice without storage and explains a delete", () => {
    expect(readCollapsed(null)).toBe(false);
    expect(() => writeCollapsed(true, null)).not.toThrow();
    try {
      writeCollapsed(true, window.localStorage);
      expect(readCollapsed(window.localStorage)).toBe(true);
    } finally {
      window.localStorage.removeItem(PANEL_KEY);
    }

    const items = [{ id: "a" }, { id: "b" }, { id: "c" }];
    expect(nextAfterDelete(items, "a")).toBe("b");
    expect(nextAfterDelete(items, "c")).toBe("b");
    expect(nextAfterDelete([{ id: "a" }], "a")).toBeNull();
    const conflict = new ApiError(409, "conflict", "x", null, []);
    expect(deleteFailure(conflict)).toBe(
      "This workflow has an active run. Cancel the run, then delete the workflow.",
    );
    expect(deleteFailure(new Error("boom"))).toBe("boom");
  });

  it("finds new waiting runs only after the first poll", () => {
    expect(newWaitingIds(null, ["a"])).toEqual([]);
    expect(newWaitingIds(new Set(["a"]), ["a", "b"])).toEqual(["b"]);
    expect(waitingLabel(1)).toBe("1 run waits for you");
    expect(waitingLabel(2)).toBe("2 runs wait for you");
  });
});
