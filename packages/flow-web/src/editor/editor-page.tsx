import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type { FlowNode, LibraryItem, NodeType } from "../api/schema";
import { layoutGraph } from "../layout/layout";
import { useLeaveGuard } from "../nav/leave";
import { navigate } from "../route";
import { RunHistory } from "../run/history";
import { RunControl } from "../run/start-dialog";
import { newNode, nodeLabel } from "../state/workflow-ops";
import { Callout } from "../ui/callout";
import type { Notify } from "../ui/note";
import { useEditing } from "../workspace/editing";
import { Hud } from "../workspace/hud";
import { AddNodeMenu, SaveButton } from "../workspace/hud-parts";
import { Canvas } from "./canvas";
import { type Catalog, CatalogContext } from "./catalog";
import { NodePanel } from "./panel/panel";
import { useCollapse } from "./use-collapse";
import { type Loaded, useEditor, useLoaded } from "./use-editor";
import { useSubs } from "./use-subs";

interface Props {
  readonly workflowId: string;
  readonly version: number | null;
  readonly name: string | null;
  readonly boxTool: boolean;
  readonly onBoxTool: (on: boolean) => void;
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
  const layout = useMemo(
    () =>
      layoutGraph(state.workflow, state.open, {
        frames: { resolve: subs.resolve, collapsed: collapse.collapsed, failures: subs.failed },
      }),
    [state.workflow, state.open, subs.resolve, subs.failed, collapse.collapsed],
  );
  const dirty = editor.dirty;
  useLeaveGuard(dirty);
  const { selection } = state;
  const selected: FlowNode | undefined =
    selection.kind === "node"
      ? state.workflow.nodes.find((node) => node.id === selection.id)
      : undefined;
  const lastSelected = useRef<FlowNode | undefined>(undefined);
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
      navigate(
        { kind: "workflow", id: workflowId, version, runId: null, node: null },
        { replace: true },
      );
    }
    return version;
  };
  const edit = useEditing({ state, dispatch, editable: true, notify: props.notify, newId: nodeId });
  const problemCount = state.problems.length;
  return (
    <CatalogContext.Provider value={catalog}>
      <div className="editor">
        <Hud
          name={props.name ?? data.name}
          version={state.openedVersion === 0 ? null : state.openedVersion}
          dirty={dirty}
          runMode={false}
          onRename={props.onRename}
          add={<AddNodeMenu onAdd={add} />}
          save={
            <SaveButton
              show={needsSave}
              saving={state.status.kind === "saving"}
              onSave={() => void saveNow()}
            />
          }
          history={
            <RunHistory
              workflowId={workflowId}
              currentRunId={null}
              disabled={false}
              onOpen={onOpenRun}
            />
          }
          runButtons={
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
          }
          runBar={NO_BAR}
          tools={{
            canUndo: state.past.length > 0,
            canRedo: state.future.length > 0,
            onUndo: () => dispatch({ type: "undo" }),
            onRedo: () => dispatch({ type: "redo" }),
            edit,
            boxTool: props.boxTool,
            onBoxTool: props.onBoxTool,
          }}
        />
        <Canvas
          workflow={state.workflow}
          layout={layout}
          marks={marks}
          selection={state.selection}
          updates={state.updates}
          dispatch={dispatch}
          boxTool={props.boxTool}
          openBlock={dirty ? OPEN_BLOCK : null}
          onOpen={onOpenWorkflow}
          onToggleFrame={collapse.toggle}
        />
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

const NO_BAR = {
  status: null,
  createdAt: null,
  updatedAt: null,
  actions: { cancel: false, resume: false },
  busy: false,
  onResume: () => undefined,
} as const;
const OPEN_BLOCK = "Save your changes before you open another workflow.";

export function EditorPage(props: Props) {
  const loaded = useLoaded(props.workflowId, props.version);
  if (loaded.kind === "loading") return <p className="page-note">Loading</p>;
  if (loaded.kind === "failed") {
    return (
      <div className="page-note">
        <Callout tone="danger" title="The workflow did not load.">
          {loaded.message}
        </Callout>
      </div>
    );
  }
  return <Ready key={props.workflowId} {...props} data={loaded} />;
}
