import type { Edge, Node } from "../api/schema";
import { cssVars } from "../css-vars";
import { NumberControl, Segmented, SwitchControl } from "../form/controls";
import type { NodeStatus } from "../run/run-state";
import { edgeLabelled, outputOffset, outputReach } from "../state/branches";
import type { EdgePatch } from "../state/editor";
import { edgeKey, loopPatch } from "../state/graph";
import type { Rect } from "./geometry";
import type { ConnectDrag } from "./interaction";

interface EdgeGroupProps {
  readonly placed: readonly PlacedEdge[];
  readonly selectedId: string | null;
  readonly editable: boolean;
  readonly statusOf?: ((nodeId: string) => NodeStatus | undefined) | undefined;
  readonly preview: ConnectDrag | null;
  readonly edgeProblem: (edge: Edge) => string | null;
  readonly onPatch: (id: string, patch: EdgePatch) => void;
}

export function EdgeGroup({
  placed,
  selectedId,
  editable,
  statusOf,
  preview,
  edgeProblem,
  onPatch,
}: EdgeGroupProps) {
  const selected = placed.find((item) => item.id === selectedId);
  return (
    <>
      <EdgeSvg placed={placed} selectedId={selectedId} preview={preview} statusOf={statusOf} />
      <EdgeLabels placed={placed} selectedId={selectedId} edgeProblem={edgeProblem} />
      {selected && editable ? (
        <EdgePanel item={selected} disabled={!editable} onPatch={onPatch} />
      ) : null}
    </>
  );
}

interface PlacedEdge {
  readonly edge: Edge;
  readonly id: string;
  readonly path: string;
  readonly mid: Point;
  readonly above?: boolean;
  readonly labelled: boolean;
}

export function placeEdges(
  edges: readonly Edge[],
  rects: ReadonlyMap<string, Rect>,
  nodes: ReadonlyMap<string, Node> = new Map(),
): readonly PlacedEdge[] {
  const bounds = graphBounds(rects.values());
  const placed: PlacedEdge[] = [];
  for (const edge of edges) {
    const source = rects.get(edge.source);
    const target = rects.get(edge.target);
    if (!source || !target) continue;
    const sourceNode = nodes.get(edge.source);
    const offset = sourceNode === undefined ? 0 : outputOffset(sourceNode, edge.when);
    const reach = sourceNode === undefined ? 0 : outputReach(sourceNode);
    const [from, to] = edgeEnds(source, target, offset, reach);
    const labelled = edgeLabelled(edge, sourceNode);
    const id = edgeKey(edge);
    if (edge.loop) {
      const route = loopRoute(from, to, bounds);
      placed.push({
        edge,
        id,
        path: route.path,
        mid: route.mid,
        above: route.above,
        labelled,
      });
    } else {
      placed.push({
        edge,
        id,
        path: edgePath(from, to),
        mid: edgeMidpoint(from, to),
        labelled,
      });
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

function EdgeSvg({ placed, selectedId, preview, statusOf }: EdgeSvgProps) {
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

function labelText(edge: Edge): string {
  return edge.when ? edge.when : "loop";
}

interface LabelProps {
  readonly item: PlacedEdge;
  readonly selected: boolean;
  readonly problem: string | null;
}

function EdgeLabel({ item, selected, problem }: LabelProps) {
  const { edge, id, mid } = item;
  if (!item.labelled) return null;
  return (
    <button
      type="button"
      className="cv-edge-label"
      data-edge-id={id}
      data-selected={selected ? "" : undefined}
      data-invalid={problem === null ? undefined : ""}
      aria-pressed={selected}
      aria-label={`Edit edge ${labelText(edge)}${problem === null ? "" : `. ${problem}`}`}
      style={cssVars({ "--x": `${mid.x}px`, "--y": `${mid.y}px` })}
    >
      {labelText(edge)}
    </button>
  );
}

interface EdgeLabelsProps {
  readonly placed: readonly PlacedEdge[];
  readonly selectedId: string | null;
  readonly edgeProblem: (edge: Edge) => string | null;
}

function EdgeLabels({ placed, selectedId, edgeProblem }: EdgeLabelsProps) {
  return placed.map((item) => (
    <EdgeLabel
      key={item.id}
      item={item}
      selected={item.id === selectedId}
      problem={edgeProblem(item.edge)}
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

function EdgePanel({ item, disabled, onPatch }: EdgePanelProps) {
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

function edgeEnds(source: Rect, target: Rect, offset = 0, reach = 0): readonly [Point, Point] {
  return [
    { x: source.x + source.width + reach, y: source.y + source.height / 2 + offset },
    { x: target.x, y: target.y + target.height / 2 },
  ];
}

export function edgePath(from: Point, to: Point): string {
  const reach = Math.max(MIN_CURVE, Math.abs(to.x - from.x) / 2);
  return `M${from.x},${from.y} C${from.x + reach},${from.y} ${to.x - reach},${to.y} ${to.x},${to.y}`;
}

function edgeMidpoint(from: Point, to: Point): Point {
  return { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
}

interface LoopRoute {
  readonly path: string;
  readonly mid: Point;
  readonly above: boolean;
}

interface Bounds {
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
