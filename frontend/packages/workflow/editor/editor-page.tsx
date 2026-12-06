import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { ContextRequest } from "../../../shell/canvas/scene";
import { useLeaveGuard } from "../../../shell/frame/leave-dialog";
import { navigate } from "../../../shell/frame/router";
import { Hud } from "../../../shell/hud/hud";
import type { Notify } from "../../../shell/lib/note";
import { Callout } from "../../../shell/ui/callout";
import { PageState } from "../../../shell/ui/page-state";
import { api } from "../api/client";
import type { LibraryItem, NodeType, WorkflowNode } from "../model/schema/workflow";
import { newNode, nodeLabel } from "../model/workflow-ops";
import { resolveTarget, selectionForTarget } from "../parts/context-menu";
import { useEditing } from "../parts/editing";
import { RunHistory } from "../parts/history";
import { HudTools } from "../parts/hud-tools";
import { openPanelId } from "../parts/panel-target";
import { RunControl } from "../parts/start-dialog";
import { useCollapse } from "../parts/use-collapse";
import { useSubs } from "../parts/use-subs";
import { layoutGraph } from "../scene/layout";
import { nextScope, type PositionScope } from "../scene/positions";
import { useNodePositions } from "../scene/use-node-positions";
import { Canvas } from "./canvas";
import { CanvasMenu, type CanvasMenuState } from "./canvas-menu";
import { type Catalog, CatalogContext } from "./catalog";
import { AddNodeMenu, SaveButton } from "./hud-parts";
import { NodePanel } from "./panel/panel";
import { type Loaded, useEditor, useLoaded } from "./use-editor";

interface Props {
  readonly workflowId: string;
  readonly version: number | null;
  readonly name: string | null;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly onSaved: () => void;
  readonly onOpenRun: (runId: string) => void;
  readonly onOpenWorkflow: (workflowId: string) => void;
  readonly notify: Notify;
}

function nodeId(): string {
  return `n${crypto.randomUUID().slice(0, 8)}`;
}

function Ready(props: Props & { readonly data: Extract<Loaded, { kind: "ready" }> }) {
  const { workflowId, data, onOpenRun, onOpenWorkflow } = props;
  const [library, setLibrary] = useState<readonly LibraryItem[]>(data.catalog.library);
  const refreshLibrary = useCallback(async () => setLibrary(await api.library()), []);
  const catalog = useMemo<Catalog>(
    () => ({ ...data.catalog, library, refreshLibrary }),
    [data.catalog, library, refreshLibrary],
  );
  const editor = useEditor(data.workflow, data.latest, data.version, library);
  const { state, dispatch, marks } = editor;
  const known = useRef({ opened: state.openedVersion, latest: state.baseVersion });
  known.current = { opened: state.openedVersion, latest: state.baseVersion };
  useEffect(() => {
    if (data.version === known.current.opened && data.latest === known.current.latest) return;
    dispatch({
      type: "load",
      workflow: data.workflow,
      baseVersion: data.latest,
      openedVersion: data.version,
    });
  }, [data, dispatch]);
  const subs = useSubs(state.workflow);
  const collapse = useCollapse();
  const dagreLayout = useMemo(
    () =>
      layoutGraph(state.workflow, state.open, {
        frames: { resolve: subs.resolve, collapsed: collapse.collapsed, failures: subs.failed },
      }),
    [state.workflow, state.open, subs.resolve, subs.failed, collapse.collapsed],
  );
  const savedVersion = useRef<number | null>(null);
  const scopeRef = useRef<PositionScope | null>(null);
  const positionScope = nextScope(
    scopeRef.current,
    workflowId,
    props.version,
    savedVersion.current,
  );
  scopeRef.current = positionScope;
  if (positionScope.version === savedVersion.current) savedVersion.current = null;
  const { layout, move } = useNodePositions(dagreLayout, positionScope.id);
  const dirty = editor.dirty;
  useLeaveGuard(dirty);
  const { selection } = state;
  const [panelId, setPanelId] = useState<string | null>(null);
  const shownId = openPanelId(selection, panelId);
  useEffect(() => {
    if (panelId !== null && shownId === null) setPanelId(null);
  }, [panelId, shownId]);
  const selected: WorkflowNode | undefined =
    shownId === null ? undefined : state.workflow.nodes.find((node) => node.id === shownId);
  const lastSelected = useRef<WorkflowNode | undefined>(undefined);
  if (selected) lastSelected.current = selected;
  const shown = selected ?? lastSelected.current;
  const [savedNote, setSavedNote] = useState(false);
  const labelOf = useCallback(
    (id: string) => {
      const found = state.workflow.nodes.find((node) => node.id === id);
      return found ? nodeLabel(found) : "a removed node";
    },
    [state.workflow.nodes],
  );

  const add = (type: NodeType) => {
    const defaults = {
      role: catalog.roles[0]?.name ?? "",
      functionItem: library[0]?.id ?? "",
      functionSettings: library[0]?.example_settings ?? {},
    };
    dispatch({ type: "add-node", node: newNode(type, state.workflow, nodeId(), defaults) });
  };

  const needsSave = dirty || state.openedVersion === 0;
  const saveNow = async (): Promise<number | null> => {
    const version = await editor.save();
    if (version !== null) {
      setSavedNote(true);
      props.onSaved();
      savedVersion.current = version;
      navigate(
        { kind: "workflow", id: workflowId, version, runId: null, node: null },
        { replace: true },
      );
    }
    return version;
  };
  const edit = useEditing({ state, dispatch, editable: true, notify: props.notify, newId: nodeId });
  const [menu, setMenu] = useState<CanvasMenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (request: ContextRequest) => {
    const nodeIds = new Set(state.workflow.nodes.map((node) => node.id));
    const target = resolveTarget(request.target, nodeIds);
    const selection = selectionForTarget(target, state.selection);
    if (selection) dispatch({ type: "select", selection });
    setMenu({ x: request.x, y: request.y, target });
  };
  const problemCount = state.problems.length;
  return (
    <CatalogContext.Provider value={catalog}>
      <div className="editor">
        <Hud
          label="Workflow"
          name={props.name ?? data.name}
          version={state.openedVersion === 0 ? null : state.openedVersion}
          dirty={dirty}
          readOnlyName={false}
          onRename={props.onRename}
          lead={<AddNodeMenu onAdd={add} />}
          tools={
            <HudTools
              runMode={false}
              canUndo={state.past.length > 0}
              canRedo={state.future.length > 0}
              onUndo={() => dispatch({ type: "undo" })}
              onRedo={() => dispatch({ type: "redo" })}
              editable
            />
          }
          actions={
            <>
              <SaveButton
                show={needsSave}
                saving={state.status.kind === "saving"}
                onSave={() => void saveNow()}
              />
              <RunHistory
                workflowId={workflowId}
                currentRunId={null}
                disabled={false}
                onOpen={onOpenRun}
              />
              <RunControl
                workflow={state.workflow}
                version={state.openedVersion}
                needsSave={needsSave}
                save={saveNow}
                disabledReason={null}
                onStarted={onOpenRun}
                onRefused={(problems) =>
                  dispatch({
                    type: "refused",
                    problems,
                    message: "The run was refused. Hover the red marks.",
                  })
                }
                onError={(message) => dispatch({ type: "failed", message })}
              />
            </>
          }
        />
        <Canvas
          workflow={state.workflow}
          layout={layout}
          marks={marks}
          selection={state.selection}
          updates={state.updates}
          dispatch={dispatch}
          openBlock={dirty ? OPEN_BLOCK : null}
          onOpen={onOpenWorkflow}
          onToggleFrame={collapse.toggle}
          panelOpen={selected !== undefined}
          onOpenNode={setPanelId}
          onContext={openMenu}
          onDismiss={closeMenu}
          onMoveNode={move}
        />
        <CanvasMenu menu={menu} edit={edit} onAdd={add} onClose={closeMenu} />
        <div className="panel-slot" data-open={selected ? "" : undefined} inert={!selected}>
          {shown ? (
            <NodePanel
              key={shown.id}
              node={shown}
              workflowId={workflowId}
              wires={state.workflow.wires}
              labelOf={labelOf}
              update={state.updates[shown.id]}
              onChange={(next) => dispatch({ type: "patch", nodeId: shown.id, change: () => next })}
              onSignature={editor.signatures.rememberFunction}
              onDelete={() => dispatch({ type: "delete-selection" })}
              onClose={() => dispatch({ type: "select", selection: { kind: "none" } })}
            />
          ) : null}
        </div>
        <div className="notices" role="status">
          {state.status.kind === "conflict" ? (
            <Callout
              tone="danger"
              title="This workflow changed elsewhere."
              action={
                <button
                  type="button"
                  className="link-button"
                  onClick={() => window.location.reload()}
                >
                  Reload
                </button>
              }
            >
              Reload to continue. Your unsaved edits are lost.
            </Callout>
          ) : null}
          {state.status.kind === "failed" ? (
            <Callout tone="danger" title="Not saved.">
              {state.status.message}
            </Callout>
          ) : null}
          {marks.workflow.map((message) => (
            <Callout key={message} tone="warning" title="Workflow problem">
              {message}
            </Callout>
          ))}
          {savedNote && !dirty && state.status.kind === "idle" ? (
            <Callout
              tone={problemCount > 0 ? "warning" : "success"}
              title={`Saved version ${state.baseVersion}.`}
            >
              {problemCount > 0
                ? `${problemCount} problem${problemCount === 1 ? "" : "s"}. Hover the red marks.`
                : "No problems."}
            </Callout>
          ) : null}
        </div>
      </div>
    </CatalogContext.Provider>
  );
}

const OPEN_BLOCK = "Save your changes before you open another workflow.";

export function EditorPage(props: Props) {
  const loaded = useLoaded(props.workflowId, props.version);
  return (
    <PageState state={loaded} failedTitle="The workflow did not load.">
      {(data) => <Ready key={props.workflowId} {...props} data={data} />}
    </PageState>
  );
}
