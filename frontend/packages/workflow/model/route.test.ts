import { describe, expect, it } from "vitest";
import { formatRoute, parseRoute, workflowRoutes } from "./route";

describe("J9 workspace routes", () => {
  it("parses known paths and the run query, and formats routes so that parse inverts format", () => {
    expect(parseRoute("/workflows", "")).toEqual({ kind: "home", runId: null });
    expect(parseRoute("/workflows", "?run=r1")).toEqual({ kind: "home", runId: "r1" });
    expect(parseRoute("/workflow/w/a-b/", "?run=r%201")).toEqual({
      kind: "workflow",
      id: "a-b",
      version: null,
      runId: "r 1",
      node: null,
    });
    expect(parseRoute("/workflow/w/a", "?v=3&run=r1")).toEqual({
      kind: "workflow",
      id: "a",
      version: 3,
      runId: "r1",
      node: null,
    });
    expect(parseRoute("/workflow/w/a", "?v=0")).toMatchObject({ version: null });
    expect(parseRoute("/workflow/w/a", "?v=x")).toMatchObject({ version: null });
    expect(parseRoute("/workflow/w/x/y", "")).toEqual({ kind: "not-found" });
    expect(parseRoute("/", "")).toEqual({ kind: "not-found" });

    const split = (url: string) => {
      const [path = "", query = ""] = url.split("?");
      return parseRoute(path, query ? `?${query}` : "");
    };
    const both = { kind: "workflow", id: "a b", version: 2, runId: "r/1", node: null } as const;
    expect(formatRoute(both)).toBe("/workflow/w/a%20b?v=2&run=r%2F1");
    expect(split(formatRoute(both))).toEqual(both);
    const latest = { kind: "workflow", id: "a", version: null, runId: null, node: null } as const;
    expect(formatRoute(latest)).toBe("/workflow/w/a");
    expect(formatRoute({ ...latest, version: 4 })).toBe("/workflow/w/a?v=4");

    expect(workflowRoutes.parse("/nope", "")).toBeNull();
    expect(workflowRoutes.parse("/workflow/w/a/b", "")).toBeNull();
    expect(workflowRoutes.parse("/workflows", "")).toEqual({ kind: "home", runId: null });
    expect(workflowRoutes.parse("/workflow/w/a", "")).toMatchObject({ kind: "workflow", id: "a" });
  });

  it("keeps the node only with a run, drops bad ids, and round trips every route kind", () => {
    const withNode = { kind: "workflow", id: "a", version: 2, runId: "r1", node: "n 1" } as const;
    expect(formatRoute(withNode)).toBe("/workflow/w/a?v=2&run=r1&node=n%201");
    expect(parseRoute("/workflow/w/a", "?v=2&run=r1&node=n%201")).toEqual(withNode);
    expect(formatRoute({ ...withNode, runId: null })).toBe("/workflow/w/a?v=2");
    expect(formatRoute({ kind: "home", runId: "r 1" })).toBe("/workflows?run=r%201");
    expect(formatRoute({ kind: "home", runId: null })).toBe("/workflows");
    expect(parseRoute("/workflows", "?run=r%201")).toEqual({ kind: "home", runId: "r 1" });
    expect(formatRoute({ kind: "not-found" })).toBe("/");
    expect(parseRoute("/workflow/w/%E0%A4%A", "")).toEqual({ kind: "not-found" });
    expect(parseRoute("", "")).toEqual({ kind: "not-found" });
    expect(parseRoute("/workflow/w/a", "?v=1.5")).toMatchObject({ version: null });
    expect(workflowRoutes.format({ kind: "not-found" })).toBeNull();
    expect(workflowRoutes.format({ kind: "elsewhere" })).toBeNull();
    expect(workflowRoutes.format(withNode)).toBe("/workflow/w/a?v=2&run=r1&node=n%201");
    expect(workflowRoutes.home).toEqual({ kind: "home", runId: null });
  });
});
