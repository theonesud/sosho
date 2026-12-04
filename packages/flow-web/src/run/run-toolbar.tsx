import type { Workflow } from "../api/schema";
import { IconTip } from "../ui/icons";
import { RunHistory } from "./history";
import { STATUS_LABELS } from "./run-node";
import { RunControl } from "./start-dialog";

interface Props {
  readonly name: string;
  readonly workflow: Workflow;
  readonly workflowId: string;
  readonly runId: string;
  readonly version: number;
  readonly latest: number | null;
  readonly status: keyof typeof STATUS_LABELS | null;
  readonly onEditor: () => void;
  readonly onOpenRun: (runId: string) => void;
}

export function RunToolbar(props: Props) {
  const { version, latest, status } = props;
  const old = latest !== null && version !== latest;
  return (
    <header className="toolbar float">
      <IconTip icon="back" label="Open the editor" onClick={props.onEditor} />
      <h1 className="toolbar-name">{props.name}</h1>
      <span className="toolbar-sep" />
      <span className="run-chip" data-old={old ? "" : undefined}>
        Version {version}
        {old ? " (old)" : ""}
      </span>
      {status ? (
        <span className="run-chip">
          <span className="status-dot" data-status={status} /> {STATUS_LABELS[status]}
        </span>
      ) : null}
      <span className="toolbar-sep" />
      <RunHistory
        workflowId={props.workflowId}
        currentRunId={props.runId}
        disabled={false}
        onOpen={props.onOpenRun}
      />
      <RunControl
        workflow={props.workflow}
        version={version}
        disabledReason={old ? "Open the editor to run the latest version." : null}
        onStarted={props.onOpenRun}
        onRefused={() => undefined}
      />
    </header>
  );
}
