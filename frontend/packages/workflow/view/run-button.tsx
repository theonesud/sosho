import { Button } from "@ui-sdk/react/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon, type IconName } from "../../../shell/ui/primitives";
import { availableActions } from "../parts/run-state";
import type { PanelStatus } from "../parts/status-badge";

export type RunButtonKind = "run" | "cancel" | "resume" | "edit";

export interface RunButtonView {
  readonly kind: RunButtonKind;
  readonly label: string;
  readonly tip: string | null;
  readonly disabled: boolean;
}

export interface RunButtonInput {
  readonly runMode: boolean;
  readonly status?: PanelStatus | null;
  readonly busy?: boolean;
  readonly resume?: boolean;
  readonly needsSave: boolean;
  readonly blocked: string | null;
  readonly starting: boolean;
}

const FACE: Readonly<Record<RunButtonKind, { readonly icon: IconName; readonly variant: string }>> =
  {
    run: { icon: "run", variant: "primary" },
    cancel: { icon: "x", variant: "danger" },
    resume: { icon: "refresh", variant: "primary" },
    edit: { icon: "pencil", variant: "secondary" },
  };

export function runButtonView(input: RunButtonInput): RunButtonView {
  const {
    runMode,
    needsSave,
    blocked,
    starting,
    status = null,
    busy = false,
    resume = false,
  } = input;
  if (runMode) {
    if (availableActions(status).cancel) {
      return { kind: "cancel", label: "Stop", tip: null, disabled: busy };
    }
    if (resume) return { kind: "resume", label: "Resume", tip: null, disabled: busy };
    return { kind: "edit", label: "Edit", tip: null, disabled: false };
  }
  const label = needsSave ? "Save and run" : "Run";
  if (blocked !== null) return { kind: "run", label, tip: blocked, disabled: true };
  const tip = needsSave
    ? "Saves the current edit as a new version, then runs it."
    : "Runs the saved version.";
  return { kind: "run", label, tip, disabled: starting };
}

interface Props {
  readonly view: RunButtonView;
  readonly starting: boolean;
  readonly onClick: () => void;
}

export function RunButton({ view, starting, onClick }: Props) {
  const { kind, label, tip, disabled } = view;
  const face = FACE[kind];
  const button = (
    <Button
      data-variant={face.variant}
      data-kind={kind}
      className="run-btn"
      disabled={disabled}
      focusableWhenDisabled
      onClick={onClick}
    >
      <span key={kind} className="run-btn-face">
        {starting ? <span className="spinner" aria-hidden="true" /> : <Icon name={face.icon} />}
        {label}
      </span>
    </Button>
  );
  if (tip === null) return button;
  return (
    <Tooltip>
      <TooltipTrigger render={button} />
      <TooltipContent side="bottom">{tip}</TooltipContent>
    </Tooltip>
  );
}
