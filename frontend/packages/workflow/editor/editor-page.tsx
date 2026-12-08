import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasProbe } from "../../../shell/canvas/canvas-host";
import type { ContextRequest, Point } from "../../../shell/canvas/scene";
import { useLeaveGuard } from "../../../shell/frame/leave-dialog";
import { navigate, useRoute } from "../../../shell/frame/router";
import { Hud } from "../../../shell/hud/hud";
import { useToast } from "../../../shell/lib/toast";
import { Callout } from "../../../shell/ui/callout";
import { PageState } from "../../../shell/ui/page-state";
import { api } from "../api/client";
import type { LibraryItem, NodeType, WorkflowNode } from "../model/schema/workflow";
import { newNode, nodeLabel } from "../model/workflow-ops";
import { resolveTarget, selectionForTarget } from "../parts/context-menu";
import { useEditing } from "../parts/editing";
import type { EditorAction } from "../parts/editor-state";
import { RunHistory } from "../parts/history";
import { HudTools } from "../parts/hud-tools";
import { openPanelId } from "../parts/panel-target";
import { RENAME_STALE, renameFailure, shapedLike } from "../parts/rename";
import { RunControl } from "../parts/start-dialog";
import { useCollapse } from "../parts/use-collapse";
import { useSubs } from "../parts/use-subs";
import { HEADER_HEIGHT, layoutGraph, NODE_WIDTH } from "../scene/layout";
import type { Overrides } from "../scene/positions";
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
  const editor = useEditor(data.workflow, data.latest, data.version);
  const { state, dispatch, marks, ported, check, ready } = editor;
  const known = useRef({
    opened: state.openedVersion,
    latest: state.baseVersion,
  });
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
      layoutGraph(ported, state.open, {
        frames: {
          resolve: subs.resolve,
          collapsed: collapse.collapsed,
          failures: subs.failed,
        },
      }),
    [ported, state.open, subs.resolve, subs.failed, collapse.collapsed],
  );
  const positions = useMemo(
    () => ({
      overrides: state.positions,
      set: (next: Overrides) => dispatch({ type: "move", positions: next }),
      commit: (from: Overrides) => dispatch({ type: "move-commit", from }),
    }),
    [state.positions, dispatch],
  );
  const { layout, settled, moves } = useNodePositions(
    dagreLayout,
    positions,
    `${workflowId}:${state.loadId}:${ready ? "ready" : "waiting"}`,
    state.tidyId,
  );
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
  const toast = useToast();
  const status = state.status;
  const failureToast = useRef<string | null>(null);
  useEffect(() => {
    if (failureToast.current !== null) toast.dismiss(failureToast.current);
    failureToast.current =
      status.kind === "failed" ? toast.danger("Not saved.", { description: status.message }) : null;
  }, [status, toast]);
  const labelOf = useCallback(
    (id: string) => {
      const found = state.workflow.nodes.find((node) => node.id === id);
      return found ? nodeLabel(found) : "a removed node";
    },
    [state.workflow.nodes],
  );

  const probe = useRef<CanvasProbe | null>(null);
  const middle = (): Point | undefined => {
    const center = probe.current?.center();
    return (
      center && {
        x: center.x - NODE_WIDTH / 2,
        y: center.y - HEADER_HEIGHT / 2,
      }
    );
  };
  const add = (type: NodeType, at?: Point) => {
    const defaults = {
      role: catalog.roles[0]?.name ?? "",
      functionItem: library[0]?.id ?? "",
      functionSettings: library[0]?.example_settings ?? {},
    };
    const node = newNode(type, state.workflow, nodeId(), defaults);
    placeAway(at ? { type: "add-node", node, at } : { type: "add-node", node });
  };

  const currentRoute = useRoute();
  const route = useRef(currentRoute);
  route.current = currentRoute;
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const needsSave = dirty || state.openedVersion === 0;
  const saveNow = async (): Promise<number | null> => {
    const version = await editor.save();
    if (version !== null) {
      const problems = check.problems.length;
      const title = `Saved version ${version}.`;
      if (problems > 0) {
        toast.warning(title, {
          description: `${problems} problem${problems === 1 ? "" : "s"}. Hover the red marks.`,
        });
      } else {
        toast.success(title, { description: "No problems." });
      }
      props.onSaved();
      const here = route.current;
      if (mounted.current && here.kind === "workflow" && here.id === workflowId) {
        navigate(
          {
            kind: "workflow",
            id: workflowId,
            version,
            runId: null,
            node: null,
          },
          { replace: true, force: true },
        );
      }
    }
    return version;
  };
  const where = useMemo(() => {
    const found = new Map<string, Point>();
    for (const node of state.workflow.nodes) {
      const rect = settled.nodes.get(node.id)?.rect;
      if (rect) found.set(node.id, { x: rect.x, y: rect.y });
    }
    return found;
  }, [state.workflow.nodes, settled]);
  const cursor = useCallback(() => probe.current?.pointer() ?? probe.current?.center(), []);
  const placeAway = useCallback(
    (action: EditorAction) => {
      const placed =
        action.type === "add-node" || action.type === "paste" || action.type === "duplicate";
      const avoid = [...settled.nodes.values()].filter((n) => n.depth === 0).map((n) => n.rect);
      dispatch(placed ? { ...action, avoid } : action);
    },
    [dispatch, settled],
  );
  const edit = useEditing({
    state,
    dispatch: placeAway,
    editable: true,
    toast,
    newId: nodeId,
    where,
    cursor,
  });
  const latestWorkflow = useRef(state.workflow);
  latestWorkflow.current = state.workflow;
  const rename = async (id: string, title: string) => {
    const sent = latestWorkflow.current;
    try {
      const renamed = await api.renameNode(sent, id, title);
      if (latestWorkflow.current !== sent) return void toast.info(RENAME_STALE);
      dispatch({ type: "replace", workflow: shapedLike(sent, renamed) });
    } catch (error) {
      toast.danger("The node was not renamed.", { description: renameFailure(error) });
    }
  };
  const [menu, setMenu] = useState<CanvasMenuState | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openMenu = (request: ContextRequest) => {
    const nodeIds = new Set(state.workflow.nodes.map((node) => node.id));
    const target = resolveTarget(request.target, nodeIds);
    const selection = selectionForTarget(target, state.selection);
    if (selection) dispatch({ type: "select", selection });
    setMenu({ x: request.x, y: request.y, target });
  };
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
          lead={<AddNodeMenu onAdd={(type) => add(type, middle())} />}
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
                onRefused={() =>
                  dispatch({
                    type: "refused",
                    message: "The run was refused. Hover the red marks.",
                  })
                }
                onError={(message) => toast.danger(message)}
              />
            </>
          }
        />
        {ready ? (
          <Canvas
            viewKey={`${workflowId}:${state.loadId}`}
            workflow={ported}
            layout={layout}
            settled={settled}
            marks={marks}
            selection={state.selection}
            updates={check.updates}
            dispatch={dispatch}
            openBlock={dirty ? OPEN_BLOCK : null}
            onOpen={onOpenWorkflow}
            onToggleFrame={collapse.toggle}
            panelOpen={selected !== undefined}
            onOpenNode={setPanelId}
            onContext={openMenu}
            onDismiss={closeMenu}
            probe={probe}
            onMoveNode={moves}
          />
        ) : (
          <p className="page-note">Loading</p>
        )}
        <CanvasMenu
          menu={menu}
          edit={edit}
          onAdd={(type) => add(type, menu ? probe.current?.world(menu.x, menu.y) : undefined)}
          place={(x, y) => probe.current?.world(x, y)}
          onClose={closeMenu}
        />
        <div className="panel-slot" data-open={selected ? "" : undefined} inert={!selected}>
          {shown ? (
            <NodePanel
              key={shown.id}
              node={shown}
              workflowId={workflowId}
              wires={state.workflow.wires}
              labelOf={labelOf}
              ports={check.derived[shown.id] ?? NO_PORTS}
              update={check.updates[shown.id]}
              onChange={(next) =>
                dispatch({
                  type: "patch",
                  nodeId: shown.id,
                  change: () => next,
                })
              }
              onRename={(title) => void rename(shown.id, title)}
              onDelete={() => dispatch({ type: "delete-selection" })}
              onClose={() => dispatch({ type: "select", selection: { kind: "none" } })}
            />
          ) : null}
        </div>
        <div className="notices">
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
          {marks.workflow.map((message) => (
            <Callout key={message} tone="warning" title="Workflow problem">
              {message}
            </Callout>
          ))}
        </div>
      </div>
    </CatalogContext.Provider>
  );
}

const NO_PORTS = { inputs: [], outputs: [] };
const OPEN_BLOCK = "Save your changes before you open another workflow.";

export function EditorPage(props: Props) {
  const loaded = useLoaded(props.workflowId, props.version);
  return (
    <PageState state={loaded} failedTitle="The workflow did not load.">
      {(data) => <Ready key={props.workflowId} {...props} data={data} />}
    </PageState>
  );
}
