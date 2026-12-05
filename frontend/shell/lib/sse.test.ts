import { describe, expect, it } from "vitest";
import { parseFrames } from "./sse";

describe("server sent frames", () => {
  it("parses server sent frames across chunk borders and the end frame", () => {
    const first = parseFrames('id: 1\ndata: {"a":1}\n\nid: 2\nda');
    expect(first.frames).toEqual([{ event: "message", data: '{"a":1}' }]);
    const second = parseFrames(`${first.rest}ta: {"b":2}\n\nevent: end\ndata: {}\n\n`);
    expect(second.frames.map((frame) => frame.event)).toEqual(["message", "end"]);
    expect(second.rest).toBe("");
  });
});
