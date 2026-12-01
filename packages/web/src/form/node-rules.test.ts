import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { catalog as catalogSchema, type Node } from "../api/schema";
import { fieldsFromSchema } from "./field-model";
import { clientProblems, fieldIssue, matchesPattern } from "./field-rules";
import { nodeFromSchema } from "./field-seed";
import {
  choiceOverride,
  hiddenKeys,
  insertAt,
  insertJson,
  latestVersionOf,
  placeholderFor,
  pruneForRole,
  resetHumanDefault,
  templateRefs,
  workflowLabel,
} from "./node-rules";
import { toTrigger } from "./trigger-model";
import { versionChoices } from "./version-field";

const raw: unknown = JSON.parse(
  readFileSync(join(import.meta.dirname, "../api/fixtures/catalog.json"), "utf8"),
);
const catalog = catalogSchema.parse(raw);
const kindEntry = (kind: string) => {
  const found = catalog.kinds.find((entry) => entry.kind === kind);
  if (!found) throw new Error(`missing kind ${kind}`);
  return found;
};

describe("catalog contract", () => {
  it("parses the fixture with flags, outputs and direct roles, and has no skill kind", () => {
    expect(catalog.direct_roles).toEqual(["decision"]);
    expect(kindEntry("llm").outputs).toEqual(["text", "role", "data"]);
    expect(catalog.kinds.map((entry) => entry.kind)).not.toContain("skill");
    expect(kindEntry("join").retry).toBe(true);
  });

  it("seeds required numbers so a map and a wait node are valid nodes", () => {
    const map = nodeFromSchema(kindEntry("map").json_schema, "map", "map");
    expect(map).toMatchObject({ version: 1 });
    expect(nodeFromSchema(kindEntry("wait").json_schema, "wait", "wait")).toMatchObject({
      seconds: 0,
    });
  });
});

describe("hidden fields and placeholders", () => {
  it("shows queue, retry and timeout only when the kind flag is set", () => {
    expect([...hiddenKeys({ kind: "wait" }, catalog)].sort()).toEqual([
      "queue",
      "retry",
      "timeout_seconds",
    ]);
    expect(hiddenKeys({ kind: "join" }, catalog).has("retry")).toBe(false);
  });

  it("shows temperature and max_tokens only for a direct role, and thinking only for a pi role", () => {
    const pi = hiddenKeys({ kind: "llm", role: "main" }, catalog);
    expect([...pi].sort()).toEqual(expect.arrayContaining(["max_tokens", "temperature"]));
    expect(pi.has("thinking")).toBe(false);
    const direct = hiddenKeys({ kind: "llm", role: "decision" }, catalog);
    expect(direct.has("thinking")).toBe(true);
    expect(direct.has("temperature")).toBe(false);
  });

  it("uses the role default as the placeholder", () => {
    const node = { kind: "llm", role: "local-uncensored" };
    expect(placeholderFor("timeout_seconds", node, catalog)).toBe("600");
    expect(placeholderFor("temperature", node, catalog)).toBe("0.6");
    expect(placeholderFor("max_tokens", { kind: "llm", role: "main" }, catalog)).toBe("1048576");
    expect(
      placeholderFor("timeout_seconds", { kind: "llm", role: "main" }, catalog),
    ).toBeUndefined();
    expect(
      placeholderFor("timeout_seconds", { kind: "agent", role: "local-uncensored" }, catalog),
    ).toBeUndefined();
  });
});

describe("choice lists", () => {
  it("lists pi roles and direct roles for llm, and pi roles only for agent", () => {
    expect(choiceOverride("role", { kind: "llm" }, catalog)).toContain("decision");
    expect(choiceOverride("role", { kind: "agent" }, catalog)).not.toContain("decision");
  });

  it("does not offer the host queue for a direct role", () => {
    expect(choiceOverride("queue", { kind: "llm", role: "decision" }, catalog)).toEqual([
      "cloud-io",
      "host-browser",
    ]);
    expect(choiceOverride("queue", { kind: "llm", role: "main" }, catalog)).toEqual(["host"]);
    expect(choiceOverride("queue", { kind: "agent", role: "main" }, catalog)).toEqual(["host"]);
    expect(choiceOverride("queue", { kind: "tool" }, catalog)).not.toContain("host");
  });

  it("picks the router default from branch names and the human default from actions", () => {
    const router = {
      kind: "router",
      branches: [{ name: "a" }, { name: "" }, { name: "b" }],
    };
    expect(choiceOverride("default", router, catalog)).toEqual(["a", "b"]);
    expect(
      choiceOverride("default_action", { kind: "human", actions: ["input", "edit"] }, catalog),
    ).toEqual(["input", "edit"]);
  });

  it("shows workflow names and falls back to the latest version", () => {
    const list = [
      { id: "w1", name: "Daily", description: null, latest_version: 4, created_at: "" },
    ];
    expect(workflowLabel("w1", list)).toBe("Daily");
    expect(workflowLabel("gone", list)).toBe("Deleted workflow");
    expect(latestVersionOf("w1", list)).toBe(4);
    expect(versionChoices([1, 3], 2)).toEqual([3, 2, 1]);
  });
});

describe("template references", () => {
  it("lists input, loop and upstream outputs with names shown and ids inserted", () => {
    const upstream: Node[] = [{ id: "ask", name: "Ask", kind: "llm", role: "main", prompt: "x" }];
    const refs = templateRefs(upstream, catalog);
    expect(refs.map((ref) => ref.text)).toEqual([
      "{{ input }}",
      "{{ loop.iteration }}",
      "{{ nodes.ask.text }}",
      "{{ nodes.ask.role }}",
    ]);
    expect(refs[2]?.label).toBe("Ask: text");
  });

  it("suggests data for an llm node only when json_output is true", () => {
    const base: Node = { id: "ask", kind: "llm", role: "main", prompt: "x" };
    const texts = (node: Node) => templateRefs([node], catalog).map((ref) => ref.text);
    expect(texts({ ...base, json_output: false })).not.toContain("{{ nodes.ask.data }}");
    expect(texts({ ...base, json_output: true })).toContain("{{ nodes.ask.data }}");
  });

  it("offers the whole output for nodes with open outputs", () => {
    const upstream: Node[] = [
      { id: "t", kind: "trigger" },
      { id: "run", name: "Run", kind: "tool", tool: "echo" },
    ];
    const refs = templateRefs(upstream, catalog);
    expect(refs.map((ref) => ref.text)).toContain("{{ nodes.t }}");
    expect(refs.find((ref) => ref.text === "{{ nodes.run }}")?.label).toBe("Run: whole output");
  });

  it("inserts at the caret or at the end", () => {
    expect(insertAt("ab", "X", 1)).toBe("aXb");
    expect(insertAt("ab", "X", null)).toBe("abX");
  });
});

describe("field issues", () => {
  const fields = fieldsFromSchema(kindEntry("router").json_schema);
  const humanFields = fieldsFromSchema(kindEntry("human").json_schema);
  const field = (list: typeof fields, key: string) => {
    const found = list.find((item) => item.key === key);
    if (!found) throw new Error(`missing field ${key}`);
    return found;
  };

  it("enforces minItems on arrays", () => {
    const listed = fieldsFromSchema({
      properties: { actions: { items: { type: "string" }, minItems: 1, type: "array" } },
      type: "object",
    });
    expect(fieldIssue(field(listed, "actions"), [])).toBe("Add at least 1.");
    expect(fieldIssue(field(listed, "actions"), ["approve"])).toBeNull();
  });

  it("enforces a catalog pattern on the branch name", () => {
    const branches = field(fields, "branches");
    if (branches.type !== "array" || branches.item.type !== "object") throw new Error("shape");
    const name = field(branches.item.fields, "name");
    expect(fieldIssue(name, "1bad name")).toBe("Use the format that this field needs.");
    expect(fieldIssue(name, "good_1")).toBeNull();
  });

  it("requires a default value for the input and edit default actions", () => {
    const draft = { kind: "human", actions: ["input"], default_action: "input" };
    const value = field(humanFields, "default_value");
    expect(fieldIssue(value, undefined, draft)).toBe(
      "Enter a default value for this default action.",
    );
    expect(fieldIssue(value, "x", draft)).toBeNull();
    expect(fieldIssue(value, undefined, { ...draft, default_action: "reject" })).toBeNull();
  });

  it("requires the human default action to be one of the actions", () => {
    const draft = { kind: "human", actions: ["approve"] };
    expect(fieldIssue(field(humanFields, "default_action"), "reject", draft)).toBe(
      "Choose one of the selected actions.",
    );
    expect(fieldIssue(field(humanFields, "default_action"), "approve", draft)).toBeNull();
  });
});

describe("trigger edit", () => {
  it("keeps queue, retry, timeout and continue_on_error", () => {
    const next = toTrigger({
      id: "t",
      kind: "trigger",
      mode: "manual",
      queue: "host",
      retry: { max_attempts: 2 },
      timeout_seconds: 30,
      continue_on_error: true,
    });
    expect(next).toMatchObject({
      queue: "host",
      retry: { max_attempts: 2 },
      timeout_seconds: 30,
      continue_on_error: true,
    });
  });
});

describe("role change and json insert", () => {
  it("drops fields that the new role hides", () => {
    const direct = {
      kind: "llm",
      role: "decision",
      thinking: "low",
      queue: "host",
      temperature: 1,
    };
    expect(pruneForRole(direct, catalog)).toEqual({
      kind: "llm",
      role: "decision",
      temperature: 1,
    });
    const pi = { kind: "llm", role: "main", temperature: 1, max_tokens: 5, queue: "cloud-io" };
    expect(pruneForRole(pi, catalog)).toEqual({ kind: "llm", role: "main" });
    expect(pruneForRole({ kind: "agent", role: "main" }, catalog)).toEqual({
      kind: "agent",
      role: "main",
    });
  });

  it("resets the human default action when the actions no longer hold it", () => {
    const node = { kind: "human", actions: ["input"], default_action: "reject" };
    expect(resetHumanDefault(node)).toEqual({ ...node, default_action: "input" });
    expect(resetHumanDefault({ ...node, default_action: "input" })).toEqual({
      ...node,
      default_action: "input",
    });
  });

  it("quotes a reference outside a json string and keeps it inside one", () => {
    expect(insertJson("", "{{ input }}", null)).toBe('"{{ input }}"');
    expect(insertJson('{"a": ""}', "{{ input }}", 7)).toBe('{"a": "{{ input }}"}');
  });

  it("closes a string after an escaped backslash and stays inside after an escaped quote", () => {
    const text = '{"a": "x\\\\"}';
    expect(insertJson(text, "{{ input }}", text.length - 1)).toBe('{"a": "x\\\\""{{ input }}"}');
    const open = '{"a": "x\\"';
    expect(insertJson(open, "{{ input }}", open.length)).toBe('{"a": "x\\"{{ input }}');
  });
});

describe("required strings", () => {
  const tool = fieldsFromSchema(kindEntry("tool").json_schema);
  const llm = fieldsFromSchema(kindEntry("llm").json_schema);
  const named = (list: typeof tool, key: string) => {
    const found = list.find((item) => item.key === key);
    if (!found) throw new Error(`missing field ${key}`);
    return found;
  };

  it("leaves a new tool node without a tool and reports Choose a tool", () => {
    const node = nodeFromSchema(kindEntry("tool").json_schema, "tool", "t1");
    expect(node.tool).toBe("");
    expect(clientProblems(tool, node).get("tool")).toBe("Choose a tool.");
    expect(clientProblems(tool, { ...node, tool: "echo" }).has("tool")).toBe(false);
  });

  it("reports an empty required text field and accepts a filled one", () => {
    const prompt = named(llm, "prompt");
    expect(fieldIssue(prompt, "")).toBe("Enter text.");
    expect(fieldIssue(prompt, undefined)).toBe("Enter text.");
    expect(fieldIssue(prompt, "hello")).toBeNull();
    expect(fieldIssue(named(llm, "system"), "")).toBeNull();
  });

  it("does not block on a pattern that JavaScript cannot compile", () => {
    expect(matchesPattern("(", "x")).toBe("uncheckable");
    expect(matchesPattern("^a$", "b")).toBe("mismatch");
    expect(matchesPattern("^a$", "a")).toBe("match");
  });
});
