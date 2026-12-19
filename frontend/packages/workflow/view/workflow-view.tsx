import type { ReactNode } from "react";
import { Hud } from "../../../shell/hud/hud";
import { Canvas, type CanvasProps } from "./canvas";
import { RunHistory } from "./history";
import { HudTools } from "./hud-tools";

export type ViewMode = "edit" | "run";

interface Props {
  readonly mode: ViewMode;
  readonly workflowId: string;
  readonly name: string;
  readonly version: number | null;
  readonly dirty: boolean;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly center?: ReactNode;
  readonly add?: ReactNode;
  readonly tidy?: { readonly enabled: boolean; readonly onTidy: () => void };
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
  readonly canvas: CanvasProps | null;
  readonly menu?: ReactNode;
  readonly notices: ReactNode;
  readonly tour?: ReactNode;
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
        center={props.center}
        tools={
          runMode ? (
            props.tour
          ) : (
            <HudTools runMode={false} editable add={props.add} tidy={props.tidy} {...props.undo} />
          )
        }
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
          </>
        }
        problems={<div className="notices">{props.notices}</div>}
      />
      {props.canvas ? <Canvas {...props.canvas} /> : <p className="page-note">Loading</p>}
      {props.menu}
    </div>
  );
}
