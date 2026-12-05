import { Button } from "@ui-sdk/react/button";
import type { CSSProperties } from "react";
import { Hint, IconTip } from "../../../shell/ui/primitives";
import type { FrameInfo } from "../scene/layout";

export interface FrameActions {
  readonly update: number | null;
  readonly openBlock: string | null;
  readonly onOpen: (workflowId: string) => void;
  readonly onSwitch: ((version: number) => void) | null;
  readonly onToggle: () => void;
}

interface Props {
  readonly frame: FrameInfo;
  readonly actions: FrameActions;
}

function OpenButton({ frame, actions }: Props) {
  const button = (
    <Button
      data-variant="secondary"
      disabled={actions.openBlock !== null}
      onClick={(event) => {
        event.stopPropagation();
        actions.onOpen(frame.workflowId);
      }}
    >
      Open
    </Button>
  );
  if (actions.openBlock === null) return button;
  return (
    <Hint label={actions.openBlock} side="top" render={<span />}>
      {button}
    </Hint>
  );
}

export function frameColumns(frame: FrameInfo): CSSProperties {
  return { gridTemplateColumns: `${frame.inCol}px 1fr ${frame.outCol}px` };
}

export function FrameMessage({ frame }: { readonly frame: FrameInfo }) {
  const { problem } = frame;
  if (!problem) return null;
  return (
    <div className="frame-message" role="alert" data-kind={problem.kind}>
      <strong>{problem.title}</strong>
      <span>{problem.reason}</span>
    </div>
  );
}

export function FrameControls({ frame, actions }: Props) {
  const { update, onSwitch } = actions;
  return (
    <span className="frame-controls" onPointerDown={(event) => event.stopPropagation()}>
      <span className="frame-version">v{frame.version}</span>
      {update !== null && onSwitch ? (
        <Button
          data-variant="secondary"
          onClick={(event) => {
            event.stopPropagation();
            onSwitch(update);
          }}
        >
          Use v{update}
        </Button>
      ) : null}
      <OpenButton frame={frame} actions={actions} />
      {frame.problem ? null : (
        <IconTip
          icon={frame.expanded ? "collapse" : "expand"}
          label={frame.expanded ? "Collapse to a compact node" : "Expand to show the inner nodes"}
          side="top"
          onClick={actions.onToggle}
        />
      )}
    </span>
  );
}
