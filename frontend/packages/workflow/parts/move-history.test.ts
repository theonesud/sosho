import { expect, it } from "vitest";
import {
  agentNode,
  endNode,
  makeWorkflow,
  NO_LOOKUP,
  port,
  startNode,
} from "../model/test-support";
import { layoutGraph } from "../scene/layout";
import { moveGroup, type Overrides } from "../scene/positions";
import { type EditorAction, initialState, isDirty, reduce } from "./editor-state";

const wire = {
  from_node: "s",
  from_port: "topic",
  to_node: "a",
  to_port: "topic",
};

function base() {
  return initialState(
    makeWorkflow([
      startNode("s", [port("topic")]),
      agentNode("a", "Write {topic}"),
      endNode("e", []),
    ]),
    1,
    NO_LOOKUP,
  );
}

const run = (state: ReturnType<typeof base>, ...actions: EditorAction[]) =>
  actions.reduce(reduce, state);

const LAYOUT = layoutGraph(base().workflow, new Map());
const at = LAYOUT.nodes.get("a")?.rect ?? { x: 0, y: 0, width: 0, height: 0 };
const origin = new Map([["a", { x: at.x, y: at.y }]]);
const FAR = { x: at.x + 90, y: at.y };

function dragged(from: Overrides, dx: number, steps: number): readonly EditorAction[] {
  const frames: EditorAction[] = [];
  for (let step = 1; step <= steps; step += 1) {
    frames.push({
      type: "move",
      positions: moveGroup(LAYOUT, from, origin, { x: dx * step, y: 0 }),
    });
  }
  return [...frames, { type: "move-commit", from }];
}

it("keeps edits and moves in one ordered history, without dirtying the workflow", () => {
  const start = base();
  const edited = run(start, { type: "wire", wire });
  const savedJson = edited.savedJson;

  const moved = run(edited, ...dragged(edited.positions, 30, 3));
  expect(moved.positions.get("a")).toEqual(FAR);
  expect(moved.past).toHaveLength(2);
  expect(JSON.stringify(moved.workflow)).toBe(JSON.stringify(edited.workflow));
  expect(isDirty(run(start, ...dragged(start.positions, 30, 2)))).toBe(false);
  expect(moved.savedJson).toBe(savedJson);

  const twice = run(
    moved,
    { type: "select", selection: { kind: "node", id: "e" } },
    { type: "delete-selection" },
  );
  expect(twice.workflow.nodes.map((n) => n.id)).toEqual(["s", "a"]);
  expect(twice.past).toHaveLength(3);
  expect(twice.positions.get("a")).toEqual(FAR);

  const undo: EditorAction = { type: "undo" };
  const one = run(twice, undo);
  expect(one.workflow.nodes.map((n) => n.id)).toEqual(["s", "a", "e"]);
  expect(one.positions.get("a")).toEqual(FAR);

  const two = run(one, undo);
  expect(two.positions.has("a")).toBe(false);
  expect(two.workflow.wires).toHaveLength(1);

  const three = run(two, undo);
  expect(three.workflow.wires).toHaveLength(0);
  expect(three.past).toHaveLength(0);
  expect(three.future).toHaveLength(3);

  const redo: EditorAction = { type: "redo" };
  const again = run(three, redo, redo);
  expect(again.workflow.wires).toHaveLength(1);
  expect(again.positions.get("a")).toEqual(FAR);
  expect(run(again, redo).workflow.nodes.map((n) => n.id)).toEqual(["s", "a"]);

  const cancelled = run(
    edited,
    { type: "move", positions: moved.positions },
    { type: "move", positions: edited.positions },
  );
  expect(cancelled.past).toHaveLength(edited.past.length);
  expect(run(cancelled, { type: "move-commit", from: edited.positions }).past).toHaveLength(
    edited.past.length,
  );

  const deleted = run(
    moved,
    { type: "select", selection: { kind: "node", id: "a" } },
    { type: "delete-selection" },
  );
  expect(deleted.positions.has("a")).toBe(false);
  expect(run(deleted, undo).positions.get("a")).toEqual(FAR);

  const reopened = reduce(moved, {
    type: "load",
    workflow: moved.workflow,
    baseVersion: 2,
    openedVersion: 2,
  });
  expect(reopened.positions.size).toBe(0);
  expect(reopened.past).toHaveLength(0);
});

it("tidy clears every manual position as one undo entry and does not dirty the workflow", () => {
  const start = base();
  const moved = run(start, ...dragged(start.positions, 30, 2));
  expect(moved.positions.size).toBe(1);

  const tidy = run(moved, { type: "tidy" });
  expect(tidy.positions.size).toBe(0);
  expect(tidy.past).toHaveLength(2);
  expect(isDirty(tidy)).toBe(false);
  const again = run(tidy, { type: "tidy" });
  expect(again.past).toBe(tidy.past);
  expect(again.tidyId).toBe(tidy.tidyId + 1);

  const back = run(tidy, { type: "undo" });
  expect(back.positions.get("a")).toEqual({ x: at.x + 60, y: at.y });
  expect(run(back, { type: "redo" }).positions.size).toBe(0);
});
