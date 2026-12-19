import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CanvasProbe } from "../../../shell/canvas/canvas-host";
import type { ContextRequest, Point } from "../../../shell/canvas/scene";
import { useRunners } from "../../../shell/commands/registry";
import { useLeaveGuard } from "../../../shell/frame/leave-dialog";
import { navigate, useRoute } from "../../../shell/frame/router";
import { HudVersionContext } from "../../../shell/hud/hud";
import { unionOf } from "../../../shell/inspector/card-placement";
import type { CardSpec } from "../../../shell/inspector/node-card";
import { useToast } from "../../../shell/lib/toast";
import { Callout } from "../../../shell/ui/callout";
import { PageState } from "../../../shell/ui/page-state";
import { api } from "../api/client";
import type { LibraryItem, NodeType, WorkflowNode } from "../model/schema/workflow";
import { newNode, nodeLabel } from "../model/workflow-ops";
import { resolveTarget, selectionForTarget } from "../parts/context-menu";
import { useEditing } from "../parts/editing";
import type { EditorAction } from "../parts/editor-state";
import { openPanelId } from "../parts/panel-target";
import { RENAME_STALE, renameFailure, shapedLike } from "../parts/rename";
import { isSaveKey } from "../parts/shortcuts";
import { useCollapse } from "../parts/use-collapse";
import { useSubs } from "../parts/use-subs";
import { HEADER_HEIGHT, layoutGraph, NODE_WIDTH } from "../scene/layout";
import { placeBelow } from "../scene/placement";
import type { Overrides } from "../scene/positions";
import { useNodePositions } from "../scene/use-node-positions";
import { RunControl } from "../view/start-dialog";
import { WorkflowView } from "../view/workflow-view";
import { addableTypes } from "./addable";
import { CanvasMenu, type CanvasMenuState } from "./canvas-menu";
import { type Catalog, CatalogContext, nodeRoles } from "./catalog";
import { GroupCard } from "./group-card";
import { AddNodeMenu, SaveButton } from "./hud-parts";
import { NodePanel } from "./panel/panel";
import { type Loaded, useEditor, useLoaded } from "./use-editor";
import { VersionMenu } from "./version-menu";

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

  const [revealId, setRevealId] = useState<string | null>(null);
  useEffect(() => {
    if (revealId === null) return;
    const rect = settled.nodes.get(revealId)?.rect;
    if (!rect || check.derived[revealId] === undefined) return;
    probe.current?.reveal(rect);
    setRevealId(null);
  }, [revealId, settled, check.derived]);
  const types = useMemo(() => addableTypes(state.workflow), [state.workflow]);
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
  const below = (): Point | undefined => {
    const taken = [...settled.nodes.values()].filter((n) => n.depth === 0).map((n) => n.rect);
    const picked =
      state.selection.kind === "node"
        ? (settled.nodes.get(state.selection.id)?.rect ?? null)
        : null;
    return placeBelow(picked, taken) ?? middle();
  };
  const add = (type: NodeType, at?: Point) => {
    const defaults = {
      role: nodeRoles(catalog.roles)[0]?.name ?? "",
      functionItem: library[0]?.id ?? "",
      functionSettings: library[0]?.example_settings ?? {},
    };
    const node = newNode(type, state.workflow, nodeId(), defaults);
    placeAway(at ? { type: "add-node", node, at } : { type: "add-node", node });
    setPanelId(node.id);
    setRevealId(node.id);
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
  const saveKey = useRef(() => {});
  saveKey.current = () => {
    if (needsSave && state.status.kind !== "saving") void saveNow();
  };
  useRunners({
    "workflow.save": {
      run: () => saveKey.current(),
      enabled: () => needsSave && state.status.kind !== "saving",
    },
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!isSaveKey(event)) return;
      event.preventDefault();
      saveKey.current();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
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
  const rename = async (id: string, title: string): Promise<string | null> => {
    const sent = latestWorkflow.current;
    try {
      const renamed = await api.renameNode(sent, id, title);
      if (latestWorkflow.current !== sent) toast.info(RENAME_STALE);
      else dispatch({ type: "replace", workflow: shapedLike(sent, renamed) });
    } catch (error) {
      toast.danger("The node was not renamed.", { description: renameFailure(error) });
    }
    return null;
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
  const clearSelection = () => dispatch({ type: "select", selection: { kind: "none" } });
  const groupIds = state.selection.kind === "nodes" ? state.selection.ids : null;
  const card: CardSpec | null = selected
    ? {
        id: selected.id,
        target: layout.nodes.get(selected.id)?.rect ?? null,
        onClose: clearSelection,
        children: (
          <NodePanel
            key={selected.id}
            node={selected}
            workflowId={workflowId}
            wires={state.workflow.wires}
            labelOf={labelOf}
            ports={check.derived[selected.id] ?? NO_PORTS}
            sources={check.sources[selected.id] ?? NO_SOURCES}
            problems={check.problems}
            update={check.updates[selected.id]}
            onChange={(next) =>
              dispatch({ type: "patch", nodeId: selected.id, change: () => next })
            }
            onRename={(title) => rename(selected.id, title)}
            onDelete={() => dispatch({ type: "delete-selection" })}
            onSelectNode={(id) => {
              dispatch({ type: "select", selection: { kind: "node", id } });
              setPanelId(id);
            }}
            onClose={clearSelection}
          />
        ),
      }
    : groupIds
      ? {
          id: "group",
          target: unionOf(groupIds.flatMap((id) => layout.nodes.get(id)?.rect ?? [])),
          onClose: clearSelection,
          children: <GroupCard count={groupIds.length} edit={edit} onClose={clearSelection} />,
        }
      : null;
  return (
    <CatalogContext.Provider value={catalog}>
      <HudVersionContext.Provider
        value={(version) => <VersionMenu workflowId={workflowId} version={version} />}
      >
        <WorkflowView
          mode="edit"
          workflowId={workflowId}
          name={props.name ?? data.name}
          version={state.openedVersion === 0 ? null : state.openedVersion}
          dirty={dirty}
          onRename={props.onRename}
          add={<AddNodeMenu types={types} onAdd={(type) => add(type, below())} />}
          tidy={{ enabled: edit.canTidy, onTidy: edit.tidy }}
          undo={{
            canUndo: state.past.length > 0,
            canRedo: state.future.length > 0,
            onUndo: () => dispatch({ type: "undo" }),
            onRedo: () => dispatch({ type: "redo" }),
          }}
          beforeHistory={
            <SaveButton
              show={needsSave}
              saving={state.status.kind === "saving"}
              onSave={() => void saveNow()}
            />
          }
          currentRunId={null}
          afterHistory={
            <RunControl
              workflow={state.workflow}
              version={state.openedVersion}
              needsSave={needsSave}
              save={saveNow}
              disabledReason={null}
              onStarted={onOpenRun}
              onRefused={() =>
                dispatch({ type: "refused", message: "The run was refused. Hover the red marks." })
              }
              onError={(message) => toast.danger(message)}
            />
          }
          onOpenRun={onOpenRun}
          canvas={
            ready
              ? {
                  viewKey: `${workflowId}:${state.loadId}`,
                  memoryScope: workflowId,
                  workflow: ported,
                  layout,
                  settled,
                  marks,
                  selection: state.selection,
                  updates: check.updates,
                  sources: check.sources,
                  dispatch,
                  openBlock: dirty ? OPEN_BLOCK : null,
                  onOpen: onOpenWorkflow,
                  onToggleFrame: collapse.toggle,
                  card,
                  onOpenNode: setPanelId,
                  onContext: openMenu,
                  onDismiss: closeMenu,
                  probe,
                  onMoveNode: moves,
                }
              : null
          }
          menu={
            <CanvasMenu
              menu={menu}
              edit={edit}
              types={types}
              onAdd={(type) => add(type, menu ? probe.current?.world(menu.x, menu.y) : undefined)}
              place={(x, y) => probe.current?.world(x, y)}
              onClose={closeMenu}
            />
          }
          notices={
            <>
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
            </>
          }
        />
      </HudVersionContext.Provider>
    </CatalogContext.Provider>
  );
}

const NO_PORTS = { inputs: [], outputs: [] };
const NO_SOURCES = {};
const OPEN_BLOCK = "Save your changes before you open another workflow.";

export function EditorPage(props: Props) {
  const loaded = useLoaded(props.workflowId, props.version);
  return (
    <PageState state={loaded} failedTitle="The workflow did not load.">
      {(data) => <Ready key={props.workflowId} {...props} data={data} />}
    </PageState>
  );
}
