import { wirePoint } from "../../../shell/canvas/scene";
import { Hint, Icon, IconTip } from "../../../shell/ui/primitives";
import type { Marks } from "../model/problems";
import type { Workflow } from "../model/schema/workflow";
import { wireKey } from "../model/workflow-ops";
import type { EditorAction, Selection } from "../parts/editor-state";
import { type GraphLayout, wireEnds } from "../scene/layout";

interface Props {
  readonly workflow: Workflow;
  readonly layout: GraphLayout;
  readonly marks: Marks;
  readonly selection: Selection;
  readonly dispatch: (action: EditorAction) => void;
}

export function WireBadges({ workflow, layout, marks, selection, dispatch }: Props) {
  return workflow.wires.map((wire) => {
    const id = wireKey(wire);
    const ends = wireEnds(layout, wire);
    if (!ends) return null;
    const issues = marks.wires.get(id);
    const selected = selection.kind === "wire" && selection.id === id;
    const mid = wirePoint(ends.from, ends.to, 0.5, ends);
    if (!issues && !selected && !ends.dangling) return null;
    const messages = issues ?? ["This wire has no matching dot. Save to see the reason."];
    return (
      <div className="wire-badges" key={id} style={{ left: mid.x, top: mid.y }} data-no-pan="">
        {issues || ends.dangling ? (
          <Hint
            side="top"
            render={<span className="mark" />}
            label={
              <span className="mark-text">
                {messages.map((message) => (
                  <span key={message}>{message}</span>
                ))}
              </span>
            }
          >
            <span role="img" aria-label="Problem with this wire">
              <Icon name="danger" size={14} />
            </span>
          </Hint>
        ) : null}
        {selected ? (
          <IconTip
            icon="trash"
            label="Delete wire"
            danger
            side="top"
            onClick={() => dispatch({ type: "delete-selection" })}
          />
        ) : null}
      </div>
    );
  });
}
