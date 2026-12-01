import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { z } from "zod";
import {
  ApiError,
  compareEventIds,
  createWorkflow,
  type FetchState,
  fetchReducer,
  getRun,
  idleState,
  issuesFromDetail,
  openRunEvents,
  parseRunEvent,
  saveVersion,
} from "./client";
import { API_PATHS } from "./paths";
import {
  catalog,
  health,
  isRecord,
  jsonValue,
  node,
  pendingHuman,
  progressSnapshot,
  runDetail,
  runEvent,
  runRef,
  runSummary,
  scheduleInfo,
  stepSummary,
  triggerInfo,
  triggerWebhook,
  validateResponse,
  versionSummary,
  workflow,
  workflowSummary,
} from "./schema";

const FIXTURES = join(import.meta.dirname, "fixtures");
const schemas: Readonly<Record<string, z.ZodType>> = {
  catalog,
  health,
  "pending-human": pendingHuman,
  "progress-snapshot": progressSnapshot,
  "run-detail": runDetail,
  "run-event-node-failed": runEvent,
  "run-event-node-finished": runEvent,
  "run-event-node-started": runEvent,
  "run-event-run-finished": runEvent,
  "run-event-run-started": runEvent,
  "run-ref": runRef,
  "run-summary": runSummary,
  "schedule-info": scheduleInfo,
  "step-summary": stepSummary,
  "trigger-state": triggerInfo,
  "validate-response": validateResponse,
  "version-summary": versionSummary,
  "webhook-state": triggerWebhook,
  workflow,
  "workflow-summary": workflowSummary,
};

function fixture(name: string): unknown {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8"));
}

function fields(name: string): Record<string, unknown> {
  const value = fixture(name);
  if (!isRecord(value)) throw new Error(`fixture ${name} is not an object`);
  return { ...value };
}

describe("response fixtures", () => {
  const names = readdirSync(FIXTURES)
    .filter((file) => file.endsWith(".json"))
    .map((file) => file.slice(0, -".json".length));

  it("has a schema for every committed fixture and a fixture for every schema", () => {
    expect([...names].sort()).toEqual(Object.keys(schemas).sort());
  });

  it.each(names)("parses %s with the strict schema", (name) => {
    const schema = schemas[name];
    expect(schema).toBeDefined();
    const result = schema?.safeParse(fixture(name));
    expect(result?.error?.issues ?? []).toEqual([]);
  });

  it("rejects a field that the engine does not send", () => {
    expect(runDetail.safeParse({ ...fields("run-detail"), extra: 1 }).success).toBe(false);
    const flow = fields("workflow");
    const policy = { ...(isRecord(flow.policy) ? flow.policy : {}), extra: 1 };
    expect(workflow.safeParse({ ...flow, policy }).success).toBe(false);
  });

  it("rejects an unknown human action and a router branch with an extra key", () => {
    const pending = { ...fields("pending-human"), actions: ["approve", "shout"] };
    expect(pendingHuman.safeParse(pending).success).toBe(false);
    const router = {
      id: "r",
      kind: "router",
      branches: [{ name: "b", when: { path: "x", op: "truthy" }, extra: 1 }],
    };
    expect(node.safeParse(router).success).toBe(false);
    expect(node.safeParse({ id: "r", kind: "bogus" }).success).toBe(false);
    expect(node.safeParse({ id: "x", kind: "llm", role: "r" }).success).toBe(false);
  });

  it("accepts only json values", () => {
    expect(jsonValue.safeParse({ a: [1, "b", null, { c: true }] }).success).toBe(true);
    expect(jsonValue.safeParse({ a: undefined }).success).toBe(false);
    expect(jsonValue.safeParse(Number.NaN).success).toBe(false);
  });
});

function envelope(
  code: string,
  message: string,
  issues: readonly unknown[] = [],
  extra: Record<string, unknown> = {},
): unknown {
  return { error: { code, message, issues, ...extra } };
}

function reply(status: number, body: unknown): void {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(text, { status })));
}

async function failure(call: () => Promise<unknown>): Promise<ApiError> {
  const caught = await call().then(
    () => null,
    (error: unknown) => error,
  );
  if (!(caught instanceof ApiError)) throw new Error("expected an ApiError");
  return caught;
}

const draft = {
  name: "d",
  nodes: [
    { id: "t", kind: "trigger" },
    { id: "r", kind: "router", branches: [] },
  ],
  entry: "t",
} as const;

describe("api errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps a failed connection to network", async () => {
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("fetch failed")));
    const error = await failure(() => getRun("r1"));
    expect(error.kind).toBe("network");
    expect(error.status).toBeNull();
    expect(error.cause).toBeInstanceOf(TypeError);
  });

  it("maps 409 to conflict and other statuses to http", async () => {
    reply(409, envelope("conflict", "run r1 is not finished"));
    const conflict = await failure(() => getRun("r1"));
    expect([conflict.kind, conflict.status, conflict.message, conflict.currentVersion]).toEqual([
      "conflict",
      409,
      "run r1 is not finished",
      null,
    ]);
    reply(500, "boom");
    const http = await failure(() => getRun("r1"));
    expect([http.kind, http.status, http.message]).toEqual(["http", 500, "HTTP 500."]);
    reply(404, envelope("not_found", "run r1 not found"));
    const missing = await failure(() => getRun("r1"));
    expect([missing.kind, missing.status, missing.message]).toEqual([
      "not_found",
      404,
      "run r1 not found",
    ]);
  });

  it("carries the current version of a version conflict", async () => {
    reply(409, envelope("version_conflict", "stale", [], { current_version: 4 }));
    const error = await failure(() => saveVersion("a", draft, 3));
    expect([error.kind, error.currentVersion]).toEqual(["conflict", 4]);
  });
});

describe("api save and create requests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sends the base version in the save body", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(fixture("workflow"))));
    vi.stubGlobal("fetch", fetcher);
    await saveVersion("a", draft, 3);
    const init = fetcher.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toMatchObject({ base_version: 3, name: "d" });
  });

  it("sends the first draft in one create call", async () => {
    const fetcher = vi
      .fn()
      .mockResolvedValue(new Response(JSON.stringify(fixture("workflow-summary"))));
    vi.stubGlobal("fetch", fetcher);
    await createWorkflow({ id: "a", name: "d", draft });
    expect(fetcher).toHaveBeenCalledTimes(1);
    const init = fetcher.mock.calls[0]?.[1];
    expect(JSON.parse(String(init?.body))).toMatchObject({ id: "a", draft: { entry: "t" } });
  });

  it("maps an engine issue list on 422 to validation issues", async () => {
    const issues = [{ code: "cycle", message: "m", node: null, severity: "error" }];
    reply(422, envelope("spec_invalid", "invalid", issues));
    const error = await failure(() => saveVersion("a", draft, 3));
    expect(error.kind).toBe("validation");
    expect(error.issues).toEqual(issues);
  });
});

describe("api validation and schema errors", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("maps a FastAPI 422 detail array to validation issues, not HTTP 422", async () => {
    reply(
      422,
      envelope("validation_error", "the request is not valid", [
        {
          code: "string_pattern_mismatch",
          loc: ["body", "nodes", 1, "router", "branches", 0, "name"],
          message: "String should match pattern",
          node: null,
        },
        { code: "missing", loc: ["body", "entry"], message: "Field required", node: null },
      ]),
    );
    const error = await failure(() => saveVersion("a", draft, 3));
    expect(error.kind).toBe("validation");
    expect(error.message).not.toContain("HTTP 422");
    expect(error.issues).toEqual([
      {
        code: "string_pattern_mismatch",
        message: "branches.0.name: String should match pattern",
        node: "r",
        severity: "error",
        field: "branches",
      },
      { code: "missing", message: "entry: Field required", node: null, severity: "error" },
    ]);
  });

  it("maps a response that fails the schema to unexpected", async () => {
    reply(200, { summary: {} });
    const error = await failure(() => getRun("r1"));
    expect(error.kind).toBe("unexpected");
    expect(error.status).toBe(200);
  });

  it("returns the parsed value for a valid response", async () => {
    reply(200, fixture("run-detail"));
    const detail = await getRun("run1");
    expect(detail.progress?.nodes.gate).toEqual({ status: "running", attempt: 0 });
    expect(detail.pending_human[0]?.actions).toEqual(["approve", "edit"]);
  });

  it("maps detail entries without a node to a field free issue", () => {
    expect(
      issuesFromDetail([{ code: "invalid", loc: ["body", "draft", "entry"], message: "bad" }], []),
    ).toEqual([{ code: "invalid", message: "entry: bad", node: null, severity: "error" }]);
  });
});

describe("run events", () => {
  it("parses an event with attempt and seq and rejects a broken one", () => {
    const text = '{"attempt":1,"seq":2,"type":"node_failed","node":"a","error":"boom"}';
    expect(parseRunEvent(text)).toEqual({
      attempt: 1,
      seq: 2,
      type: "node_failed",
      node: "a",
      error: "boom",
    });
    expect(parseRunEvent('{"seq":1,"type":"run_finished","status":"failed"}')).toBeNull();
    expect(parseRunEvent('{"attempt":0,"seq":1,"type":"run_finished"}')).toBeNull();
    expect(parseRunEvent("nope")).toBeNull();
  });
});

describe("fetchReducer", () => {
  it("moves through loading, success, refetch, and failure", () => {
    let s: FetchState<number> = idleState<number>();
    s = fetchReducer(s, { type: "start", keepData: false });
    expect(s).toEqual({ status: "loading", data: null, error: null });
    s = fetchReducer(s, { type: "success", data: 7 });
    expect(s.data).toBe(7);
    s = fetchReducer(s, { type: "start", keepData: true });
    expect(s).toEqual({ status: "loading", data: 7, error: null });
    const error = new Error("boom");
    s = fetchReducer(s, { type: "failure", error });
    expect(s).toEqual({ status: "error", data: 7, error });
    s = fetchReducer(s, { type: "start", keepData: false });
    expect(s.data).toBeNull();
    expect(fetchReducer(s, { type: "reset" })).toEqual(idleState());
  });
});

describe("trigger node schema", () => {
  const parse = (value: object) => node.safeParse({ id: "t", kind: "trigger", ...value }).success;

  it("accepts each engine mode with its own fields", () => {
    expect(parse({})).toBe(true);
    expect(parse({ mode: "manual" })).toBe(true);
    expect(parse({ mode: "webhook" })).toBe(true);
    expect(parse({ mode: "cron", cron: "0 0 9 * * *", cron_timezone: "UTC" })).toBe(true);
    expect(parse({ mode: "workflow_finished", source_workflow_id: "w", on_status: "any" })).toBe(
      true,
    );
  });

  it("rejects a field that belongs to another mode and a missing required field", () => {
    expect(parse({ mode: "manual", cron: "0 0 9 * * *" })).toBe(false);
    expect(parse({ mode: "webhook", source_workflow_id: "w" })).toBe(false);
    expect(parse({ mode: "cron" })).toBe(false);
    expect(parse({ mode: "workflow_finished" })).toBe(false);
    expect(parse({ mode: "finished", source_workflow_id: "w" })).toBe(false);
  });
});

describe("tool catalog entry", () => {
  it("exposes the idempotent flag", () => {
    const echo = catalog.parse(fixture("catalog")).tools.find((tool) => tool.name === "echo");
    expect(echo?.idempotent).toBe(true);
  });
});

describe("dev proxy paths", () => {
  it("forwards every engine route group, webhooks included", () => {
    for (const path of ["/nodes", "/workflows/a", "/validate", "/runs?limit=1", "/schedules"]) {
      expect(API_PATHS.test(path)).toBe(true);
    }
    expect(API_PATHS.test("/webhooks/w/n")).toBe(true);
    expect(API_PATHS.test("/src/main.tsx")).toBe(false);
  });
});

describe("run event stream link", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("reports open as soon as the stream opens", () => {
    class FakeSource {
      static last: FakeSource | null = null;
      onopen: (() => void) | null = null;
      onmessage: ((message: MessageEvent) => void) | null = null;
      onerror: (() => void) | null = null;
      constructor() {
        FakeSource.last = this;
      }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal("EventSource", FakeSource);
    const opened = vi.fn();
    openRunEvents("r1", { onEvent: () => {}, onEnd: () => {}, onOpen: opened });
    FakeSource.last?.onopen?.();
    expect(opened).toHaveBeenCalledTimes(1);
  });
});

describe("run event ids", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("orders ids by attempt before seq", () => {
    expect(compareEventIds("1:1", "0:40")).toBeGreaterThan(0);
    expect(compareEventIds("0:3", "0:3")).toBe(0);
    expect(compareEventIds("0:2", "0:3")).toBeLessThan(0);
    expect(compareEventIds("bad", "0:1")).toBeNull();
  });

  it("delivers the events of a recovered attempt and drops duplicates", () => {
    class FakeSource {
      static last: FakeSource | null = null;
      onmessage: ((message: MessageEvent) => void) | null = null;
      constructor() {
        FakeSource.last = this;
      }
      addEventListener() {}
      close() {}
    }
    vi.stubGlobal("EventSource", FakeSource);
    const seen: string[] = [];
    openRunEvents("r1", { onEvent: (event) => seen.push(event.type), onEnd: () => {} });
    const send = (id: string, node: string) =>
      FakeSource.last?.onmessage?.(
        new MessageEvent("message", {
          lastEventId: id,
          data: JSON.stringify({ type: "node_started", attempt: Number(id[0]), seq: 1, node }),
        }),
      );
    send("0:3", "a");
    send("0:3", "a");
    send("1:1", "a");
    expect(seen).toEqual(["node_started", "node_started"]);
  });
});
