import { useCallback, useMemo, useRef, useState } from "react";
import { api } from "../api/client";
import type { FlowNode, LibraryItem, NodeType } from "../api/schema";
import { layoutGraph } from "../layout/layout";
import { useLeaveGuard } from "../nav/leave";
import { RunHistory } from "../run/history";
import { RunControl } from "../run/start-dialog";
import { newNode, nodeLabel } from "../state/workflow-ops";
import { Callout } from "../ui/callout";
import { Canvas } from "./canvas";
import { type Catalog, CatalogContext } from "./catalog";
import { NodePanel } from "./panel/panel";
import { Toolbar } from "./toolbar";
import { useCollapse } from "./use-collapse";
import { type Loaded, useEditor, useLoaded } from "./use-editor";
import { useSubs } from "./use-subs";

interface Props {
  readonly workflowId: string;
  readonly onBack: () => void;
  readonly onOpenRun: (runId: string) => void;
  readonly onOpenWorkflow: (workflowId: string) => void;
}

function nodeId(): string {
  return `n${crypto.randomUUID().slice(0, 8)}`;
}

function Ready({
  workflowId,
  data,
  onBack,
  onOpenRun,
  onOpenWorkflow,
}: Props & { readonly data: Extract<Loaded, { kind: "ready" }> }) {
  const [library, setLibrary] = useState<readonly LibraryItem[]>(data.catalog.library);
  const refreshLibrary = useCallback(async () => setLibrary(await api.library()), []);
  const catalog = useMemo<Catalog>(
    () => ({ ...data.catalog, library, refreshLibrary }),
    [data.catalog, library, refreshLibrary],
  );
  const editor = useEditor(data.workflow, data.version, library);
  const { state, dispatch, marks } = editor;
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

  const problemCount = state.problems.length;
  return (
    <CatalogContext.Provider value={catalog}>
      <div className="editor">
        <Toolbar
          name={data.name}
          dirty={dirty}
          status={state.status}
          onBack={onBack}
          onAdd={add}
          onSave={() => void editor.save().then(() => setSavedNote(true))}
        >
          <RunHistory
            workflowId={workflowId}
            currentRunId={null}
            disabled={dirty}
            onOpen={onOpenRun}
          />
          <RunControl
            workflow={state.workflow}
            version={state.baseVersion}
            disabledReason={runBlock(dirty, state.baseVersion)}
            onStarted={onOpenRun}
            onRefused={(problems) =>
              dispatch({
                type: "refused",
                problems,
                message: "The run was refused. Hover the red marks.",
              })
            }
          />
        </Toolbar>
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

const OPEN_BLOCK = "Save your changes before you open another workflow.";

function runBlock(dirty: boolean, version: number): string | null {
  if (version === 0) return "Save the workflow before you run it.";
  return dirty ? "Save your changes before you run." : null;
}

export function EditorPage({ workflowId, onBack, onOpenRun, onOpenWorkflow }: Props) {
  const loaded = useLoaded(workflowId);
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
  return (
    <Ready
      key={workflowId}
      workflowId={workflowId}
      data={loaded}
      onBack={onBack}
      onOpenRun={onOpenRun}
      onOpenWorkflow={onOpenWorkflow}
    />
  );
}
