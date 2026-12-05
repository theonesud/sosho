import { Button } from "@ui-sdk/react/button";
import { useState } from "react";
import { navigate } from "../../../shell/frame/router";
import { useShell } from "../../../shell/frame/shell-context";
import { EmptyState } from "../../../shell/ui/primitives";
import { EditorPage } from "../editor/editor-page";
import type { Route } from "../model/route";
import { RunPage } from "../run/run-page";
import { useWorkspace } from "./workspace-context";

function MissingWorkflow() {
  return (
    <div className="cv-empty">
      <EmptyState
        icon="workflow"
        title="Workflow not found"
        action={
          <Button data-variant="secondary" onClick={() => navigate({ kind: "home", runId: null })}>
            Go to workflows
          </Button>
        }
      >
        This workflow does not exist or was deleted.
      </EmptyState>
    </div>
  );
}

function EmptyWorkspace() {
  return (
    <div className="cv-empty">
      <p className="muted">Select a workflow in the list, or create one.</p>
    </div>
  );
}

interface MainProps {
  readonly route: Extract<Route, { kind: "workflow" }>;
  readonly name: string | null;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly refresh: () => void;
  readonly notify: (text: string, tone?: "info" | "danger") => void;
}

function WorkflowMain({ route, name, onRename, refresh, notify }: MainProps) {
  const [boxTool, setBoxTool] = useState(false);
  const open = (id: string) =>
    navigate({ kind: "workflow", id, version: null, runId: null, node: null });
  const shared = { name, boxTool, onBoxTool: setBoxTool, onRename, notify };
  if (route.runId !== null) {
    return (
      <RunPage
        key={route.runId}
        {...shared}
        runId={route.runId}
        node={route.node}
        onEditor={(id, version) =>
          navigate({ kind: "workflow", id, version, runId: null, node: null })
        }
        onOpenRun={(id, runId) =>
          navigate({ kind: "workflow", id, version: null, runId, node: null })
        }
        onOpenWorkflow={open}
      />
    );
  }
  return (
    <EditorPage
      key={route.id}
      {...shared}
      workflowId={route.id}
      version={route.version}
      onSaved={refresh}
      onOpenRun={(runId) =>
        navigate({ kind: "workflow", id: route.id, version: null, runId, node: null })
      }
      onOpenWorkflow={open}
    />
  );
}

export function WorkspaceScreen() {
  const { route, summary, missing, items, actions, refresh } = useWorkspace();
  const { notify } = useShell();
  return (
    <>
      {route.kind !== "workflow" ? <EmptyWorkspace /> : null}
      {missing ? <MissingWorkflow /> : null}
      {route.kind === "workflow" && !missing && items !== null ? (
        <WorkflowMain
          route={route}
          name={summary?.name ?? null}
          onRename={actions.rename}
          refresh={refresh}
          notify={notify}
        />
      ) : null}
    </>
  );
}
