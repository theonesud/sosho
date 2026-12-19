import type { ReactNode } from "react";
import { IconTip } from "../../../shell/ui/primitives";

export interface HudToolsProps {
  readonly runMode: boolean;
  readonly editable: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly add?: ReactNode;
  readonly tidy?: { readonly enabled: boolean; readonly onTidy: () => void } | undefined;
}

export type HudState = Pick<HudToolsProps, "runMode" | "editable" | "canUndo" | "canRedo">;

export function hudHistory(state: HudState) {
  return {
    show: state.editable && !state.runMode,
    undoDisabled: !state.canUndo,
    redoDisabled: !state.canRedo,
  };
}

export function HudTools(props: HudToolsProps) {
  const history = hudHistory(props);
  if (!history.show) return null;
  return (
    <>
      {props.add}
      <span className="hud-sep" aria-hidden="true" />
      <div className="hud-group">
        <IconTip
          icon="undo"
          label="Undo"
          shortcut="mod+z"
          disabled={history.undoDisabled}
          onClick={props.onUndo}
        />
        <IconTip
          icon="redo"
          label="Redo"
          shortcut="mod+shift+z"
          disabled={history.redoDisabled}
          onClick={props.onRedo}
        />
      </div>
      {props.tidy ? (
        <>
          <span className="hud-sep" aria-hidden="true" />
          <IconTip
            icon="workflow"
            label="Tidy layout"
            shortcut="t"
            disabled={!props.tidy.enabled}
            onClick={props.tidy.onTidy}
          />
        </>
      ) : null}
    </>
  );
}
