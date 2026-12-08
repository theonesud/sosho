import { memo, type PointerEvent as ReactPointerEvent, useMemo, useRef } from "react";
import { mergeSelection, type SelectMode } from "../../../shell/canvas/select-mode";
import type { Marks } from "../model/problems";
import type { NodeUpdate, ValueSource } from "../model/schema/workflow";
import { pendingUpdate, switchVersion, withPathId } from "../model/workflow-ops";
import { type EditorAction, type Selection, selectedIds } from "../parts/editor-state";
import type { GraphLayout, NodeLayout, Placement } from "../scene/layout";
import type { RunView } from "./canvas";
import type { FrameActions } from "./frame-controls";
import { NodeCard } from "./node-card";
import { nodeRules } from "./read-only";

export interface NodesProps {
  readonly layout: GraphLayout;
  readonly marks: Marks;
  readonly selection: Selection;
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly sources: Readonly<Record<string, Readonly<Record<string, ValueSource>>>>;
  readonly wired: ReadonlySet<string>;
  readonly view: RunView | undefined;
  readonly openBlock: string | null;
  readonly dispatch: (action: EditorAction) => void;
  readonly onOpen: (workflowId: string) => void;
  readonly onToggleFrame: (path: string) => void;
  readonly onOpenNode?: ((id: string) => void) | undefined;
  readonly onWireStart: (nodeId: string, path: string, event: ReactPointerEvent) => void;
}

interface Handlers {
  readonly select: (place: Placement, mode: SelectMode) => void;
  readonly toggleOpen: (path: string, port: string) => void;
  readonly wireStart: (place: Placement, port: string, event: ReactPointerEvent) => void;
  readonly open: (workflowId: string) => void;
  readonly toggleFrame: (path: string) => void;
  readonly patch: (id: string, version: number) => void;
}

function actionsFor(
  place: Placement,
  frame: NodeLayout["frame"] | undefined,
  update: NodeUpdate | undefined,
  openBlock: string | null,
  handlers: Handlers,
): FrameActions | null {
  if (!frame) return null;
  const rules = nodeRules(place.depth);
  return {
    update: !rules.canSwitch ? null : pendingUpdate(place.node, update),
    openBlock,
    onOpen: handlers.open,
    onSwitch: !rules.canSwitch ? null : (version) => handlers.patch(place.node.id, version),
    onToggle: () => handlers.toggleFrame(place.path),
  };
}

interface PlacedProps {
  readonly place: Placement;
  readonly layout: NodeLayout;
  readonly selected: boolean;
  readonly marks: Marks;
  readonly update: NodeUpdate | undefined;
  readonly sources: Readonly<Record<string, ValueSource>> | undefined;
  readonly wired: ReadonlySet<string>;
  readonly openBlock: string | null;
  readonly handlers: Handlers;
}

const PlacedNode = memo(function PlacedNode(props: PlacedProps) {
  const { place, layout, handlers, update } = props;
  const rules = nodeRules(place.depth);
  const inner = rules.readOnly;
  const node = inner ? withPathId(place.node, place.path) : place.node;
  const actions = useMemo(
    () => actionsFor(place, layout.frame, update, props.openBlock, handlers),
    [place, layout.frame, update, props.openBlock, handlers],
  );
  return (
    <NodeCard
      node={node}
      layout={layout}
      selected={props.selected}
      marks={inner ? NO_MARKS : props.marks}
      update={inner ? null : pendingUpdate(place.node, update)}
      readOnly={inner}
      sources={inner ? undefined : props.sources}
      actions={actions}
      wired={props.wired}
      onSelect={(mode) => handlers.select(place, mode)}
      onToggle={(path) => handlers.toggleOpen(place.path, path)}
      onWireStart={(path, event) => handlers.wireStart(place, path, event)}
    />
  );
});

function useHandlers(props: NodesProps): Handlers {
  const latest = useRef(props);
  latest.current = props;
  return useMemo(
    () => ({
      select: (place, mode) => {
        const { selection, dispatch, onOpenNode } = latest.current;
        if (!nodeRules(place.depth).selectable) return;
        if (mode === "toggle") dispatch({ type: "toggle-node", id: place.path });
        else if (mode === "add")
          dispatch({
            type: "select-nodes",
            ids: mergeSelection(selectedIds(selection), [place.path], true),
          });
        else {
          dispatch({ type: "select", selection: { kind: "node", id: place.path } });
          onOpenNode?.(place.path);
        }
      },
      toggleOpen: (nodeId, path) => latest.current.dispatch({ type: "toggle-open", nodeId, path }),
      wireStart: (place, port, event) => {
        if (nodeRules(place.depth).canWire) latest.current.onWireStart(place.path, port, event);
      },
      open: (workflowId) => latest.current.onOpen(workflowId),
      toggleFrame: (path) => latest.current.onToggleFrame(path),
      patch: (id, version) =>
        latest.current.dispatch({
          type: "patch",
          nodeId: id,
          change: (node) => switchVersion(node, version),
        }),
    }),
    [],
  );
}

export function CanvasNodes(props: NodesProps) {
  const { layout, marks, selection, view } = props;
  const handlers = useHandlers(props);
  const chosen = new Set(selectedIds(selection));
  return layout.order.map((place) => {
    const nodeLayout = layout.nodes.get(place.path);
    if (!nodeLayout) return null;
    const update = props.updates[place.node.id];
    if (view) {
      const actions = actionsFor(place, nodeLayout.frame, update, props.openBlock, handlers);
      return view.renderNode(place, nodeLayout, actions);
    }
    return (
      <PlacedNode
        key={place.path}
        place={place}
        layout={nodeLayout}
        selected={chosen.has(place.path)}
        marks={marks}
        update={update}
        sources={props.sources[place.node.id]}
        wired={props.wired}
        openBlock={props.openBlock}
        handlers={handlers}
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
  soft: new Set(),
};
