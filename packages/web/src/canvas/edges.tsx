import { Input } from "@ui-sdk/react/input";
import { useState } from "react";
import type { Edge } from "../api/schema";
import { cssVars } from "../css-vars";
import { NumberControl, Segmented, SwitchControl } from "../form/controls";
import type { NodeStatus } from "../run/run-state";
import type { EdgePatch } from "../state/editor";
import { edgeKey, loopPatch } from "../state/graph";
import type { Rect } from "./geometry";
import type { ConnectDrag } from "./interaction";

export function hasLabel(edge: Edge): boolean {
  return Boolean(edge.when) || edge.loop === true;
}

interface EdgeGroupProps {
  readonly placed: readonly PlacedEdge[];
  readonly selectedId: string | null;
  readonly hoveredId: string | null;
  readonly editable: boolean;
  readonly statusOf?: ((nodeId: string) => NodeStatus | undefined) | undefined;
  readonly preview: ConnectDrag | null;
  readonly canLabel: (edge: Edge) => boolean;
  readonly onPatch: (id: string, patch: EdgePatch) => void;
}

export function EdgeGroup({
  placed,
  selectedId,
  hoveredId,
  editable,
  statusOf,
  preview,
  canLabel,
  onPatch,
}: EdgeGroupProps) {
  const selected = placed.find((item) => item.id === selectedId);
  return (
    <>
      <EdgeSvg placed={placed} selectedId={selectedId} preview={preview} statusOf={statusOf} />
      <EdgeLabels
        placed={placed}
        selectedId={selectedId}
        hoveredId={hoveredId}
        editable={editable}
        canLabel={canLabel}
        onPatch={onPatch}
      />
      {selected && editable ? (
        <EdgePanel item={selected} disabled={!editable} onPatch={onPatch} />
      ) : null}
    </>
  );
}

export interface PlacedEdge {
  readonly edge: Edge;
  readonly id: string;
  readonly path: string;
  readonly mid: Point;
  readonly above?: boolean;
}

export function placeEdges(
  edges: readonly Edge[],
  rects: ReadonlyMap<string, Rect>,
): readonly PlacedEdge[] {
  const bounds = graphBounds(rects.values());
  const placed: PlacedEdge[] = [];
  for (const edge of edges) {
    const source = rects.get(edge.source);
    const target = rects.get(edge.target);
    if (!source || !target) continue;
    const [from, to] = edgeEnds(source, target);
    const id = edgeKey(edge);
    if (edge.loop) {
      const route = loopRoute(from, to, bounds);
      placed.push({ edge, id, path: route.path, mid: route.mid, above: route.above });
    } else {
      placed.push({ edge, id, path: edgePath(from, to), mid: edgeMidpoint(from, to) });
    }
  }
  return placed;
}

interface EdgeSvgProps {
  readonly placed: readonly PlacedEdge[];
  readonly selectedId: string | null;
  readonly preview?: { readonly from: Point; readonly to: Point } | null;
  readonly statusOf?: ((nodeId: string) => NodeStatus | undefined) | undefined;
}

export function EdgeSvg({ placed, selectedId, preview, statusOf }: EdgeSvgProps) {
  return (
    <svg className="cv-edges" aria-hidden="true">
      <defs>
        <marker
          id="cv-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="8"
          markerHeight="8"
          orient="auto"
        >
          <path d="M1 1L9 5L1 9z" className="cv-arrow-head" />
        </marker>
      </defs>
      {placed.map(({ edge, id, path }) => (
        <g
          key={id}
          className="cv-edge"
          data-edge-id={id}
          data-loop={edge.loop ? "" : undefined}
          data-selected={id === selectedId ? "" : undefined}
          data-active={statusOf?.(edge.target) === "running" ? "" : undefined}
          style={cssVars({ "--d": `path("${path}")` })}
        >
          <path className="cv-edge-line" d={path} markerEnd="url(#cv-arrow)" />
          <path className="cv-edge-hit" d={path} />
        </g>
      ))}
      {preview ? (
        <path
          className="cv-edge-preview"
          d={edgePath(preview.from, preview.to)}
          markerEnd="url(#cv-arrow)"
        />
      ) : null}
    </svg>
  );
}

interface EdgeLabelsProps {
  readonly placed: readonly PlacedEdge[];
  readonly selectedId: string | null;
  readonly hoveredId: string | null;
  readonly editable: boolean;
  readonly canLabel: (edge: Edge) => boolean;
  readonly onPatch: (id: string, patch: EdgePatch) => void;
}

function labelText(edge: Edge): string {
  return edge.when ? edge.when : "loop";
}

interface LabelProps {
  readonly item: PlacedEdge;
  readonly selected: boolean;
  readonly visible: boolean;
  readonly editable: boolean;
  readonly offerable: boolean;
  readonly onWhen: (when: string) => void;
}

function EdgeLabel({ item, selected, visible, editable, offerable, onWhen }: LabelProps) {
  const { edge, id, mid } = item;
  const [editing, setEditing] = useState(false);
  const [text, setText] = useState("");
  const labelled = hasLabel(edge);
  const position = cssVars({ "--x": `${mid.x}px`, "--y": `${mid.y}px` });

  function open() {
    setText(edge.when ?? "");
    setEditing(true);
  }
  function commit() {
    setEditing(false);
    if (text.trim() !== (edge.when ?? "")) onWhen(text.trim());
  }

  if (editing) {
    return (
      <Input
        className="cv-edge-input mono"
        aria-label="Edge condition"
        placeholder="Condition"
        autoFocus
        spellCheck={false}
        value={text}
        style={position}
        data-edge-id={id}
        onValueChange={setText}
        onBlur={commit}
        onKeyDown={(event) => {
          if (event.key === "Enter") commit();
          if (event.key === "Escape") {
            event.stopPropagation();
            setEditing(false);
          }
        }}
      />
    );
  }
  if (!labelled && !(editable && visible && offerable)) return null;
  return (
    <button
      type="button"
      className="cv-edge-label"
      data-ghost={labelled ? undefined : ""}
      data-edge-id={id}
      data-selected={selected ? "" : undefined}
      style={position}
      onClick={editable ? open : undefined}
    >
      {labelled ? labelText(edge) : "+ condition"}
    </button>
  );
}

export function EdgeLabels({
  placed,
  selectedId,
  hoveredId,
  editable,
  canLabel,
  onPatch,
}: EdgeLabelsProps) {
  return placed.map((item) => (
    <EdgeLabel
      key={item.id}
      item={item}
      selected={item.id === selectedId}
      visible={item.id === selectedId || item.id === hoveredId}
      editable={editable}
      offerable={canLabel(item.edge)}
      onWhen={(when) => onPatch(item.id, { when: when === "" ? null : when })}
    />
  ));
}

interface EdgePanelProps {
  readonly item: PlacedEdge;
  readonly disabled: boolean;
  readonly onPatch: (id: string, patch: EdgePatch) => void;
}

const LIMIT_OPTIONS = [
  { value: "exit", label: "Exit" },
  { value: "fail", label: "Fail" },
] as const;

export function EdgePanel({ item, disabled, onPatch }: EdgePanelProps) {
  const { edge, id, mid } = item;
  const loop = edge.loop === true;
  return (
    <fieldset
      className="cv-edge-panel"
      data-no-pan
      data-above={item.above ? "" : undefined}
      aria-label="Edge settings"
      style={cssVars({ "--x": `${mid.x}px`, "--y": `${mid.y}px` })}
    >
      <div className="cv-edge-row">
        <span>Loop</span>
        <SwitchControl
          label="Loop"
          checked={loop}
          disabled={disabled}
          onChange={(next) => onPatch(id, loopPatch(edge, next))}
        />
      </div>
      {loop ? (
        <>
          <div className="cv-edge-row">
            <span>Max iterations</span>
            <NumberControl
              label="Max iterations"
              value={edge.max_iterations ?? null}
              integer
              min={1}
              max={50}
              disabled={disabled}
              onChange={(next) => onPatch(id, { max_iterations: next })}
            />
          </div>
          <div className="cv-edge-row">
            <span>On limit</span>
            <Segmented
              label="On limit"
              value={edge.on_limit ?? "exit"}
              options={LIMIT_OPTIONS}
              disabled={disabled}
              onChange={(next) => onPatch(id, { on_limit: next })}
            />
          </div>
        </>
      ) : null}
    </fieldset>
  );
}

export interface Point {
  readonly x: number;
  readonly y: number;
}

const MIN_CURVE = 40;

export function edgeEnds(source: Rect, target: Rect): readonly [Point, Point] {
  return [
    { x: source.x + source.width, y: source.y + source.height / 2 },
    { x: target.x, y: target.y + target.height / 2 },
  ];
}

export function edgePath(from: Point, to: Point): string {
  const reach = Math.max(MIN_CURVE, Math.abs(to.x - from.x) / 2);
  return `M${from.x},${from.y} C${from.x + reach},${from.y} ${to.x - reach},${to.y} ${to.x},${to.y}`;
}

export function edgeMidpoint(from: Point, to: Point): Point {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

export interface LoopRoute {
  readonly path: string;
  readonly mid: Point;
  readonly above: boolean;
}

export interface Bounds {
  readonly top: number;
  readonly bottom: number;
}

const LOOP_CLEARANCE = 40;
const LOOP_REACH = 48;

export function graphBounds(rects: Iterable<Rect>): Bounds {
  let top = Number.POSITIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  for (const rect of rects) {
    top = Math.min(top, rect.y);
    bottom = Math.max(bottom, rect.y + rect.height);
  }
  return Number.isFinite(top) ? { top, bottom } : { top: 0, bottom: 0 };
}

export function loopRoute(from: Point, to: Point, bounds: Bounds): LoopRoute {
  const above = (from.y + to.y) / 2 <= (bounds.top + bounds.bottom) / 2;
  const lift = above ? bounds.top - LOOP_CLEARANCE : bounds.bottom + LOOP_CLEARANCE;
  const apexX = (from.x + to.x) / 2;
  const out = from.x + LOOP_REACH;
  const into = to.x - LOOP_REACH;
  const path =
    `M${from.x},${from.y} C${out},${from.y} ${out},${lift} ${apexX},${lift} ` +
    `C${into},${lift} ${into},${to.y} ${to.x},${to.y}`;
  return { path, mid: { x: apexX, y: lift }, above };
}
