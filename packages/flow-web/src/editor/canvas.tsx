import {
  type ReactNode,
  type PointerEvent as ReactPointerEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { FlowNode, NodeUpdate, Wire, Workflow } from "../api/schema";
import {
  dotPoint,
  type GraphLayout,
  type NodeLayout,
  type Point,
  wireEnds,
  wirePath,
} from "../layout/layout";
import type { Marks } from "../problems/marks";
import type { EditorAction, Selection } from "../state/editor-state";
import { wireKey } from "../state/workflow-ops";
import { Icon, IconTip, Tip } from "../ui/icons";
import { toWorld, useCamera } from "./camera";
import { NodeCard } from "./node-card";

interface Props {
  readonly workflow: Workflow;
  readonly layout: GraphLayout;
  readonly marks: Marks;
  readonly selection: Selection;
  readonly updates: Readonly<Record<string, NodeUpdate>>;
  readonly dispatch: (action: EditorAction) => void;
  readonly view?: RunView;
}

export interface RunView {
  readonly renderNode: (node: FlowNode, layout: NodeLayout) => ReactNode;
  readonly badges: ReactNode;
}

interface Drag {
  readonly node: string;
  readonly path: string;
  readonly at: Point;
}

function isTyping(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.closest("input, textarea, select, [contenteditable='true']") !== null;
}

function inputUnder(clientX: number, clientY: number): { node: string; port: string } | null {
  const element = document.elementFromPoint(clientX, clientY);
  const dot = element?.closest("[data-dot='in']");
  if (!(dot instanceof HTMLElement)) return null;
  const { node, port } = dot.dataset;
  return node !== undefined && port !== undefined ? { node, port } : null;
}

type Shared = Omit<Props, "updates" | "view">;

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
          <Tip
            className="mark"
            side="top"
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
          </Tip>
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
  workflow,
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
      {workflow.wires.map((wire: Wire) => {
        const id = wireKey(wire);
        const ends = wireEnds(layout, wire);
        if (!ends) return null;
        const path = wirePath(ends.from, ends.to);
        const broken = marks.wires.has(id) || ends.dangling;
        return (
          <g key={id} data-wire={id}>
            <WireHit
              path={path}
              onSelect={() => dispatch({ type: "select", selection: { kind: "wire", id } })}
            />
            <path
              className="wire"
              d={path}
              data-broken={broken ? "" : undefined}
              data-selected={selection.kind === "wire" && selection.id === id ? "" : undefined}
              data-dangling={ends.dangling ? "" : undefined}
            />
          </g>
        );
      })}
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

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (view || (event.key !== "Delete" && event.key !== "Backspace")) return;
      if (isTyping(event.target) || selection.kind === "none") return;
      event.preventDefault();
      dispatch({ type: "delete-selection" });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selection, dispatch, view]);

  const startWire = useMemo(
    () => (nodeId: string, path: string, event: ReactPointerEvent) => {
      if (event.button !== 0 || view) return;
      event.stopPropagation();
      const box = frame.current;
      if (!box) return;
      const place = (clientX: number, clientY: number) =>
        toWorld(viewRef.current, box.getBoundingClientRect(), clientX, clientY);
      setDrag({ node: nodeId, path, at: place(event.clientX, event.clientY) });
      const move = (next: PointerEvent) =>
        setDrag({ node: nodeId, path, at: place(next.clientX, next.clientY) });
      const end = (next: PointerEvent) => {
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", end);
        setDrag(null);
        const target = inputUnder(next.clientX, next.clientY);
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
    },
    [dispatch, view],
  );

  const wired = useMemo(
    () =>
      new Set(
        workflow.wires.flatMap((w) => [
          `in:${w.to_node}:${w.to_port}`,
          `out:${w.from_node}:${w.from_port}`,
        ]),
      ),
    [workflow.wires],
  );
  const shared = { workflow, layout, marks, selection, dispatch };
  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the background pans and clears the selection
    <div
      className="canvas"
      ref={frame}
      data-dragging={drag ? "" : undefined}
      onPointerDown={(event) => {
        if (
          event.target instanceof Element &&
          event.target.closest("[data-node-card],[data-no-pan]")
        )
          return;
        camera.onPointerDown(event);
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
        {workflow.nodes.map((node) => {
          const nodeLayout = layout.nodes.get(node.id);
          if (!nodeLayout) return null;
          if (view) return view.renderNode(node, nodeLayout);
          return (
            <NodeCard
              key={node.id}
              node={node}
              layout={nodeLayout}
              selected={selection.kind === "node" && selection.id === node.id}
              marks={marks}
              updateAvailable={updates[node.id]?.update_available === true}
              wired={wired}
              onSelect={() =>
                dispatch({ type: "select", selection: { kind: "node", id: node.id } })
              }
              onToggle={(path) => dispatch({ type: "toggle-open", nodeId: node.id, path })}
              onWireStart={(path, event) => startWire(node.id, path, event)}
            />
          );
        })}
        {view ? view.badges : <WireBadges {...shared} />}
      </div>
      <div className="zoom float" data-no-pan="" role="toolbar" aria-label="Zoom">
        <IconTip icon="plus" label="Zoom in" side="top" onClick={camera.zoomIn} />
        <IconTip icon="minus" label="Zoom out" side="top" onClick={camera.zoomOut} />
        <IconTip icon="fit" label="Fit to view" side="top" onClick={camera.fit} />
      </div>
    </div>
  );
}
