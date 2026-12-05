import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { layoutGraph } from "../layout/layout";
import { marksOf } from "../problems/marks";
import { initialState, isDirty, reduce } from "../state/editor-state";
import { withPathId } from "../state/workflow-ops";
import { flow, NO_LOOKUP, subWorkflow, workflowNode } from "../test-support";
import { NodeCard } from "./node-card";
import { nodeRules } from "./read-only";

const sub = subWorkflow("sub", ["topic"], ["topic"]);
const parent = flow([
  workflowNode("f", "sub", 1, { inputs: [], outputs: [] }),
  ...sub.nodes.slice(0, 1),
]);

function markup(depth: number): string {
  const layout = layoutGraph(sub, new Map());
  const first = sub.nodes[0];
  const placed = first ? layout.nodes.get(first.id) : undefined;
  if (!first || !placed) throw new Error("missing node");
  return renderToStaticMarkup(
    <NodeCard
      node={withPathId(first, "f/start")}
      layout={placed}
      selected={false}
      marks={marksOf([], sub)}
      update={null}
      readOnly={nodeRules(depth).readOnly}
      actions={null}
      wired={new Set()}
      onSelect={() => undefined}
      onToggle={() => undefined}
      onWireStart={() => undefined}
    />,
  );
}

describe("read only inner nodes", () => {
  it("gives inner nodes no select, no wire and no switch rights", () => {
    expect(nodeRules(0)).toEqual({
      readOnly: false,
      selectable: true,
      canWire: true,
      canSwitch: true,
    });
    for (const depth of [1, 2]) {
      expect(nodeRules(depth)).toEqual({
        readOnly: true,
        selectable: false,
        canWire: false,
        canSwitch: false,
      });
    }
  });

  it("marks the inner card as read only so that no wire can end on its dots", () => {
    expect(markup(1)).toContain('data-readonly=""');
    expect(markup(0)).not.toContain("data-readonly");
  });

  it("keeps the workflow clean when an inner path is selected and deleted", () => {
    let state = initialState(parent, 1, NO_LOOKUP);
    state = reduce(state, { type: "select", selection: { kind: "node", id: "f/start" } });
    state = reduce(state, { type: "delete-selection" });
    expect(isDirty(state)).toBe(false);
    expect(state.workflow.nodes).toHaveLength(2);
  });
});
