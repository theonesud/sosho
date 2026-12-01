import { Menu, MenuContent, MenuItem } from "@ui-sdk/react/menu";
import { type PointerEvent as ReactPointerEvent, useMemo, useRef, useState } from "react";
import type {
  Catalog,
  Edge,
  Issue,
  JsonValue,
  KindEntry,
  Node,
  NodeKind,
  TriggerInfo,
  WorkflowSummary,
} from "../api/schema";
import { isJsonValue, isNodeKind } from "../api/schema";
import { cssVars } from "../css-vars";
import { nodeDisplayName } from "../display";
import { IssueList } from "../form/controls";
import { templateRefs } from "../form/node-rules";
import type { ProblemSink } from "../form/problem-report";
import { NodeForm } from "../form/schema-form";
import { kindFormOf } from "../form/trigger";
import { kindMeta } from "../meta";
import type { NodeStatus } from "../run/run-state";
import { nodeStatusMeta, type RunInputApi, RunNodeBody, type RunNodeInfo } from "../run/run-views";
import {
  HANDLE_GAP,
  HANDLE_HEIGHT,
  HANDLE_WIDTH,
  minNodeHeight,
  outputNames,
} from "../state/branches";
import { type EdgePatch, type Selection, selectedIds, singleNode } from "../state/editor";
import { Hint, Icon, IconTip, JsonViewer } from "../ui/primitives";
import { useCamera, useCameraFollow, useZoomControls, ZoomControls } from "./camera";
import { EdgeGroup, placeEdges } from "./edges";
import type { Rect } from "./geometry";
import { HelpBox, useBoxSelect, useCanvasInput, useConnectDrag } from "./interaction";
import { useCanvasLayout } from "./layout";

interface CanvasProps {
  readonly nodes: readonly Node[];
  readonly edges: readonly Edge[];
  readonly selection: Selection;
  readonly select: SelectApi;
  readonly boxTool: boolean;
  readonly edit: EditApi;
  readonly invalid?: ReadonlyMap<string, readonly Issue[]>;
  readonly run?: RunApi;
}

function SelectionBox({ box }: { readonly box: Rect }) {
  return (
    <div
      className="cv-box"
      aria-hidden="true"
      style={cssVars({
        "--bx": `${box.x}px`,
        "--by": `${box.y}px`,
        "--bw": `${box.width}px`,
        "--bh": `${box.height}px`,
      })}
    />
  );
}

function useCanvasWiring({ nodes, edges, selection, select, boxTool, edit }: CanvasProps) {
  const frame = useRef<HTMLDivElement>(null);
  const world = useRef<HTMLDivElement>(null);
  const { layout, version, sizeRef } = useCanvasLayout(nodes, edges);
  const placed = useMemo(
    () => placeEdges(edges, layout.rects, new Map(nodes.map((node) => [node.id, node]))),
    [nodes, edges, layout.rects],
  );
  const { moveTo, getView, onPointerDown: camera, wasDragged } = useCamera(frame, world);
  const connecting = useConnectDrag({ frame, getView, onConnect: edit.connect });
  const expandedId = singleNode(selection);
  useCameraFollow({
    frame,
    world,
    layout,
    version,
    expandedId,
    resetKey: edit.editable,
    moveTo,
    getView,
  });
  const zoom = useZoomControls({ frame, layout, getView, moveTo });
  const boxing = useBoxSelect({
    frame,
    getView,
    rects: layout.rects,
    enabled: edit.editable,
    tool: boxTool,
    onBox: select.many,
  });
  const { onClick, handleDown } = useCanvasInput({
    rects: layout.rects,
    selection,
    select,
    editable: edit.editable,
    wasDragged,
    wasBoxing: boxing.wasBoxing,
    connecting,
  });
  const onPointerDown = (event: ReactPointerEvent) => {
    if (!boxing.onPointerDown(event)) camera(event);
  };
  return {
    frame,
    world,
    layout,
    placed,
    sizeRef,
    onPointerDown,
    connecting,
    zoom,
    onClick,
    handleDown,
    expandedId,
    box: boxing.box,
  };
}

export function Canvas(props: CanvasProps) {
  const { nodes, selection, run, invalid, edit, boxTool } = props;
  const wiring = useCanvasWiring(props);
  const { connecting, layout, zoom } = wiring;
  const selectedEdge = selection.kind === "edge" ? selection.id : null;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: the frame handles pan and empty clicks
    // biome-ignore lint/a11y/useKeyWithClickEvents: Esc and the node buttons give keyboard access
    <div
      className="cv-frame"
      ref={wiring.frame}
      data-tool={edit.editable && boxTool ? "select" : undefined}
      data-boxing={wiring.box ? "" : undefined}
      onPointerDown={wiring.onPointerDown}
      onClick={wiring.onClick}
    >
      <div className="cv-world" ref={wiring.world}>
        <EdgeGroup
          placed={wiring.placed}
          selectedId={selectedEdge}
          editable={edit.editable}
          preview={connecting.drag}
          statusOf={run?.statusOf}
          edgeProblem={edit.edgeProblem}
          onPatch={edit.patchEdge}
        />
        <NodeLayer
          nodes={nodes}
          rects={layout.rects}
          expandedId={wiring.expandedId}
          selectedIds={new Set(selectedIds(selection))}
          connectTarget={connecting.drag?.target ?? null}
          edit={edit}
          invalid={invalid}
          run={run}
          sizeRef={wiring.sizeRef}
          onHandleDown={wiring.handleDown}
        />
      </div>
      {wiring.box ? <SelectionBox box={wiring.box} /> : null}
      <HelpBox runMode={!edit.editable} />
      <ZoomControls onZoomIn={zoom.zoomIn} onZoomOut={zoom.zoomOut} onFit={zoom.fit} />
    </div>
  );
}

interface NodeLayerProps {
  readonly nodes: readonly Node[];
  readonly rects: ReadonlyMap<string, Rect>;
  readonly expandedId: string | null;
  readonly selectedIds: ReadonlySet<string>;
  readonly connectTarget: string | null;
  readonly edit: EditApi;
  readonly invalid?: ReadonlyMap<string, readonly Issue[]> | undefined;
  readonly run?: RunApi | undefined;
  readonly sizeRef: (id: string) => (element: HTMLElement | null) => void;
  readonly onHandleDown: (node: Node) => HandleDown;
}

function NodeLayer(props: NodeLayerProps) {
  const { nodes, rects, expandedId, selectedIds, connectTarget, edit, invalid, run } = props;
  const taken = useMemo(() => new Set(nodes.map((node) => node.id)), [nodes]);
  return nodes.map((node) => {
    const rect = rects.get(node.id);
    return rect ? (
      <NodeCard
        key={node.id}
        node={node}
        rect={rect}
        expanded={node.id === expandedId}
        selected={selectedIds.has(node.id)}
        status={run?.statusOf(node.id)}
        run={run?.infoOf(node.id)}
        issues={invalid?.get(node.id)}
        sizeRef={props.sizeRef(node.id)}
        edit={edit}
        taken={taken}
        connectTarget={connectTarget === node.id}
        onHandleDown={props.onHandleDown(node)}
      />
    ) : null;
  });
}

interface NodeCardProps {
  readonly node: Node;
  readonly rect: Rect;
  readonly expanded: boolean;
  readonly selected: boolean;
  readonly status?: NodeStatus | undefined;
  readonly run?: RunNodeInfo | undefined;
  readonly sizeRef: (element: HTMLElement | null) => void;
  readonly issues?: readonly Issue[] | undefined;
  readonly edit: EditApi;
  readonly taken: ReadonlySet<string>;
  readonly connectTarget: boolean;
  readonly onHandleDown: HandleDown;
}

function nodeJson(node: Node): JsonValue | null {
  const parsed: unknown = JSON.parse(JSON.stringify(node));
  return isJsonValue(parsed) ? parsed : null;
}

function StatusSlot({ status }: { readonly status: NodeStatus | undefined }) {
  if (!status) return <span className="cv-status" aria-hidden="true" />;
  return (
    <span
      className="cv-status"
      data-status={status}
      role="img"
      aria-label={nodeStatusMeta(status).label}
    >
      <Icon name={nodeStatusMeta(status).icon} size={14} />
    </span>
  );
}

function Placeholder({ node }: { readonly node: Node }) {
  const json = nodeJson(node);
  return json === null ? null : (
    <JsonViewer value={json} label={`${nodeDisplayName(node)} settings`} />
  );
}

function NodeBody({
  node,
  issues,
  edit,
  taken,
}: Pick<NodeCardProps, "node" | "issues" | "edit" | "taken">) {
  const form = kindFormOf(node.kind);
  const errors = (issues ?? []).filter((issue) => issue.severity === "error");
  const warnings = (issues ?? []).filter((issue) => issue.severity === "warning");
  const notes = <IssueList tone="warning" messages={warnings.map((issue) => issue.message)} />;
  if (form) {
    return (
      <>
        {notes}
        <form.Body node={node} issues={errors} edit={edit} />
      </>
    );
  }
  const schema = edit.catalog?.kinds.find((entry) => entry.kind === node.kind)?.json_schema;
  return (
    <>
      {schema ? null : <IssueList messages={errors.map((issue) => issue.message)} />}
      {notes}
      {schema ? (
        <NodeForm
          node={node}
          schema={schema}
          catalog={edit.catalog}
          taken={taken}
          disabled={!edit.editable}
          workflows={edit.workflows}
          refs={templateRefs(edit.upstreamOf(node.id), edit.catalog)}
          issues={errors}
          sink={edit.problems}
          advanced={{
            open: edit.advancedOf(node.id),
            set: (open) => edit.setAdvanced(node.id, open),
            autoOpened: edit.autoOpenedOf(node.id),
            markAutoOpened: () => edit.markAutoOpened(node.id),
          }}
          onChange={(next) => edit.updateNode(node.id, next)}
        />
      ) : (
        <Placeholder node={node} />
      )}
    </>
  );
}

function invalidMessages(node: Node, issues: readonly Issue[] | undefined, live: boolean) {
  const errors = (issues ?? []).filter((issue) => issue.severity === "error");
  const form = kindFormOf(node.kind);
  if (form && live) return form.messages(node, errors);
  return errors.map((issue) => issue.message);
}

const warningMessages = (issues: readonly Issue[] | undefined): readonly string[] =>
  (issues ?? []).filter((issue) => issue.severity === "warning").map((issue) => issue.message);

function NodeActions({ nodeId, edit }: { readonly nodeId: string; readonly edit: EditApi }) {
  return (
    <span className="cv-node-actions" data-no-pan>
      <IconTip icon="copy" label="Copy node" shortcut="mod+c" onClick={() => void edit.copy()} />
      <IconTip icon="duplicate" label="Duplicate node" shortcut="mod+d" onClick={edit.duplicate} />
      <IconTip
        icon="trash"
        label="Delete node"
        shortcut="delete"
        onClick={() => edit.deleteNode(nodeId)}
      />
    </span>
  );
}

interface NodeHeadProps {
  readonly node: Node;
  readonly messages: readonly string[];
  readonly warnings: readonly string[];
  readonly expanded: boolean;
  readonly flagged: boolean;
  readonly status: NodeCardProps["status"];
}

function NodeHead({ node, messages, warnings, expanded, flagged, status }: NodeHeadProps) {
  const kind = kindMeta[node.kind];
  const name = nodeDisplayName(node);
  const lines = expanded ? [name] : [name, ...messages, ...warnings];
  const label = lines.map((line, at) => (
    // biome-ignore lint/suspicious/noArrayIndexKey: two lines can share the same text
    <div key={`${at}:${line}`}>{line}</div>
  ));
  return (
    <Hint
      label={label}
      render={<button type="button" className="cv-node-head" aria-expanded={expanded} />}
    >
      <span className="cv-node-chip">
        <Icon name={kind.icon} size={16} className="cv-node-icon" />
      </span>
      <span className="cv-node-name">{name}</span>
      {flagged ? (
        <span className="cv-flag" role="img" aria-label="Has validation issues">
          <Icon name="warning" size={14} />
        </span>
      ) : warnings.length > 0 ? (
        <span
          className="cv-flag"
          data-tone="warning"
          role="img"
          aria-label="Has validation warnings"
        >
          <Icon name="warning" size={14} />
        </span>
      ) : (
        <StatusSlot status={status} />
      )}
    </Hint>
  );
}

function NodeCard(props: NodeCardProps) {
  const { node, rect, expanded, selected, status, run, sizeRef, issues, edit, connectTarget } =
    props;
  const { onHandleDown } = props;
  const messages = invalidMessages(node, issues, edit.editable && !run);
  const invalid = messages.length > 0;
  const inline = kindFormOf(node.kind) !== undefined && expanded;
  return (
    <div
      ref={sizeRef}
      className="cv-node"
      data-node-id={node.id}
      data-kind={node.kind}
      data-status={status}
      data-expanded={expanded ? "" : undefined}
      data-selected={selected ? "" : undefined}
      data-invalid={invalid && !inline ? "" : undefined}
      data-connect-target={connectTarget ? "" : undefined}
      style={cssVars({
        "--x": `${rect.x}px`,
        "--y": `${rect.y}px`,
        "--min-h": `${minNodeHeight(node)}px`,
      })}
    >
      <div className="cv-node-top">
        <NodeHead
          node={node}
          messages={messages}
          warnings={status ? [] : warningMessages(issues)}
          expanded={expanded}
          flagged={invalid && !status}
          status={status}
        />
        {expanded && edit.editable && !run ? <NodeActions nodeId={node.id} edit={edit} /> : null}
      </div>
      {expanded ? (
        <div className="cv-node-body" data-no-pan>
          {run ? (
            <RunNodeBody node={node} info={run} />
          ) : (
            <NodeBody node={node} issues={issues} edit={edit} taken={props.taken} />
          )}
        </div>
      ) : null}
      {edit.editable && edit.catalog ? (
        <OutputHandles
          node={node}
          kinds={edit.catalog.kinds}
          edit={edit}
          onPointerDown={onHandleDown}
        />
      ) : (
        <StaticPorts node={node} />
      )}
    </div>
  );
}

function StaticPorts({ node }: { readonly node: Node }) {
  const names = outputNames(node);
  if (names.length === 0) return null;
  return (
    <div className="cv-handles" style={{ gap: HANDLE_GAP, width: HANDLE_WIDTH }}>
      {names.map((name) => (
        <span key={name} className="cv-handle cv-handle-branch" style={{ height: HANDLE_HEIGHT }}>
          <span>{name}</span>
        </span>
      ))}
    </div>
  );
}

type HandleDown = (event: ReactPointerEvent, onClick: () => void, when?: string) => void;

interface OutputHandleProps {
  readonly node: string;
  readonly branch?: string | undefined;
  readonly kinds: readonly KindEntry[];
  readonly canAdd: (kind: string) => boolean;
  readonly onPointerDown: HandleDown;
  readonly onAdd: (kind: string, when?: string) => void;
}

function OutputHandle({ node, branch, kinds, canAdd, onPointerDown, onAdd }: OutputHandleProps) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button
        ref={button}
        type="button"
        className={branch === undefined ? "cv-handle" : "cv-handle cv-handle-branch"}
        style={branch === undefined ? undefined : { height: HANDLE_HEIGHT }}
        data-no-pan
        aria-label={`Add a node after ${node}${branch === undefined ? "" : ` on ${branch}`}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onPointerDown={(event) => onPointerDown(event, () => setOpen(true), branch)}
        onKeyDown={(event) => {
          if (event.key !== "Enter" && event.key !== " ") return;
          event.preventDefault();
          setOpen(true);
        }}
      >
        {branch === undefined ? <Icon name="plus" size={12} /> : <span>{branch}</span>}
      </button>
      <Menu open={open} onOpenChange={(next) => setOpen(next)}>
        <MenuContent data-no-pan anchor={button.current} side="right" align="start" sideOffset={8}>
          {kinds
            .filter((entry) => canAdd(entry.kind))
            .map((entry) => (
              <MenuItem
                key={entry.kind}
                value={entry.kind}
                onSelect={() => onAdd(entry.kind, branch)}
              >
                <span className="cv-kind-item">
                  {isNodeKind(entry.kind) ? (
                    <Icon name={kindMeta[entry.kind].icon} size={14} />
                  ) : null}
                  {entry.title}
                </span>
              </MenuItem>
            ))}
        </MenuContent>
      </Menu>
    </>
  );
}

interface OutputHandlesProps {
  readonly node: Node;
  readonly kinds: readonly KindEntry[];
  readonly edit: Pick<EditApi, "canAddAfter" | "addAfter">;
  readonly onPointerDown: HandleDown;
}

export function OutputHandles({ node, kinds, edit, onPointerDown }: OutputHandlesProps) {
  const names = outputNames(node);
  const common = {
    node: nodeDisplayName(node),
    kinds,
    canAdd: (kindName: string) => isNodeKind(kindName) && edit.canAddAfter(node.id, kindName),
    onPointerDown,
    onAdd: (kindName: string, when?: string) => edit.addAfter(node.id, kindName, when),
  };
  if (names.length === 0) return <OutputHandle {...common} />;
  return (
    <fieldset
      className="cv-handles"
      aria-label="Outputs"
      style={{ gap: HANDLE_GAP, width: HANDLE_WIDTH }}
    >
      {names.map((name) => (
        <OutputHandle key={name} {...common} branch={name} />
      ))}
    </fieldset>
  );
}

export interface TriggerApi {
  readonly info: TriggerInfo | null;
  readonly error: string | null;
  readonly refresh: () => void;
}

export interface EditApi {
  readonly triggers: TriggerApi;
  readonly editable: boolean;
  readonly catalog: Catalog | null;
  readonly runInput: RunInputApi;
  readonly canAddAfter: (source: string, kind: NodeKind) => boolean;
  readonly edgeProblem: (edge: Edge) => string | null;
  readonly upstreamOf: (id: string) => readonly Node[];
  readonly workflowId: string | null;
  readonly workflows: readonly WorkflowSummary[];
  readonly nodeCount: number;
  readonly selectedCount: number;
  readonly canDelete: boolean;
  readonly canPaste: boolean;
  readonly copy: () => Promise<void>;
  readonly paste: () => void;
  readonly duplicate: () => void;
  readonly deleteSelected: () => void;
  readonly selectAll: () => void;
  readonly problems: ProblemSink;
  readonly advancedOf: (id: string) => boolean;
  readonly setAdvanced: (id: string, open: boolean) => void;
  readonly autoOpenedOf: (id: string) => boolean;
  readonly markAutoOpened: (id: string) => void;
  readonly updateNode: (id: string, node: Node) => void;
  readonly deleteNode: (id: string) => void;
  readonly addAfter: (from: string, kind: string, when?: string) => void;
  readonly connect: (source: string, target: string, when?: string) => void;
  readonly patchEdge: (id: string, patch: EdgePatch) => void;
}

export interface RunApi {
  readonly statusOf: (nodeId: string) => NodeStatus | undefined;
  readonly infoOf: (nodeId: string) => RunNodeInfo;
}

export interface SelectApi {
  readonly set: (selection: Selection) => void;
  readonly toggle: (id: string) => void;
  readonly many: (ids: readonly string[]) => void;
}
