import { describe, expect, it } from "vitest";
import { failureOf } from "../../../shell/api/http";
import { saveResponseSchema } from "../model/schema/workflow";
import {
  agentNode,
  endNode,
  makeWorkflow,
  NO_LOOKUP,
  port,
  startNode,
} from "../model/test-support";
import { type EditorAction, initialState, isDirty, reduce } from "../parts/editor-state";
import { loadFailureText, REFUSED_TEXT, runSave, versionToOpen } from "./save-flow";

const WORKFLOW = makeWorkflow([
  startNode("s", [port("topic")]),
  agentNode("a", "hi"),
  endNode("e", [{ name: "out", type: { kind: "text" } }]),
]);
const created = saveResponseSchema.parse({
  workflow_id: "demo",
  version: 3,
  created_at: "2026-01-01T00:00:00Z",
  derived: {},
});
const body = (code: string, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ error: { code, message: `${code} text`, ...extra } });

describe("J13 editor save flow", () => {
  it("sends the workflow with its base version, then maps 201, 409, 422, and other failures to state", async () => {
    let state = initialState(WORKFLOW, 2, NO_LOOKUP, 2);
    const dispatch = (action: EditorAction) => {
      state = reduce(state, action);
    };
    dispatch({ type: "add-node", node: agentNode("b", "more") });
    expect(isDirty(state)).toBe(true);
    const sent: { id: string; base: number }[] = [];
    const answer =
      (reply: () => Promise<typeof created>) => async (r: { id: string; baseVersion: number }) => {
        sent.push({ id: r.id, base: r.baseVersion });
        return reply();
      };

    const conflict = await runSave(
      state,
      answer(() =>
        Promise.reject(failureOf(409, body("version_conflict", { current_version: 5 }))),
      ),
      dispatch,
    );
    expect(conflict).toEqual({ kind: "not-saved" });
    expect(state.status).toEqual({ kind: "conflict" });
    expect(state.baseVersion).toBe(2);

    const refused = await runSave(
      state,
      answer(() =>
        Promise.reject(
          failureOf(
            422,
            body("workflow_invalid", { problems: [{ code: "bad", message: "m", node: "a" }] }),
          ),
        ),
      ),
      dispatch,
    );
    expect(refused).toEqual({ kind: "not-saved" });
    expect(state.status).toEqual({ kind: "failed", message: REFUSED_TEXT });
    expect(state.problems).toEqual([
      { code: "bad", message: "m", node: "a", port: null, wire: null },
    ]);

    await runSave(
      state,
      answer(() => Promise.reject(new Error("offline"))),
      dispatch,
    );
    expect(state.status).toEqual({ kind: "failed", message: "offline" });
    await runSave(
      state,
      answer(() => Promise.reject("odd")),
      dispatch,
    );
    expect(state.status).toEqual({ kind: "failed", message: "The save failed." });
    await runSave(
      state,
      answer(() => Promise.reject(failureOf(500, "boom"))),
      dispatch,
    );
    expect(state.status).toEqual({ kind: "failed", message: "HTTP 500" });

    const ok = await runSave(
      state,
      answer(async () => created),
      dispatch,
    );
    expect(ok).toEqual({ kind: "saved", version: 3 });
    expect(state.baseVersion).toBe(3);
    expect(state.openedVersion).toBe(3);
    expect(state.problems).toEqual([]);
    expect(state.status).toEqual({ kind: "idle" });
    expect(isDirty(state)).toBe(false);
    expect(sent).toEqual([
      { id: "demo", base: 2 },
      { id: "demo", base: 2 },
      { id: "demo", base: 2 },
      { id: "demo", base: 2 },
      { id: "demo", base: 2 },
      { id: "demo", base: 2 },
    ]);
  });

  it("opens the wanted version only when it exists, and names a load failure", () => {
    expect(versionToOpen(4, null)).toBe(4);
    expect(versionToOpen(4, 2)).toBe(2);
    expect(versionToOpen(4, 4)).toBe(4);
    expect(versionToOpen(4, 9)).toBe(4);
    expect(loadFailureText(new Error("HTTP 404"))).toBe("HTTP 404");
    expect(loadFailureText("x")).toBe("The workflow did not load.");
  });
});
