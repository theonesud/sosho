import { describe, expect, it } from "vitest";
import { endNode, makeWorkflow, port, startNode } from "../model/test-support";
import { startSnapshot } from "./start-snapshot";

describe("start dialog snapshot", () => {
  it("keeps the note and fields it took, whatever the live workflow does later", () => {
    const before = makeWorkflow([startNode("s", [port("topic")]), endNode("e", [])], []);
    const after = makeWorkflow(
      [startNode("s", [port("topic"), port("extra")]), endNode("e", [])],
      [],
    );
    const taken = startSnapshot(before, 3, true);
    expect(taken.note).toBe("The current edit is saved first.");
    expect(taken.fields.map((field) => field.name)).toEqual(["topic"]);
    const later = startSnapshot(after, 4, false);
    expect(later.note).toBe("Version 4");
    expect(later.fields.map((field) => field.name)).toEqual(["topic", "extra"]);
    expect(taken.note).toBe("The current edit is saved first.");
  });
});
