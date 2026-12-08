import { Separator } from "@ui-sdk/react/separator";
import { IconTip } from "../../../shell/ui/primitives";

export interface HudToolsProps {
  readonly runMode: boolean;
  readonly editable: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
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
      <Separator orientation="vertical" />
    </>
  );
}
