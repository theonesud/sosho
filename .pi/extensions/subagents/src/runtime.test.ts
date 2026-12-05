import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setImmediate as nextTurn } from "node:timers/promises";
import { describe, expect, it } from "vitest";
import {
  BoundedBuffer,
  buildSubagentCliArgs,
  getSubagentDepth,
  getSubagentOutputDir,
  isSubagentDepthAllowed,
  MAX_STREAM_BUFFER_BYTES,
  TierSemaphoreRegistry,
} from "./runtime.ts";

describe("J14 subagent runtime", () => {
  it("tracks the depth with SOSHO_SUBAGENT_DEPTH and not with SOSHO_TRACE_PARENT_DEPTH", () => {
    expect(getSubagentDepth({ SOSHO_TRACE_PARENT_DEPTH: "9" })).toBe(0);
    expect(isSubagentDepthAllowed({ SOSHO_SUBAGENT_DEPTH: "0" })).toBe(true);
    expect(isSubagentDepthAllowed({ SOSHO_SUBAGENT_DEPTH: "1" })).toBe(true);
    expect(isSubagentDepthAllowed({ SOSHO_SUBAGENT_DEPTH: "2" })).toBe(true);
    expect(isSubagentDepthAllowed({ SOSHO_SUBAGENT_DEPTH: "3" })).toBe(false);
  });

  it("builds child arguments without a session and picks the output folder once", () => {
    const args = buildSubagentCliArgs("litellm", "subagent", "hello");
    expect(args).toContain("--no-session");
    expect(args).toContain("--print");
    const work = mkdtempSync(join(tmpdir(), "subagent-out-"));
    try {
      expect(getSubagentOutputDir(work, {})).toBe(join(work, ".pi", "scratchpad", "subagents"));
      expect(getSubagentOutputDir(work, { SOSHO_PERMANENT_DIR: join(work, "perm") })).toBe(
        join(work, "perm", "subagents"),
      );
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  });

  it("caps the stream buffer at 2 MiB and marks the cut", () => {
    const buf = new BoundedBuffer(MAX_STREAM_BUFFER_BYTES);
    const chunk = Buffer.alloc(512 * 1024, "a");
    for (let at = 0; at < 6; at += 1) buf.append(chunk);
    expect(buf.bytes).toBe(MAX_STREAM_BUFFER_BYTES);
    expect(buf.isTruncated).toBe(true);
    expect(buf.toString()).toContain("stream truncated");
  });

  it("serializes local-uncensored to one run while cloud runs go parallel up to the tier limit", async () => {
    const registry = new TierSemaphoreRegistry();
    const local = registry.get("local-uncensored", 1);
    const cloud = registry.get("subagent", 3);
    expect(registry.get("local-uncensored", 1)).toBe(local);
    const names = ["L1", "L2", "C1", "C2", "C3", "C4"];
    const gates = new Map(names.map((name) => [name, Promise.withResolvers<void>()]));
    const running = new Set<string>();
    const task = (name: string) => async () => {
      running.add(name);
      await gates.get(name)?.promise;
      running.delete(name);
    };
    const open = (name: string) => gates.get(name)?.resolve();
    const active = () => [...running].sort();

    const runs = [
      local.run(task("L1")),
      local.run(task("L2")),
      cloud.run(task("C1")),
      cloud.run(task("C2")),
      cloud.run(task("C3")),
      cloud.run(task("C4")),
    ];
    await nextTurn();
    expect(active()).toEqual(["C1", "C2", "C3", "L1"]);
    expect([local.activeCount, cloud.activeCount]).toEqual([1, 3]);

    open("L1");
    open("C2");
    await nextTurn();
    expect(active()).toEqual(["C1", "C3", "C4", "L2"]);
    expect([local.activeCount, cloud.activeCount]).toEqual([1, 3]);

    for (const name of names) open(name);
    await Promise.all(runs);
    expect(active()).toEqual([]);
    expect([local.activeCount, cloud.activeCount]).toEqual([0, 0]);
  });
});
