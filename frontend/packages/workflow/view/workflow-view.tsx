import type { ReactNode } from "react";
import { Hud } from "../../../shell/hud/hud";
import { Canvas, type CanvasProps } from "./canvas";
import { RunHistory } from "./history";
import { HudTools } from "./hud-tools";
import { RunControl, type RunControlProps } from "./start-dialog";

export type ViewMode = "edit" | "run";

interface Props {
  readonly mode: ViewMode;
  readonly workflowId: string;
  readonly name: string;
  readonly version: number | null;
  readonly dirty: boolean;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly lead: ReactNode;
  readonly undo: {
    readonly canUndo: boolean;
    readonly canRedo: boolean;
    readonly onUndo: () => void;
    readonly onRedo: () => void;
  };
  readonly beforeHistory?: ReactNode;
  readonly currentRunId: string | null;
  readonly onOpenRun: (runId: string) => void;
  readonly afterHistory?: ReactNode;
  readonly runControl: RunControlProps;
  readonly canvas: CanvasProps | null;
  readonly menu?: ReactNode;
  readonly panelOpen: boolean;
  readonly panel: ReactNode;
  readonly notices: ReactNode;
}

export function WorkflowView(props: Props) {
  const runMode = props.mode === "run";
  return (
    <div className={runMode ? "editor run-view" : "editor"}>
      <Hud
        label="Workflow"
        name={props.name}
        version={props.version}
        dirty={props.dirty}
        readOnlyName={runMode}
        onRename={props.onRename}
        lead={props.lead}
        tools={<HudTools runMode={runMode} editable={!runMode} {...props.undo} />}
        actions={
          <>
            {props.beforeHistory}
            <RunHistory
              workflowId={props.workflowId}
              currentRunId={props.currentRunId}
              disabled={false}
              onOpen={props.onOpenRun}
            />
            {props.afterHistory}
            <RunControl {...props.runControl} />
          </>
        }
      />
      {props.canvas ? <Canvas {...props.canvas} /> : <p className="page-note">Loading</p>}
      {props.menu}
      <div
        className="panel-slot"
        data-open={props.panelOpen ? "" : undefined}
        inert={!props.panelOpen}
      >
        {props.panel}
      </div>
      <div className="notices">{props.notices}</div>
    </div>
  );
}
