import { describe, expect, it } from "vitest";
import { runFileUrl } from "../api/client";
import {
  chipLabel,
  drawnSource,
  emptyOutputsText,
  fileKind,
  formatSize,
  noticeFor,
  prettyJson,
  startNode,
  stopLine,
  tokensText,
} from "./run-facts";

const usage = { input_tokens: 1000, output_tokens: 234, total_tokens: 1234, cost: null };

describe("run facts", () => {
  it("words the stop reason and keeps the error as detail", () => {
    expect(stopLine(null)).toBeNull();
    expect(stopLine({ code: "completed", error: null })?.tone).toBe("ok");
    expect(stopLine({ code: "failed", error: "boom" })).toEqual({
      text: "The run failed.",
      tone: "danger",
      detail: "boom",
    });
    expect(stopLine({ code: "rejected", error: null })?.text).toBe("A person rejected a request.");
    expect(stopLine({ code: "cancelled", error: null })?.tone).toBe("warning");
  });

  it("sums tokens and hides a zero total", () => {
    expect(tokensText({ total: usage, nodes: {} })).toBe("1,234 tokens");
    expect(tokensText({ total: { ...usage, total_tokens: 0 }, nodes: {} })).toBeNull();
    expect(tokensText(null)).toBeNull();
  });

  it("picks the file kind from the media type and the name", () => {
    expect(fileKind({ media_type: "application/json", name: "a", size: 10 })).toBe("json");
    expect(fileKind({ media_type: "application/octet-stream", name: "a.JSON", size: 10 })).toBe(
      "json",
    );
    expect(fileKind({ media_type: "image/png", name: "a.png", size: 10 })).toBe("image");
    expect(fileKind({ media_type: "text/plain; charset=utf-8", name: "a", size: 10 })).toBe("text");
    expect(fileKind({ media_type: "application/octet-stream", name: "notes.md", size: 10 })).toBe(
      "text",
    );
    expect(fileKind({ media_type: "application/pdf", name: "a.pdf", size: 10 })).toBe("download");
    expect(fileKind({ media_type: "text/plain", name: "big.txt", size: 5_000_000 })).toBe(
      "download",
    );
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson("not json")).toBe("not json");
  });

  it("words the chip and the empty outputs", () => {
    expect(chipLabel("rejected")).toBe("Rejected");
    expect(chipLabel("completed")).toBeNull();
    expect(emptyOutputsText(true)).toBe("This run has no outputs yet.");
    expect(emptyOutputsText(false)).toBe("This run gave no outputs.");
  });

  it("builds the file URL under the API prefix", () => {
    expect(runFileUrl("r 1", "sub/a b.json")).toBe("/api/workflow/runs/r%201/files/sub/a%20b.json");
  });

  it("formats sizes", () => {
    expect(formatSize(12)).toBe("12 B");
    expect(formatSize(2048)).toBe("2.0 KB");
    expect(formatSize(3 * 1024 * 1024)).toBe("3.0 MB");
  });

  it("draws the stored workflow and falls back only when it is null", () => {
    expect(drawnSource({ id: "w", nodes: [], wires: [] })).toBe("stored");
    expect(drawnSource(null)).toBe("version");
  });

  it("starts on the route node, else on the failed node", () => {
    expect(startNode(["sub"], "a", "b")).toBe("sub/a");
    expect(startNode([], null, "b")).toBe("b");
    expect(startNode([], null, null)).toBeNull();
  });

  it("notifies only with permission, on a change to waiting or to an end", () => {
    expect(noticeFor("running", "waiting", "Flow", "default")).toBeNull();
    expect(noticeFor(null, "waiting", "Flow", "granted")).toBeNull();
    expect(noticeFor("running", "waiting", "Flow", "granted")?.body).toBe("A run waits for you.");
    expect(noticeFor("waiting", "succeeded", "Flow", "granted")?.body).toBe("A run finished.");
    expect(noticeFor("running", "failed", "Flow", "granted")?.body).toBe("A run failed.");
    expect(noticeFor("succeeded", "succeeded", "Flow", "granted")).toBeNull();
    expect(noticeFor("failed", "cancelled", "Flow", "granted")).toBeNull();
    expect(noticeFor("waiting", "running", "Flow", "granted")).toBeNull();
  });
});
