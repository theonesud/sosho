import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { describe, expect, it } from "vitest";
import { formatTraceparent, readInheritedParent } from "./parent.ts";
import { Recorder } from "./recorder.ts";

const traceId = "a".repeat(32);
const spanId = "b".repeat(16);

describe("J14 child traces", () => {
  it("reads the inherited parent from the environment and writes a traceparent", () => {
    expect(
      readInheritedParent({
        SOSHO_TRACE_PARENT_TRACE_ID: traceId.toUpperCase(),
        SOSHO_TRACE_PARENT_SPAN_ID: spanId,
        SOSHO_TRACE_PARENT_SESSION_ID: "run-1",
        SOSHO_TRACE_PARENT_DEPTH: "2",
      }),
    ).toEqual({ traceId, spanId, sessionId: "run-1", depth: 2 });
    expect(readInheritedParent({})).toBeUndefined();
    expect(
      readInheritedParent({
        SOSHO_TRACE_PARENT_TRACE_ID: "0".repeat(32),
        SOSHO_TRACE_PARENT_SPAN_ID: spanId,
      }),
    ).toBeUndefined();
    expect(
      readInheritedParent({
        SOSHO_TRACE_PARENT_TRACE_ID: "short",
        SOSHO_TRACE_PARENT_SPAN_ID: spanId,
      }),
    ).toBeUndefined();
    expect(formatTraceparent(traceId, spanId)).toBe(`00-${traceId}-${spanId}-01`);
  });

  it("joins the parent trace, deepens the depth, and restores the environment at the end", async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({
      spanProcessors: [new SimpleSpanProcessor({ exporter })],
    });
    const parentTrace = "c".repeat(32);
    const parentSpan = "d".repeat(16);
    const env: NodeJS.ProcessEnv = {
      SOSHO_TRACE_PARENT_TRACE_ID: parentTrace,
      SOSHO_TRACE_PARENT_SPAN_ID: parentSpan,
    };
    const child = new Recorder({
      tracer: provider.getTracer("test"),
      identity: { sessionId: "s2" },
      maxChars: 100,
      inherited: { traceId: parentTrace, spanId: parentSpan, depth: 1 },
      env,
    });
    child.beginAgent("sub");
    expect(env.SOSHO_TRACE_PARENT_DEPTH).toBe("2");
    child.endSession();
    await provider.forceFlush();
    const spans = exporter.getFinishedSpans();
    expect(spans.every((span) => span.spanContext().traceId === parentTrace)).toBe(true);
    expect(spans.find((span) => span.name === "pi session")?.parentSpanContext?.spanId).toBe(
      parentSpan,
    );
    expect(env.SOSHO_TRACE_PARENT_TRACE_ID).toBe(parentTrace);
    expect(env.SOSHO_TRACE_PARENT_DEPTH).toBeUndefined();
  });
});
