import { describe, expect, it } from "vitest";
import { ApiError } from "../../../shell/api/http";
import type { Workflow, WorkflowSummary } from "../model/schema/workflow";
import { endNode, makeWorkflow, plain, startNode } from "../model/test-support";
import {
  createdRoute,
  createFree,
  homeRedirectTarget,
  isWorkflowMissing,
  listWithout,
  NO_FREE_NAME_TEXT,
  routeAfterDelete,
  runCreate,
  takenIds,
  withId,
} from "./action-rules";

const summary = (id: string): WorkflowSummary => ({
  id,
  name: id,
  description: "",
  created_at: "2026-01-01T00:00:00Z",
  latest_version: 1,
  waiting_runs: 0,
});
const clash = () => new ApiError(409, "conflict", "exists", null, []);
const WORKFLOW = plain(makeWorkflow([startNode("s", []), endNode("e", [])]));

describe("J15 workflow create and delete decisions", () => {
  it("picks a free id, routes after create and delete, and keeps other failures", async () => {
    const items = [summary("a"), summary("b"), summary("c")];
    expect(takenIds(items)).toEqual(new Set(["a", "b", "c"]));
    expect(routeAfterDelete(items, "a")).toMatchObject({ kind: "workflow", id: "b" });
    expect(routeAfterDelete(items, "c")).toMatchObject({ kind: "workflow", id: "b" });
    expect(routeAfterDelete([summary("a")], "a")).toEqual({ kind: "home", runId: null });
    expect(routeAfterDelete(items, "zzz")).toEqual({ kind: "home", runId: null });
    expect(createdRoute("x")).toMatchObject({ id: "x", version: 1 });
    expect(withId(WORKFLOW, "new").id).toBe("new");

    const taken = new Set(["new_workflow"]);
    const made = await createFree("New workflow", "New workflow", taken, async (id, name) => ({
      id,
      name,
    }));
    expect(made).toEqual({ id: "new_workflow_2", name: "New workflow" });

    const afterClash = await createFree("w", "W", new Set(), async (id) => {
      if (id === "w") throw clash();
      return { id };
    });
    expect(afterClash).toEqual({ id: "w_2" });

    await expect(createFree("w", "W", new Set(), () => Promise.reject(clash()))).rejects.toThrow(
      NO_FREE_NAME_TEXT,
    );
    const down = new ApiError(500, "boom", "down", null, []);
    await expect(createFree("w", "W", new Set(), () => Promise.reject(down))).rejects.toBe(down);

    const make = async (id: string) => ({ id });
    const sent: (Workflow | null)[] = [];
    const blank = await runCreate("New workflow", "New workflow", new Set(), {
      content: null,
      make: async (id, _name, workflow) => {
        sent.push(workflow);
        return { id };
      },
    });
    expect(blank).toMatchObject({ id: "new_workflow", version: 1 });
    expect(sent).toEqual([null]);

    const imported = await runCreate("copy", "Copy", new Set(["copy"]), {
      content: async () => WORKFLOW,
      make: async (id, _name, workflow) => {
        sent.push(workflow);
        return { id };
      },
    });
    expect(imported).toMatchObject({ id: "copy_2", version: 1 });
    expect(sent[1]?.id).toBe("copy_2");

    await expect(
      runCreate("x", "X", new Set(), {
        content: () => Promise.reject(new Error("The file is not valid JSON.")),
        make,
      }),
    ).rejects.toThrow("The file is not valid JSON.");
    await expect(
      runCreate("x", "X", new Set(), {
        content: async () => WORKFLOW,
        make: () => Promise.reject(new Error("create failed")),
      }),
    ).rejects.toThrow("create failed");
  });
});

describe("J17 a new workflow is not missing while the list reloads", () => {
  it("reports missing only after a settled list lacks the open workflow", () => {
    const stale = [summary("a")];
    const base = { workflowId: "new", runId: null, items: stale, loading: false };
    expect(isWorkflowMissing(base)).toBe(true);
    expect(isWorkflowMissing({ ...base, loading: true })).toBe(false);
    expect(isWorkflowMissing({ ...base, items: null })).toBe(false);
    expect(isWorkflowMissing({ ...base, runId: "r1" })).toBe(false);
    expect(isWorkflowMissing({ ...base, workflowId: null })).toBe(false);
    expect(isWorkflowMissing({ ...base, items: [...stale, summary("new")] })).toBe(false);
  });

  it("picks the next route from a list without deleted workflows", () => {
    const items = [summary("a"), summary("b"), summary("c")];
    const left = listWithout(items, ["b"]);
    expect(left.map((item) => item.id)).toEqual(["a", "c"]);
    expect(routeAfterDelete(listWithout(items, ["b"]), "c")).toMatchObject({ id: "a" });
    expect(routeAfterDelete(listWithout(items, ["a", "b"]), "c")).toEqual({
      kind: "home",
      runId: null,
    });
  });
});

describe("J19 workflow home opens the last opened workflow", () => {
  it("picks the remembered id, then the newest, and stays home on an empty list", () => {
    const older = { ...summary("a"), created_at: "2026-01-01T00:00:00Z" };
    const newer = { ...summary("b"), created_at: "2026-02-01T00:00:00Z" };
    const items = [older, newer];
    expect(homeRedirectTarget("a", "home", null)).toBeNull();
    expect(homeRedirectTarget("a", "home", items)).toBe("a");
    expect(homeRedirectTarget("deleted", "home", items)).toBe("b");
    expect(homeRedirectTarget(null, "home", items)).toBe("b");
    expect(homeRedirectTarget("a", "home", [])).toBeNull();
    expect(homeRedirectTarget("a", "workflow", items)).toBeNull();
  });
});
