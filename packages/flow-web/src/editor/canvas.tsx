import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import type { NodeUpdate, Workflow } from "../api/schema";
import { DROP_RADIUS, type DropTarget, dotNear, dropTarget } from "../layout/drop";
import {
  dotPoint,
  type GraphLayout,
  type NodeLayout,
  type Placement,
  type Point,
  wiredKeys,
  wireEnds,
  wirePath,
} from "../layout/layout";
import type { Marks } from "../problems/marks";
import { type EditorAction, type Selection, selectedIds } from "../state/editor-state";
import { wireKey } from "../state/workflow-ops";
import { Hint, Icon, IconTip } from "../ui/primitives";
import { useBoxSelect, useSpaceHeld } from "./box-select";
import { toWorld, useCamera } from "./camera";
import { CanvasNodes } from "./canvas-nodes";
import type { FrameActions } from "./frame-controls";
import { HelpBox } from "./help-box";

interface Props {
  readonly workflow: Workflow;
  readonly layout: GraphLayout;
  readonly marks: Marks;
  readonly selection: Selection;
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly dispatch: (action: EditorAction) => void;
  readonly view?: RunView;
  readonly boxTool?: boolean;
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

interface Drag {
  readonly node: string;
  readonly path: string;
  readonly at: Point;
}

function inputUnder(clientX: number, clientY: number): DropTarget | null {
  const element = document.elementFromPoint(clientX, clientY);
  const dot = element?.closest("[data-dot='in']");
  if (!(dot instanceof HTMLElement) || dot.closest("[data-readonly]")) return null;
  const { node, port } = dot.dataset;
  return node !== undefined && port !== undefined ? { node, port } : null;
}

type Shared = Pick<Props, "workflow" | "layout" | "marks" | "selection" | "dispatch">;

function WireBadges({ workflow, layout, marks, selection, dispatch }: Shared) {
  return workflow.wires.map((wire) => {
    const id = wireKey(wire);
    const ends = wireEnds(layout, wire);
    if (!ends) return null;
    const issues = marks.wires.get(id);
    const selected = selection.kind === "wire" && selection.id === id;
    const mid = { x: (ends.from.x + ends.to.x) / 2, y: (ends.from.y + ends.to.y) / 2 };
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

function WireHit({ path, onSelect }: { readonly path: string; readonly onSelect: () => void }) {
  return (
    // biome-ignore lint/a11y/useSemanticElements: an SVG path cannot be a button element
    <path
      className="wire-hit"
      d={path}
      role="button"
      tabIndex={0}
      aria-label="Select wire"
      onKeyDown={(event) => {
        if (event.key === "Enter") onSelect();
      }}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
    />
  );
}

function WireLayer({
  layout,
  marks,
  selection,
  dispatch,
  drag,
}: Shared & { readonly drag: Drag | null }) {
  const from = drag ? dotPoint(layout, drag.node, "out", drag.path) : null;
  return (
    <svg className="wires" width={layout.width} height={layout.height} aria-label="Wires">
      <title>Wires</title>
      {layout.scopes.map((scope) =>
        scope.workflow.wires.map((wire) => {
          const inner = scope.prefix !== "";
          const id = `${scope.prefix}${wireKey(wire)}`;
          const ends = wireEnds(layout, wire, scope.prefix);
          if (!ends) return null;
          const path = wirePath(ends.from, ends.to);
          const broken = !inner && (marks.wires.has(id) || ends.dangling);
          return (
            <g key={id} data-wire={id}>
              {inner ? null : (
                <WireHit
                  path={path}
                  onSelect={() => dispatch({ type: "select", selection: { kind: "wire", id } })}
                />
              )}
              <path
                className="wire"
                d={path}
                data-broken={broken ? "" : undefined}
                data-selected={selection.kind === "wire" && selection.id === id ? "" : undefined}
                data-dangling={ends.dangling ? "" : undefined}
                data-inner={inner ? "" : undefined}
              />
            </g>
          );
        }),
      )}
      {drag && from ? <path className="wire wire-draft" d={wirePath(from, drag.at)} /> : null}
    </svg>
  );
}

export function Canvas(props: Props) {
  const { workflow, layout, marks, selection, updates, dispatch, view } = props;
  const frame = useRef<HTMLDivElement>(null);
  const camera = useCamera(frame, layout, selection.kind === "node");
  const [drag, setDrag] = useState<Drag | null>(null);
  const viewRef = useRef(camera.view);
  viewRef.current = camera.view;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;

  const space = useSpaceHeld();
  const selectionRef = useRef(selection);
  selectionRef.current = selection;
  const { box, start: startBox } = useBoxSelect({
    frame,
    view: viewRef,
    layout: layoutRef,
    onBox: (ids, additive) =>
      dispatch({
        type: "select-nodes",
        ids: additive ? [...new Set([...selectedIds(selectionRef.current), ...ids])] : ids,
      }),
  });

  const startWire = useMemo(
    () => (nodeId: string, path: string, event: ReactPointerEvent) => {
      if (event.button !== 0 || view) return;
      event.stopPropagation();
      event.preventDefault();
      window.getSelection()?.removeAllRanges();
      const box = frame.current;
      if (!box) return;
      const place = (clientX: number, clientY: number) =>
        toWorld(viewRef.current, box.getBoundingClientRect(), clientX, clientY);
      setDrag({ node: nodeId, path, at: place(event.clientX, event.clientY) });
      const move = (next: PointerEvent) =>
        setDrag({ node: nodeId, path, at: place(next.clientX, next.clientY) });
      const stop = () => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        window.removeEventListener("pointercancel", cancel);
        setDrag(null);
      };
      const cancel = () => stop();
      const end = (next: PointerEvent) => {
        stop();
        const at = place(next.clientX, next.clientY);
        const target =
          dropTarget(layoutRef.current, at, DROP_RADIUS / viewRef.current.k) ??
          inputUnder(next.clientX, next.clientY);
        if (target) {
          dispatch({
            type: "wire",
            wire: {
              from_node: nodeId,
              from_port: path,
              to_node: target.node,
              to_port: target.port,
            },
          });
        }
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", end);
      window.addEventListener("pointercancel", cancel);
    },
    [dispatch, view],
  );

  const wired = useMemo(() => wiredKeys(layout), [layout]);
  const shared = { workflow, layout, marks, selection, dispatch };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the background pans and clears the selection
    <div
      className="canvas"
      ref={frame}
      data-dragging={drag ? "" : undefined}
      onPointerDownCapture={(event) => {
        const box = frame.current;
        if (!box || view || event.button !== 0) return;
        const k = viewRef.current.k;
        const at = toWorld(
          viewRef.current,
          box.getBoundingClientRect(),
          event.clientX,
          event.clientY,
        );
        const source = dotNear(layoutRef.current, "out", at, DROP_RADIUS / k);
        if (source) startWire(source.node, source.port, event);
      }}
      onPointerDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("[data-node-card],[data-no-pan]")
        )
          return;
        const boxing =
          !view && event.button === 0 && (event.shiftKey || (props.boxTool && !space.current));
        if (boxing) startBox(event);
        else camera.onPointerDown(event);
      }}
      onClick={(event) => {
        if (event.target instanceof Element && event.target.closest("[data-no-pan]")) return;
        dispatch({ type: "select", selection: { kind: "none" } });
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") dispatch({ type: "select", selection: { kind: "none" } });
      }}
    >
      <div
        className="world"
        data-tween={camera.tween ? "" : undefined}
        style={{
          transform: `translate(${camera.view.x}px, ${camera.view.y}px) scale(${camera.view.k})`,
        }}
      >
        <WireLayer {...shared} drag={drag} />
        <CanvasNodes
          layout={layout}
          marks={marks}
          selection={selection}
          updates={updates}
          wired={wired}
          view={view}
          openBlock={props.openBlock}
          dispatch={dispatch}
          onOpen={props.onOpen}
          onToggleFrame={(path) => {
            camera.pin(path);
            props.onToggleFrame(path);
          }}
          onWireStart={startWire}
        />
        {view ? view.badges : <WireBadges {...shared} />}
      </div>
      {box ? (
        <div
          className="cv-box"
          style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
        />
      ) : null}
      <div className="cv-zoom" data-no-pan="" role="toolbar" aria-label="Zoom">
        <IconTip icon="plus" label="Zoom in" side="top" onClick={camera.zoomIn} />
        <IconTip icon="minus" label="Zoom out" side="top" onClick={camera.zoomOut} />
        <IconTip icon="fit" label="Fit graph" side="top" onClick={camera.fit} />
      </div>
      <HelpBox runMode={Boolean(view)} />
    </div>
  );
}
