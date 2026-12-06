import { Separator } from "@ui-sdk/react/separator";
import { IconTip, Reveal } from "../../../shell/ui/primitives";

export interface HudToolsProps {
  readonly runMode: boolean;
  readonly editable: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
}

export function HudTools(props: HudToolsProps) {
  const show = hudVisibility(props);
  return (
    <Reveal show={show.history} group>
      <div className="hud-group">
        <Reveal show={show.undo}>
          <IconTip icon="undo" label="Undo" shortcut="mod+z" onClick={props.onUndo} />
        </Reveal>
        <Reveal show={show.redo}>
          <IconTip icon="redo" label="Redo" shortcut="mod+shift+z" onClick={props.onRedo} />
        </Reveal>
      </div>
      <Separator orientation="vertical" />
    </Reveal>
  );
}

export type HudState = Pick<HudToolsProps, "runMode" | "editable" | "canUndo" | "canRedo">;

export function hudVisibility(state: HudState) {
  const edit = state.editable && !state.runMode;
  const undo = edit && state.canUndo;
  const redo = edit && state.canRedo;
  return { undo, redo, history: undo || redo };
}
