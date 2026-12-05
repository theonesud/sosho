import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { describe, expect, it } from "vitest";
import { baseAttributes, isUsage, usageAttributes } from "./attributes.ts";
import { loadConfig } from "./config.ts";
import { Recorder } from "./recorder.ts";
import { CYCLE_MARK, createSecretRedactor, SECRET_REDACTION_MARK } from "./redact.ts";
import { extractText, extractToolCalls, safeStringify, truncateText } from "./text.ts";

const usage = (input: number, output: number) => ({ input, output, cacheRead: 0, cacheWrite: 0 });

describe("J13 phoenix traced run", () => {
  it("redacts secrets, cycles, and unsafe keys before text leaves the process", () => {
    const redact = createSecretRedactor("literal-secret-value");
    expect(redact("a literal-secret-value b")).toBe(`a ${SECRET_REDACTION_MARK} b`);
    expect(redact("key sk-abcdefghijklmnopqrstuv end")).toBe(`key ${SECRET_REDACTION_MARK} end`);
    expect(redact("Authorization: Bearer abcdefghijklmnop1234")).toBe(
      `Authorization: ${SECRET_REDACTION_MARK}`,
    );
    expect(redact({ a: ["literal-secret-value", 1], b: null })).toEqual({
      a: [SECRET_REDACTION_MARK, 1],
      b: null,
    });
    const cyclic: Record<string, unknown> = { name: "x" };
    cyclic.self = cyclic;
    expect(redact(cyclic)).toEqual({ name: "x", self: CYCLE_MARK });
    const proto = JSON.parse('{"__proto__": {"polluted": true}}');
    expect(Object.getPrototypeOf(redact(proto))).toBe(Object.prototype);
    expect(createSecretRedactor("")("plain")).toBe("plain");
  });

  it("cuts long text, reads message parts, and describes token use", () => {
    expect(truncateText("short", 10)).toEqual({
      text: "short",
      meta: { truncated: false, orig_len: 5 },
    });
    const cut = truncateText("abcdefghij", 4);
    expect(cut.text).toBe("abcd");
    expect(cut.meta.truncated).toBe(true);
    expect(cut.meta.orig_len).toBe(10);
    expect(cut.meta.kept_len).toBe(4);
    expect(cut.meta.sha256 ?? "").toMatch(/^[0-9a-f]{64}$/);

    expect(extractText("plain")).toBe("plain");
    expect(extractText([{ type: "text", text: "a" }, { type: "image" }, { type: "text", text: "b" }])).toBe("ab");
    expect(extractText(42)).toBe("");
    expect(extractToolCalls([{ type: "toolCall", id: "1", name: "bash" }, { type: "text" }])).toEqual([
      { id: "1", name: "bash" },
    ]);
    expect(safeStringify({ a: 1 })).toBe('{"a":1}');
    expect(safeStringify(undefined)).toBe("");

    expect(usageAttributes({ input: 10, output: 5, cacheRead: 3, cacheWrite: 2 })).toEqual({
      "llm.token_count.prompt": 15,
      "llm.token_count.completion": 5,
      "llm.token_count.total": 20,
    });
    expect(usageAttributes(usage(0, 0))).toEqual({});
    expect(usageAttributes(undefined)).toEqual({});
    expect(isUsage(usage(1, 1))).toBe(true);
    expect(isUsage({ input: "1" })).toBe(false);
    expect(baseAttributes("TOOL", { sessionId: "s1", userId: "u1" })).toEqual({
      "openinference.span.kind": "TOOL",
      "session.id": "s1",
      "user.id": "u1",
    });
    expect("user.id" in baseAttributes("LLM", { sessionId: "s1" })).toBe(false);
  });

  it("loads the default collector address and the custom settings", () => {
    expect(loadConfig({})).toEqual({
      tracesUrl: "http://127.0.0.1:6006/v1/traces",
      projectName: "sosho",
      maxChars: 20000,
    });
    const custom = loadConfig({
      PHOENIX_COLLECTOR_ENDPOINT: "http://phoenix:6006/",
      PHOENIX_PROJECT_NAME: "other",
      SOSHO_TRACE_USER_ID: "me",
      SOSHO_TRACE_MAX_CHARS: "50",
    });
    expect(custom.tracesUrl).toBe("http://phoenix:6006/v1/traces");
    expect(custom.projectName).toBe("other");
    expect(custom.userId).toBe("me");
    expect(custom.maxChars).toBe(50);
  });

  it("records one session, agent, turn, LLM call, and tool span in one trace with secrets removed", async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const env: NodeJS.ProcessEnv = {};
    const recorder = new Recorder({
      tracer: provider.getTracer("test"),
      identity: { sessionId: "s1", userId: "u1" },
      maxChars: 30,
      env,
      secrets: ["topsecret"],
    });

    recorder.beginAgent("hello topsecret");
    expect(env.SOSHO_TRACE_PARENT_SESSION_ID).toBe("s1");
    expect(env.SOSHO_TRACE_PARENT_DEPTH).toBe("1");
    recorder.beginTurn(0);
    recorder.beginLlm({ input: "hello", model: "main", provider: "openai", linked: false });
    expect(recorder.traceparent()).toBeUndefined();
    expect(recorder.requestHeaders()).toEqual({});
    recorder.endLlm({ output: "x".repeat(50), usage: usage(10, 5) });
    recorder.beginLlm({ input: "again", model: "main", provider: "litellm", linked: true });
    expect(recorder.traceparent() ?? "").toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(recorder.requestHeaders()).toEqual({
      traceparent: recorder.traceparent(),
      "x-litellm-session-id": "s1",
    });
    recorder.endLlm({ output: "done", usage: usage(1, 1) });
    recorder.beginTool("t1", "bash", { command: "echo topsecret" });
    recorder.endTool("t1", "out", true);
    recorder.endTurn();
    recorder.endAgent({ cancelled: false, output: "final" });
    recorder.endSession();

    expect(env.SOSHO_TRACE_PARENT_TRACE_ID).toBeUndefined();
    await provider.forceFlush();
    const spans = exporter.getFinishedSpans();
    const named = (name: string) => spans.filter((span) => span.name === name);
    expect(spans).toHaveLength(6);
    expect(new Set(spans.map((span) => span.spanContext().traceId)).size).toBe(1);

    const session = named("pi session")[0];
    const agent = named("agent")[0];
    const turn = named("turn 0")[0];
    const tool = named("tool bash")[0];
    const [direct, linked] = named("LLM Call");
    if (!(session && agent && turn && tool && direct && linked)) throw new Error("missing span");
    expect(agent.attributes["openinference.span.kind"]).toBe("AGENT");
    expect(agent.attributes["input.value"]).toBe("hello [redacted-secret]");
    expect(agent.attributes["session.id"]).toBe("s1");
    expect(agent.attributes["user.id"]).toBe("u1");
    expect(agent.parentSpanContext?.spanId).toBe(session.spanContext().spanId);
    expect(turn.parentSpanContext?.spanId).toBe(agent.spanContext().spanId);
    expect(direct.attributes["openinference.span.kind"]).toBe("LLM");
    expect(direct.attributes["llm.model_name"]).toBe("main");
    expect(direct.attributes["llm.provider"]).toBe("openai");
    expect(direct.attributes["llm.token_count.total"]).toBe(15);
    expect(String(direct.attributes["output.value"])).toHaveLength(30);
    expect(linked.attributes["openinference.span.kind"]).toBe("CHAIN");
    expect("llm.token_count.total" in linked.attributes).toBe(false);
    expect(tool.attributes["openinference.span.kind"]).toBe("TOOL");
    expect(tool.attributes["tool.name"]).toBe("bash");
    expect(tool.status.code).toBe(2);
    expect(tool.parentSpanContext?.spanId).toBe(turn.spanContext().spanId);
    expect(String(tool.attributes["input.value"]).includes("topsecret")).toBe(false);
  });
});
