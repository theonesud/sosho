import { type ReactNode, type RefObject, useMemo } from "react";
import { CanvasHost, type CanvasProbe } from "../../../shell/canvas/canvas-host";
import { HelpBox } from "../../../shell/canvas/help-box";
import type { CanvasInteractions, ContextRequest } from "../../../shell/canvas/scene";
import { mergeSelection } from "../../../shell/canvas/select-mode";
import type { MoveNodes } from "../../../shell/canvas/use-node-drag";
import type { CardSpec } from "../../../shell/inspector/node-card";
import type { Marks } from "../model/problems";
import type { NodeUpdate, ValueSource, Workflow } from "../model/schema/workflow";
import { wireKey } from "../model/workflow-ops";
import { useArrowMoves } from "../parts/arrow-moves";
import { type EditorAction, type Selection, selectedIds } from "../parts/editor-state";
import { classifyTarget, inputNameFor } from "../parts/wire-target";
import type { GraphLayout, NodeLayout, Placement } from "../scene/layout";
import { wiredKeys } from "../scene/layout";
import { sceneOf } from "../scene/scene";
import { CanvasNodes } from "./canvas-nodes";
import type { FrameActions } from "./frame-controls";
import { WireBadges } from "./wire-badges";

export interface CanvasProps {
  readonly workflow: Workflow;
  readonly layout: GraphLayout;
  readonly settled: GraphLayout;
  readonly marks: Marks;
  readonly selection: Selection;
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly sources: Readonly<Record<string, Readonly<Record<string, ValueSource>>>>;
  readonly dispatch: (action: EditorAction) => void;
  readonly view?: RunView;
  readonly viewKey: string;
  readonly memoryScope?: string;
  readonly card: CardSpec | null;
  readonly onOpenNode?: (id: string) => void;
  readonly onContext?: (request: ContextRequest) => void;
  readonly onDismiss?: () => void;
  readonly probe?: RefObject<CanvasProbe | null>;
  readonly onMoveNode: MoveNodes;
  readonly openBlock: string | null;
  readonly onOpen: (workflowId: string) => void;
  readonly onToggleFrame: (path: string) => void;
}

export interface RunView {
  readonly renderNode: (
    place: Placement,
    layout: NodeLayout,
    actions: FrameActions | null,
  ) => ReactNode;
  readonly badges: ReactNode;
}

const noContext = () => undefined;
const noDismiss = () => undefined;

function interactionsOf(props: CanvasProps): CanvasInteractions | null {
  const { selection, dispatch } = props;
  if (props.view) return null;
  return {
    onContext: props.onContext ?? noContext,
    onDismiss: props.onDismiss ?? noDismiss,
    onBox: (ids, additive) =>
      dispatch({
        type: "select-nodes",
        ids: mergeSelection(selectedIds(selection), ids, additive),
      }),
    classify: (from, to, ignore) => classifyTarget(props.workflow, props.layout, from, to, ignore),
    wireInto: (to) => {
      const found = props.workflow.wires.find(
        (wire) => wire.to_node === to.node && wire.to_port === to.port,
      );
      return found
        ? { id: wireKey(found), from: { node: found.from_node, port: found.from_port } }
        : null;
    },
    onReconnect: (from, to, next) =>
      dispatch({
        type: "reconnect",
        from: { from_node: from.node, from_port: from.port, to_node: to.node, to_port: to.port },
        to: next
          ? {
              from_node: from.node,
              from_port: from.port,
              to_node: next.node,
              to_port: inputNameFor(props.workflow, from, next),
            }
          : null,
      }),
    onConnect: (from, to) =>
      dispatch({
        type: "wire",
        wire: {
          from_node: from.node,
          from_port: from.port,
          to_node: to.node,
          to_port: inputNameFor(props.workflow, from, to),
        },
      }),
  };
}

export function Canvas(props: CanvasProps) {
  const { workflow, layout, marks, selection, dispatch, view } = props;
  const scene = useMemo(() => sceneOf(layout), [layout]);
  const { settled } = props;
  const fitScene = useMemo(() => sceneOf(settled), [settled]);
  const { scopes } = layout;
  const wired = useMemo(() => wiredKeys(scopes), [scopes]);
  const markedEdges = useMemo(() => new Set(marks.wires.keys()), [marks.wires]);
  const interactions = interactionsOf(props);
  useArrowMoves({ moves: props.onMoveNode, scene: fitScene, selected: selectedIds(selection) });
  return (
    <CanvasHost
      scene={scene}
      fitScene={fitScene}
      viewKey={props.viewKey}
      memoryScope={props.memoryScope ?? props.viewKey}
      interactions={interactions}
      {...(props.probe ? { probe: props.probe } : {})}
      card={props.card}
      selectedEdge={selection.kind === "wire" ? selection.id : null}
      markedEdges={markedEdges}
      onSelectEdge={(id) => dispatch({ type: "select", selection: { kind: "wire", id } })}
      onClear={() => dispatch({ type: "select", selection: { kind: "none" } })}
      onMoveNode={props.onMoveNode}
      selectedNodes={selectedIds(selection)}
      overlay={
        view ? (
          view.badges
        ) : (
          <WireBadges
            workflow={workflow}
            layout={layout}
            marks={marks}
            selection={selection}
            dispatch={dispatch}
          />
        )
      }
      help={<HelpBox section="workflow" readOnly={Boolean(view)} />}
    >
      {(api) => (
        <CanvasNodes
          layout={layout}
          marks={marks}
          selection={selection}
          updates={props.updates}
          sources={props.sources}
          wired={wired}
          view={view}
          openBlock={props.openBlock}
          dispatch={dispatch}
          onOpen={props.onOpen}
          onToggleFrame={(path) => {
            api.pin(path);
            props.onToggleFrame(path);
          }}
          onOpenNode={props.onOpenNode}
          onWireStart={api.startWire}
        />
      )}
    </CanvasHost>
  );
}
