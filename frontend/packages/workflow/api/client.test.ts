import { describe, expect, it } from "vitest";
import { ApiError, failureOf } from "../../../shell/api/http";
import { seedWorkflow } from "../model/workflow-ops";
import { calls, codeProblems, inputProblems, replyProblems, workflowProblems } from "./client";

const workflow = seedWorkflow("w a");

describe("J11 workflow api calls", () => {
  it("builds the method, path, and body of every call, then reads problems from errors", () => {
    expect(calls.listWorkflows()).toEqual({ method: "GET", path: "/workflows" });
    expect(calls.createWorkflow("a", "A")).toEqual({
      method: "POST",
      path: "/workflows",
      body: { id: "a", name: "A" },
    });
    expect(calls.renameWorkflow("a/b", "B")).toEqual({
      method: "PATCH",
      path: "/workflows/a%2Fb",
      body: { name: "B" },
    });
    expect(calls.deleteWorkflow("a b")).toEqual({ method: "DELETE", path: "/workflows/a%20b" });
    expect(calls.listAllRuns(20).path).toBe("/runs?limit=20");
    expect(calls.latest("a b").path).toBe("/workflows/a%20b/latest");
    expect(calls.version("a", 3).path).toBe("/workflows/a/versions/3");
    const ported = {
      ...workflow,
      nodes: workflow.nodes.map((n) => ({ ...n, inputs: [], outputs: [] })),
    };
    expect(calls.check(ported)).toEqual({
      method: "POST",
      path: "/check",
      body: { workflow: { ...workflow, schema: 3 } },
    });
    expect(calls.renameNode(workflow, "start", "Begin")).toEqual({
      method: "POST",
      path: "/rename-node",
      body: { workflow: { ...workflow, schema: 3 }, node: "start", title: "Begin" },
    });
    expect(calls.versions("a").path).toBe("/workflows/a/versions");
    expect(calls.summary("a").path).toBe("/workflows/a");
    expect(calls.save("w a", workflow, 4)).toEqual({
      method: "POST",
      path: "/workflows/w%20a/versions",
      body: { workflow: { ...workflow, schema: 3 }, base_version: 4 },
    });
    expect(calls.library()).toEqual({ method: "GET", path: "/catalog/library" });
    for (const name of ["roles", "skills", "prompts", "tools"] as const) {
      expect(calls[name]()).toEqual({ method: "GET", path: `/catalog/${name}` });
    }
    expect(calls.parseCode("x=1")).toEqual({
      method: "POST",
      path: "/library/code/parse",
      body: { code: "x=1" },
    });
    expect(calls.saveCode("i", "n", "d", "c")).toEqual({
      method: "POST",
      path: "/library/code",
      body: { id: "i", name: "n", description: "d", code: "c" },
    });
    expect(calls.codeVersion("i d", 2).path).toBe("/library/code/i%20d/versions/2");
    expect(calls.startRun("a b", 2, { x: 1 })).toEqual({
      method: "POST",
      path: "/workflows/a%20b/runs",
      body: { version: 2, inputs: { x: 1 } },
    });
    expect(calls.listRuns("a")).toEqual({ method: "GET", path: "/workflows/a/runs?limit=50" });
    expect(calls.run("r/1")).toEqual({ method: "GET", path: "/runs/r%2F1" });
    expect(calls.cancelRun("r1")).toEqual({ method: "POST", path: "/runs/r1/cancel", body: {} });
    expect(calls.resumeRun("r1")).toEqual({ method: "POST", path: "/runs/r1/resume", body: {} });
    expect(calls.rerun("r1", "n 1")).toEqual({
      method: "POST",
      path: "/runs/r1/nodes/n%201/rerun",
      body: {},
    });
    expect(calls.runRequests("r1")).toEqual({ method: "GET", path: "/runs/r1/human/requests" });
    expect(calls.pendingRequests()).toEqual({ method: "GET", path: "/human/requests" });
    expect(calls.reply("q1", { a: "b" })).toEqual({
      method: "POST",
      path: "/human/requests/q1/reply",
      body: { values: { a: "b" } },
    });
    expect(calls.reject("q1")).toEqual({
      method: "POST",
      path: "/human/requests/q1/reject",
      body: {},
    });

    const invalid = failureOf(
      422,
      JSON.stringify({
        error: {
          code: "workflow_invalid",
          message: "bad",
          problems: [{ code: "c", message: "m", node: "n" }, 5],
        },
      }),
    );
    expect(workflowProblems(invalid)).toEqual([]);
    const good = new ApiError(422, "workflow_invalid", "bad", null, [{ code: "c", message: "m" }]);
    expect(workflowProblems(good)).toEqual([
      {
        code: "c",
        message: "m",
        node: null,
        port: null,
        wire: null,
        field: null,
        severity: "error",
      },
    ]);
    const texts = new ApiError(
      422,
      "code_invalid",
      "bad",
      null,
      ["a", "b"],
      [{ port: "p", message: "m" }],
    );
    expect(codeProblems(texts)).toEqual(["a", "b"]);
    expect(replyProblems(texts)).toEqual(["a", "b"]);
    expect(inputProblems(texts)).toEqual([{ port: "p", message: "m" }]);
    expect(codeProblems(good)).toEqual([]);
    expect(inputProblems(good)).toEqual([]);
  });
});
