import type { PointerEvent as ReactPointerEvent } from "react";
import { mergeSelection } from "../../../shell/canvas/select-mode";
import type { Marks } from "../model/problems";
import type { NodeUpdate } from "../model/schema/workflow";
import { pendingUpdate, switchVersion, withPathId } from "../model/workflow-ops";
import { type EditorAction, type Selection, selectedIds } from "../parts/editor-state";
import type { FrameActions } from "../parts/frame-controls";
import type { GraphLayout, Placement } from "../scene/layout";
import type { RunView } from "./canvas";
import { NodeCard } from "./node-card";
import { nodeRules } from "./read-only";

export interface NodesProps {
  readonly layout: GraphLayout;
  readonly marks: Marks;
  readonly selection: Selection;
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly wired: ReadonlySet<string>;
  readonly view: RunView | undefined;
  readonly openBlock: string | null;
  readonly dispatch: (action: EditorAction) => void;
  readonly onOpen: (workflowId: string) => void;
  readonly onToggleFrame: (path: string) => void;
  readonly onOpenNode?: ((id: string) => void) | undefined;
  readonly onWireStart: (nodeId: string, path: string, event: ReactPointerEvent) => void;
}

function actionsFor(place: Placement, props: NodesProps): FrameActions | null {
  const frame = props.layout.nodes.get(place.path)?.frame;
  if (!frame) return null;
  const rules = nodeRules(place.depth);
  const id = place.node.id;
  return {
    update: !rules.canSwitch ? null : pendingUpdate(place.node, props.updates[id]),
    openBlock: props.openBlock,
    onOpen: props.onOpen,
    onSwitch: !rules.canSwitch
      ? null
      : (version) =>
          props.dispatch({
            type: "patch",
            nodeId: id,
            change: (node) => switchVersion(node, version),
          }),
    onToggle: () => props.onToggleFrame(place.path),
  };
}

export function CanvasNodes(props: NodesProps) {
  const { layout, marks, selection, view, dispatch } = props;
  return layout.order.map((place) => {
    const nodeLayout = layout.nodes.get(place.path);
    if (!nodeLayout) return null;
    const actions = actionsFor(place, props);
    if (view) return view.renderNode(place, nodeLayout, actions);
    const rules = nodeRules(place.depth);
    const inner = rules.readOnly;
    const node = inner ? withPathId(place.node, place.path) : place.node;
    return (
      <NodeCard
        key={place.path}
        node={node}
        layout={nodeLayout}
        selected={selectedIds(selection).includes(place.path)}
        marks={inner ? NO_MARKS : marks}
        update={inner ? null : pendingUpdate(place.node, props.updates[place.node.id])}
        readOnly={inner}
        actions={actions}
        wired={props.wired}
        onSelect={(mode) => {
          if (!rules.selectable) return;
          if (mode === "toggle") dispatch({ type: "toggle-node", id: place.path });
          else if (mode === "add")
            dispatch({
              type: "select-nodes",
              ids: mergeSelection(selectedIds(selection), [place.path], true),
            });
          else {
            dispatch({ type: "select", selection: { kind: "node", id: place.path } });
            props.onOpenNode?.(place.path);
          }
        }}
        onToggle={(path) => dispatch({ type: "toggle-open", nodeId: place.path, path })}
        onWireStart={(path, event) => {
          if (rules.canWire) props.onWireStart(place.path, path, event);
        }}
      />
    );
  });
}

const NO_MARKS: Marks = {
  nodes: new Map(),
  inputs: new Map(),
  outputs: new Map(),
  wires: new Map(),
  workflow: [],
};
