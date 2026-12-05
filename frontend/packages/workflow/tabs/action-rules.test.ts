import { describe, expect, it } from "vitest";
import { ApiError } from "../../../shell/api/http";
import type { WorkflowSummary } from "../model/schema/workflow";
import { endNode, makeWorkflow, startNode } from "../model/test-support";
import {
  createdRoute,
  createFree,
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
});
const clash = () => new ApiError(409, "conflict", "exists", null, []);
const WORKFLOW = makeWorkflow([startNode("s", []), endNode("e", [])]);

describe("J15 workflow create and delete decisions", () => {
  it("picks a free id, routes after create and delete, and keeps other failures", async () => {
    const items = [summary("a"), summary("b"), summary("c")];
    expect(takenIds(items)).toEqual(new Set(["a", "b", "c"]));
    expect(routeAfterDelete(items, "a")).toMatchObject({ kind: "workflow", id: "b" });
    expect(routeAfterDelete(items, "c")).toMatchObject({ kind: "workflow", id: "b" });
    expect(routeAfterDelete([summary("a")], "a")).toEqual({ kind: "home", runId: null });
    expect(routeAfterDelete(items, "zzz")).toEqual({ kind: "home", runId: null });
    expect(createdRoute("x", false)).toMatchObject({ id: "x", version: null });
    expect(createdRoute("x", true)).toMatchObject({ id: "x", version: 1 });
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
    const blank = await runCreate("New workflow", "New workflow", new Set(), {
      content: null,
      make,
      save: () => Promise.reject(new Error("must not save")),
    });
    expect(blank).toMatchObject({ id: "new_workflow", version: null });

    const imported = await runCreate("copy", "Copy", new Set(["copy"]), {
      content: async () => WORKFLOW,
      make,
      save: async (id, workflow) => (workflow.id === id ? "ok" : Promise.reject(new Error("id"))),
    });
    expect(imported).toMatchObject({ id: "copy_2", version: 1 });

    await expect(
      runCreate("x", "X", new Set(), {
        content: () => Promise.reject(new Error("The file is not valid JSON.")),
        make,
        save: async () => "ok",
      }),
    ).rejects.toThrow("The file is not valid JSON.");
    await expect(
      runCreate("x", "X", new Set(), {
        content: async () => WORKFLOW,
        make,
        save: () => Promise.reject(new Error("save failed")),
      }),
    ).rejects.toThrow("save failed");
  });
});
