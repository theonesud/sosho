import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  type Catalog,
  type Issue,
  isJsonObject,
  type JsonObject,
  type TriggerInfo,
} from "../api/schema";
import { fieldsFromSchema, groupFields, setKey } from "./field-model";
import { placeProblems } from "./field-rules";
import { nodeFromSchema, seedNext, seedValue } from "./field-seed";
import { retryAllowed, visibleFields } from "./node-problems";
import {
  browserZone,
  createTypeaheadBuffer,
  cronFromEngine,
  cronIssueMessage,
  cronPreview,
  cronToEngine,
  curlCommand,
  defaultName,
  fieldOfIssue,
  followerStatus,
  formatNextFire,
  isSampleInput,
  maskToken,
  matchZone,
  normalizeTrigger,
  renameTrigger,
  sampleInput,
  scheduleStatus,
  statusPhrase,
  switchMode,
  type TriggerSpec,
  triggerIssueView,
  triggerLabel,
  triggerMessages,
} from "./trigger-model";

const schema: JsonObject = {
  $defs: {
    RetryPolicy: {
      properties: {
        max_attempts: { default: 1, maximum: 10, minimum: 1, type: "integer" },
      },
      type: "object",
    },
    Branch: {
      properties: {
        name: { pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$", type: "string" },
        when: { $ref: "#/$defs/Condition" },
      },
      required: ["name", "when"],
      type: "object",
    },
    Condition: {
      properties: {
        path: { type: "string" },
        op: { default: "truthy", enum: ["eq", "truthy"], type: "string" },
      },
      required: ["path"],
      type: "object",
    },
  },
  properties: {
    id: { type: "string" },
    kind: { const: "router", default: "router", type: "string" },
    queue: {
      anyOf: [{ enum: ["cloud-io", "host"], type: "string" }, { type: "null" }],
      default: null,
    },
    retry: { $ref: "#/$defs/RetryPolicy", default: { max_attempts: 1 } },
    timeout_seconds: { anyOf: [{ maximum: 3600, type: "number" }, { type: "null" }] },
    continue_on_error: { default: false, type: "boolean" },
    prompt: { type: "string", description: "Text sent to the model." },
    skills: { default: [], items: { type: "string" }, type: "array" },
    branches: { items: { $ref: "#/$defs/Branch" }, minItems: 1, type: "array" },
  },
  required: ["id", "prompt", "branches"],
  type: "object",
};

describe("seed values", () => {
  it("gives each array item its own object", () => {
    const known = isJsonObject(schema.properties) ? schema.properties : {};
    const wide: JsonObject = {
      ...schema,
      properties: {
        ...known,
        branches: { items: { $ref: "#/$defs/Branch" }, minItems: 2, type: "array" },
      },
    };
    const node = nodeFromSchema(wide, "router", "router");
    const branches = node.branches;
    if (!Array.isArray(branches)) throw new Error("branches missing");
    expect(branches).toHaveLength(2);
    expect(branches[0]).not.toBe(branches[1]);
  });

  it("seeds a value that the engine accepts for a patterned name and a path", () => {
    const fields = fieldsFromSchema({
      properties: {
        name: { pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$", type: "string" },
        path: { type: "string" },
        note: { type: "string" },
      },
      required: ["name", "path", "note"],
      type: "object",
    });
    expect(fields.map((field) => seedValue(field))).toEqual(["branch_1", "input.value", ""]);
  });

  it("names a new branch with the first free number", () => {
    const [field] = fieldsFromSchema({
      properties: { name: { pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$", type: "string" } },
      required: ["name"],
      type: "object",
    });
    if (!field) throw new Error("field missing");
    expect(seedNext(field, ["branch_1", "x", "branch_3"])).toBe("branch_2");
    expect(seedNext(field, [])).toBe("branch_1");
  });

  it("names a new branch object with the first free number", () => {
    const [field] = fieldsFromSchema({
      properties: {
        branches: {
          items: {
            properties: { name: { pattern: "^[A-Za-z][A-Za-z0-9_-]{0,63}$", type: "string" } },
            required: ["name"],
            type: "object",
          },
          type: "array",
        },
      },
      required: ["branches"],
      type: "object",
    });
    if (field?.type !== "array") throw new Error("array field missing");
    const item = { ...field.item, required: true };
    expect(seedNext(item, [{ name: "branch_1" }])).toEqual({ name: "branch_2" });
  });

  it("seeds a valid value for an exclusive minimum", () => {
    const schema: JsonObject = {
      properties: {
        a: { exclusiveMinimum: 0, type: "integer" },
        b: { exclusiveMinimum: 0, type: "number" },
        c: { exclusiveMinimum: 0, exclusiveMaximum: 1, type: "number" },
      },
      required: ["a", "b", "c"],
      type: "object",
    };
    const node = nodeFromSchema(schema, "x", "x");
    expect(node.a).toBe(1);
    expect(node.b).toBe(1);
    expect(node.c).toBe(0.5);
  });

  it("defaults an llm node role to local-uncensored", () => {
    const llmSchema: JsonObject = {
      properties: {
        id: { type: "string" },
        kind: { const: "llm", default: "llm", type: "string" },
        role: { type: "string" },
        prompt: { type: "string" },
      },
      required: ["id", "kind", "role", "prompt"],
      type: "object",
    };
    const node = nodeFromSchema(llmSchema, "llm", "llm");
    expect(node.role).toBe("local-uncensored");
  });
});

describe("schema to field model", () => {
  const fields = fieldsFromSchema(schema);
  const byKey = (key: string) => fields.find((field) => field.key === key);

  it("resolves $ref, anyOf with null, enums, and descriptions", () => {
    expect(byKey("queue")).toMatchObject({ type: "enum", nullable: true, required: false });
    expect(byKey("timeout_seconds")).toMatchObject({ type: "number", max: 3600, nullable: true });
    expect(byKey("retry")).toMatchObject({ type: "object" });
    expect(byKey("prompt")).toMatchObject({
      type: "string",
      multiline: true,
      description: "Text sent to the model.",
    });
    const branches = byKey("branches");
    expect(branches).toMatchObject({ type: "array", minItems: 1 });
    expect(branches?.type === "array" && branches.item.type).toBe("object");
  });

  it("groups the generic fields into advanced and hides id and kind", () => {
    const { main, advanced } = groupFields(fields);
    expect(advanced.map((f) => f.key)).toEqual([
      "queue",
      "retry",
      "timeout_seconds",
      "continue_on_error",
    ]);
    expect(main.map((f) => f.key)).toEqual(["prompt", "skills", "branches"]);
  });

  it("seeds a new node from required fields and drops empty optional values", () => {
    const node = nodeFromSchema(schema, "router", "router");
    expect(node).toEqual({
      id: "router",
      kind: "router",
      prompt: "",
      branches: [{ name: "branch_1", when: { path: "input.value" } }],
    });
    const queue = byKey("queue");
    if (!queue) throw new Error("queue field missing");
    expect(setKey({ id: "a", queue: "host" }, queue, null)).toEqual({ id: "a" });
  });
});

const base: TriggerSpec = { id: "trigger", kind: "trigger", mode: "manual" };

describe("trigger names", () => {
  it("uses one default name for each mode", () => {
    expect(defaultName("manual")).toBe("Manual");
    expect(defaultName("cron")).toBe("Schedule");
    expect(defaultName("webhook")).toBe("Webhook");
    expect(defaultName("workflow_finished")).toBe("After workflow");
    expect(triggerLabel(base)).toBe("Manual");
    expect(triggerLabel({ ...base, name: "  " })).toBe("Manual");
  });

  it("updates a default name on a mode switch and keeps a custom name", () => {
    expect(switchMode(base, "cron").name).toBe("Schedule");
    expect(switchMode({ ...base, name: "Morning run" }, "webhook").name).toBe("Morning run");
    expect(normalizeTrigger({ id: "t", kind: "trigger" })).toEqual({
      id: "t",
      kind: "trigger",
      name: "Manual",
      mode: "manual",
    });
    expect(renameTrigger({ ...base, name: "x" }, "").name).toBeUndefined();
  });
});

describe("schedule time zone", () => {
  it("defaults to the browser zone and keeps a chosen zone", () => {
    expect(switchMode(base, "cron").cron_timezone).toBe(browserZone());
    expect(
      switchMode({ ...base, mode: "cron", cron_timezone: "Asia/Tokyo" }, "cron"),
    ).toMatchObject({ cron_timezone: "Asia/Tokyo" });
  });

  it("shows a five-field message for a bad engine cron", () => {
    const node: TriggerSpec = { ...base, mode: "cron", cron: "0 61 9 * * *" };
    const view = triggerIssueView(node, [
      {
        code: "bad_cron",
        message: "cron string 0 61 9 * * * is not valid",
        node: "trigger",
        severity: "error",
      },
    ]);
    expect(view.fields.cron).toBe("Minute must be 0 to 59");
  });
});

describe("mode switch", () => {
  it("drops the stale fields of the old mode and keeps the shared node settings", () => {
    const cron: TriggerSpec = {
      ...base,
      mode: "cron",
      cron: "0 0 9 * * *",
      cron_timezone: "UTC",
      queue: "host",
      continue_on_error: true,
    };
    expect(switchMode(cron, "workflow_finished")).toEqual({
      id: "trigger",
      kind: "trigger",
      name: "After workflow",
      mode: "workflow_finished",
      queue: "host",
      continue_on_error: true,
    });
    expect(switchMode({ ...cron, mode: "cron" }, "manual")).toEqual({
      id: "trigger",
      kind: "trigger",
      name: "Manual",
      mode: "manual",
      queue: "host",
      continue_on_error: true,
    });
  });

  it("prefills a sample input by mode", () => {
    expect(sampleInput("webhook")).toBe('{"example": "body"}');
    expect(isSampleInput("{}")).toBe(true);
    expect(isSampleInput(sampleInput("workflow_finished"))).toBe(true);
    expect(isSampleInput('{"mine": 1}')).toBe(false);
  });
});

describe("issue to field mapping", () => {
  const cron: TriggerSpec = { ...base, mode: "cron", cron: "0 0 9 * * *" };

  it("maps engine codes and 422 messages to fields", () => {
    const issue = (code: string, message: string, field?: string) => ({
      code,
      message,
      node: "trigger",
      severity: "error" as const,
      ...(field ? { field } : {}),
    });
    expect(fieldOfIssue(issue("bad_cron", "cron string x is not valid"))).toBe("cron");
    expect(fieldOfIssue(issue("bad_timezone", "time zone x is unknown"))).toBe("cron_timezone");
    expect(fieldOfIssue(issue("finished_self", "a workflow cannot start from its own end"))).toBe(
      "source_workflow_id",
    );
    expect(
      fieldOfIssue(issue("value_error", "Value error, a cron trigger needs a cron string")),
    ).toBe("cron");
    expect(
      fieldOfIssue(issue("value_error", "a workflow_finished trigger needs source_workflow_id")),
    ).toBe("source_workflow_id");
    expect(fieldOfIssue(issue("trigger_cycle", "trigger cycle: a -> b -> a"))).toBe(
      "source_workflow_id",
    );
    expect(fieldOfIssue(issue("x", "m", "cron_timezone"))).toBe("cron_timezone");
    expect(fieldOfIssue(issue("queue_kind", "a trigger node has no queue"))).toBeNull();
  });

  it("adds client required checks and lists unmapped issues once", () => {
    expect(triggerIssueView({ ...base, mode: "cron" }, []).fields.cron).toBe(
      "Enter a cron expression.",
    );
    expect(triggerIssueView({ ...cron, cron: "0 9 * *" }, []).fields.cron).toMatch(/5 fields/);
    expect(triggerIssueView({ ...base, mode: "workflow_finished" }, []).fields).toEqual({
      source_workflow_id: "Choose the workflow to follow.",
    });
    const view = triggerIssueView({ ...cron, cron_timezone: "Foo/Bar" }, [
      {
        code: "bad_timezone",
        message: "time zone Foo/Bar is unknown",
        node: "trigger",
        severity: "error",
      },
      {
        code: "queue_kind",
        message: "a trigger node has no queue",
        node: "trigger",
        severity: "error",
      },
      {
        code: "queue_kind",
        message: "a trigger node has no queue",
        node: "trigger",
        severity: "error",
      },
    ]);
    expect(view.fields).toEqual({ cron_timezone: "Time zone Foo/Bar is unknown" });
    expect(view.general).toEqual(["A trigger node has no queue"]);
  });

  it("drops issues of fields that the mode no longer shows", () => {
    const stale: Issue[] = [
      {
        code: "bad_cron",
        message: "cron string x is not valid",
        node: "trigger",
        severity: "error",
      },
      {
        code: "bad_timezone",
        message: "time zone x is unknown",
        node: "trigger",
        severity: "error",
      },
    ];
    const hook: TriggerSpec = { ...base, mode: "webhook" };
    expect(triggerIssueView(hook, stale)).toEqual({ fields: {}, general: [] });
    expect(triggerMessages(hook, stale)).toEqual([]);
    expect(triggerMessages(switchMode(cron, "webhook"), stale)).toEqual([]);
    expect(triggerMessages({ ...base, mode: "cron" }, [])).toEqual(["Enter a cron expression."]);
  });
});

describe("trigger info text", () => {
  it("formats text for the webhook, schedule, and follower lines", () => {
    expect(maskToken("abcdefgh1234")).toBe("••••••••1234");
    expect(curlCommand("http://x/w", "tok")).toBe(
      `curl -X POST http://x/w -H 'X-Sosho-Token: tok' -H 'Content-Type: application/json' -d '{"example":"body"}'`,
    );
    expect(statusPhrase("any")).toBe("finishes");
    expect(statusPhrase("failed")).toBe("failed");
    expect(formatNextFire("2026-01-01T09:00:00+00:00", "Asia/Tokyo")).toBe("6:00pm 1 Jan GMT+9");
    expect(formatNextFire("2026-01-01T09:00:00+00:00", null)).toBe("9:00am 1 Jan UTC");
    expect(formatNextFire("nope", "UTC")).toBeNull();
    expect(formatNextFire("2026-01-01T09:00:00+00:00", "Bad/Zone")).toBeNull();
  });
});

describe("cron conversion", () => {
  it("adds a leading seconds field on save", () => {
    expect(cronToEngine("0 9 * * *")).toBe("0 0 9 * * *");
    expect(cronToEngine("  0   9 * * * ")).toBe("0 0 9 * * *");
    expect(cronToEngine("1 0 9 * * *")).toBe("1 0 9 * * *");
    expect(cronToEngine("0 9 * *")).toBe("0 9 * *");
    expect(cronToEngine("")).toBe("");
  });

  it("shows five fields when seconds are zero, else all six", () => {
    expect(cronFromEngine("0 0 9 * * *")).toEqual({ text: "0 9 * * *", seconds: false });
    expect(cronFromEngine("30 0 9 * * *")).toEqual({ text: "30 0 9 * * *", seconds: true });
    expect(cronFromEngine("")).toEqual({ text: "", seconds: false });
  });
});

describe("cron preview", () => {
  const preview = (text: string) => cronPreview(text, "UTC");

  it("describes common patterns with the time zone", () => {
    expect(preview("0 9 * * *")).toBe("At 09:00 every day (time zone UTC)");
    expect(preview("30 8 * * 1-5")).toBe("At 08:30 on weekdays (time zone UTC)");
    expect(preview("0 9 * * 1")).toBe("At 09:00 on Monday (time zone UTC)");
    expect(preview("0 9 15 * *")).toBe("At 09:00 on day 15 of every month (time zone UTC)");
    expect(preview("* * * * *")).toBe("Every minute (time zone UTC)");
    expect(preview("*/5 * * * *")).toBe("Every 5 minutes (time zone UTC)");
    expect(preview("0 */2 * * *")).toBe("Every 2 hours at minute 0 (time zone UTC)");
  });

  it("shows the raw text for other patterns and nothing for empty text", () => {
    expect(preview("0 9 1,15 6 *")).toBe("0 9 1,15 6 * (time zone UTC)");
    expect(preview("61 9 * * *")).toBe("61 9 * * * (time zone UTC)");
    expect(preview("")).toBeNull();
  });
});

describe("cron issue message", () => {
  it("names the bad field in the five-field form", () => {
    expect(cronIssueMessage("0 61 9 * * *", "Cron string 0 61 9 * * * is not valid")).toBe(
      "Minute must be 0 to 59",
    );
    expect(cronIssueMessage("0 0 25 * * *", "bad")).toBe("Hour must be 0 to 23");
    expect(cronIssueMessage("0 0 9 * 13 *", "bad")).toBe("Month must be 1 to 12");
  });

  it("rewrites the engine form to the typed form", () => {
    expect(cronIssueMessage("0 0 9 * * x", "Cron string 0 0 9 * * x is not valid")).toBe(
      "Cron string 0 9 * * x is not valid",
    );
    expect(cronIssueMessage("30 0 9 * * x", "Cron string 30 0 9 * * x is bad")).toBe(
      "Cron string 30 0 9 * * x is bad",
    );
  });
});

const zones = [
  "UTC",
  "Africa/Cairo",
  "America/Argentina/Buenos_Aires",
  "America/New_York",
  "Asia/Calcutta",
  "Asia/Tokyo",
];

describe("zone typeahead matcher", () => {
  it("matches the full name and the part after a slash", () => {
    expect(matchZone(zones, "Asia/Cal")).toBe(4);
    expect(matchZone(zones, "calc")).toBe(4);
    expect(matchZone(zones, "Buenos")).toBe(2);
    expect(matchZone(zones, "new y")).toBe(3);
    expect(matchZone(zones, "utc")).toBe(0);
  });

  it("returns -1 for empty or unknown text and prefers a full name match", () => {
    expect(matchZone(zones, "")).toBe(-1);
    expect(matchZone(zones, "zzz")).toBe(-1);
    expect(matchZone(["Europe/Asia", "Asia/Tokyo"], "asia")).toBe(1);
  });
});

describe("typeahead buffer", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("joins keys typed within the wait and resets after it", () => {
    const buffer = createTypeaheadBuffer(500);
    expect(buffer.push("C")).toBe("C");
    vi.advanceTimersByTime(400);
    expect(buffer.push("a")).toBe("Ca");
    vi.advanceTimersByTime(499);
    expect(buffer.text()).toBe("Ca");
    vi.advanceTimersByTime(2);
    expect(buffer.text()).toBe("");
    expect(buffer.push("x")).toBe("x");
  });
});

describe("trigger status by node", () => {
  const info: TriggerInfo = {
    version: 2,
    schedules: [
      { node_id: "other", name: "o", cron: "0 0 1 * * *", timezone: "UTC", next_fire: null },
      { node_id: "mine", name: "m", cron: "0 0 9 * * *", timezone: "UTC", next_fire: "x" },
    ],
    webhooks: [],
    followers: [
      { node_id: "other", source_workflow_id: "a", on_status: "any" },
      { node_id: "mine", source_workflow_id: "b", on_status: "failed" },
    ],
  };
  const cron: TriggerSpec = {
    id: "mine",
    kind: "trigger",
    mode: "cron",
    cron: "0 0 9 * * *",
    cron_timezone: "UTC",
  };
  const finished: TriggerSpec = {
    id: "mine",
    kind: "trigger",
    mode: "workflow_finished",
    source_workflow_id: "b",
    on_status: "failed",
  };

  it("matches the schedule entry by node id, not by position", () => {
    expect(scheduleStatus(cron, info)).toEqual({ kind: "saved", entry: info.schedules[1] });
    expect(followerStatus(finished, info)).toEqual({ kind: "saved", entry: info.followers[1] });
  });

  it("reports an unsaved trigger when the entry is missing or the draft differs", () => {
    expect(scheduleStatus({ ...cron, id: "new" }, info)).toEqual({ kind: "unsaved" });
    expect(scheduleStatus({ ...cron, cron: "0 0 10 * * *" }, info)).toEqual({ kind: "unsaved" });
    expect(followerStatus({ ...finished, on_status: "any" }, info)).toEqual({ kind: "unsaved" });
    expect(followerStatus({ ...finished, source_workflow_id: "z" }, info)).toEqual({
      kind: "unsaved",
    });
  });
});

describe("retry for a tool", () => {
  const tool = (name: string, idempotent: boolean) => ({
    name,
    description: "",
    side_effect: !idempotent,
    idempotent,
    json_schema: {},
  });
  const catalog: Catalog = {
    kinds: [],
    tools: [tool("echo", true), tool("effect", false)],
    queues: {},
    skills: [],
    pi_roles: [],
    direct_roles: [],
    role_defaults: {},
  };
  const call = (name: string, retry?: JsonObject): JsonObject => ({
    id: "n",
    kind: "tool",
    tool: name,
    ...(retry === undefined ? {} : { retry }),
  });

  it("is hidden for a clean tool that is not idempotent", () => {
    expect(retryAllowed(call("effect"), catalog)).toBe(false);
    expect(retryAllowed(call("echo"), catalog)).toBe(true);
  });

  it("stays hidden for a non-idempotent tool, even when the node has a retry", () => {
    expect(retryAllowed(call("effect", {}), catalog)).toBe(false);
    expect(retryAllowed(call("effect", { max_attempts: 1 }), catalog)).toBe(false);
    expect(retryAllowed(call("effect", { max_attempts: 3 }), catalog)).toBe(false);
  });

  it("lists a retry_not_idempotent issue at card level while the retry field is hidden", () => {
    const tools = catalog.tools.filter((item) => item.name === "effect");
    const schema: JsonObject = {
      type: "object",
      properties: { retry: { type: "object" }, tool: { type: "string" } },
    };
    const draft = call("effect", { max_attempts: 3 });
    const shown = visibleFields(schema, draft, { ...catalog, tools });
    expect(shown.all.map((field) => field.label)).not.toContain("Retry");
    const { problems, loose } = placeProblems(
      shown.all,
      [
        {
          node: "n",
          field: "retry",
          code: "retry_not_idempotent",
          message: "Not idempotent.",
          severity: "error",
        },
      ],
      null,
    );
    expect(problems.has("retry")).toBe(false);
    expect(loose).toEqual(["Not idempotent."]);
  });

  it("stays available for other kinds, unknown tools and a missing catalog", () => {
    expect(retryAllowed({ id: "w", kind: "wait", seconds: 1 }, catalog)).toBe(true);
    expect(retryAllowed(call("missing"), catalog)).toBe(true);
    expect(retryAllowed(call("effect"), null)).toBe(true);
  });
});
