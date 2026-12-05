import { describe, expect, it } from "vitest";
import { initialValues, problemsByField, submitValues } from "./forms";

describe("run forms", () => {
  it("fills typed defaults and prefill values, and drops unset fields on submit", () => {
    const values = initialValues([
      { name: "topic", type: { kind: "text" }, initial: null },
      { name: "count", type: { kind: "number" }, initial: 3 },
      { name: "ok", type: { kind: "yes_no" }, initial: null },
      { name: "tone", type: { kind: "choice", options: ["warm", "dry"] }, initial: null },
      { name: "tags", type: { kind: "list", item: { kind: "text" } }, initial: ["a"] },
      {
        name: "doc",
        type: { kind: "object", fields: [{ name: "id", type: { kind: "number" } }] },
        initial: null,
      },
    ]);
    expect(values).toEqual({
      topic: undefined,
      count: 3,
      ok: false,
      tone: "warm",
      tags: ["a"],
      doc: { id: 0 },
    });
    expect(submitValues(values)).toEqual({
      count: 3,
      ok: false,
      tone: "warm",
      tags: ["a"],
      doc: { id: 0 },
    });
  });

  it("groups reply problems by their field name", () => {
    const found = problemsByField([
      "value.age: expected a number",
      "value.tags[1]: expected text",
      "value.age: too large",
      "something else",
    ]);
    expect(found.get("age")).toHaveLength(2);
    expect(found.get("tags")).toEqual(["value.tags[1]: expected text"]);
    expect(found.get("something")).toEqual(["something else"]);
  });
});
