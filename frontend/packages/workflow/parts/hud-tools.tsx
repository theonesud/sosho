import { Separator } from "@ui-sdk/react/separator";
import { Toggle } from "@ui-sdk/react/toggle";
import { Tooltip, TooltipContent, TooltipShortcut, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon, IconTip, Reveal } from "../../../shell/ui/primitives";
import type { EditApi } from "./editing";

export interface HudToolsProps {
  readonly runMode: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly onUndo: () => void;
  readonly onRedo: () => void;
  readonly edit: EditApi;
  readonly boxTool: boolean;
  readonly onBoxTool: (on: boolean) => void;
}

function BoxToolToggle({
  pressed,
  onChange,
}: {
  readonly pressed: boolean;
  readonly onChange: (on: boolean) => void;
}) {
  return (
    <Tooltip shortcut="shift">
      <TooltipTrigger
        render={
          <Toggle
            data-variant="ghost"
            aria-label="Select tool"
            pressed={pressed}
            onPressedChange={onChange}
          />
        }
      >
        <Icon name="select" />
      </TooltipTrigger>
      <TooltipContent side="bottom">
        Select tool: drag a box. Hold Space to pan.
        <TooltipShortcut />
      </TooltipContent>
    </Tooltip>
  );
}

type Visibility = ReturnType<typeof hudVisibility>;

function HistoryGroup({
  show,
  props,
}: {
  readonly show: Visibility;
  readonly props: HudToolsProps;
}) {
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

function ClipboardGroup({ show, edit }: { readonly show: Visibility; readonly edit: EditApi }) {
  return (
    <Reveal show={show.clipboard} group>
      <div className="hud-group">
        <Reveal show={show.copy}>
          <IconTip icon="copy" label="Copy" shortcut="mod+c" onClick={() => void edit.copy()} />
        </Reveal>
        <Reveal show={show.paste}>
          <IconTip icon="paste" label="Paste" shortcut="mod+v" onClick={edit.paste} />
        </Reveal>
        <Reveal show={show.duplicate}>
          <IconTip icon="duplicate" label="Duplicate" shortcut="mod+d" onClick={edit.duplicate} />
        </Reveal>
        <Reveal show={show.remove}>
          <IconTip
            icon="trash"
            label="Delete selection"
            shortcut="delete"
            onClick={edit.deleteSelected}
          />
        </Reveal>
      </div>
      <Separator orientation="vertical" />
    </Reveal>
  );
}

function SelectionGroup({
  show,
  props,
}: {
  readonly show: Visibility;
  readonly props: HudToolsProps;
}) {
  return (
    <Reveal show={show.selection} group>
      <div className="hud-group">
        <Reveal show={show.selectAll}>
          <IconTip
            icon="selectAll"
            label="Select all"
            shortcut="mod+a"
            onClick={props.edit.selectAll}
          />
        </Reveal>
        <BoxToolToggle pressed={props.boxTool} onChange={props.onBoxTool} />
      </div>
      <Separator orientation="vertical" />
    </Reveal>
  );
}

export function HudTools(props: HudToolsProps) {
  const { runMode, edit } = props;
  const show = hudVisibility({
    runMode,
    editable: edit.editable,
    canUndo: props.canUndo,
    canRedo: props.canRedo,
    canPaste: edit.canPaste,
    hasSelection: edit.canDelete,
    selectedCount: edit.selectedCount,
    nodeCount: edit.nodeCount,
  });
  return (
    <>
      <HistoryGroup show={show} props={props} />
      <ClipboardGroup show={show} edit={edit} />
      <SelectionGroup show={show} props={props} />
    </>
  );
}

export interface HudState {
  readonly runMode: boolean;
  readonly editable: boolean;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly canPaste: boolean;
  readonly hasSelection: boolean;
  readonly selectedCount: number;
  readonly nodeCount: number;
}

interface HudVisibility {
  readonly undo: boolean;
  readonly redo: boolean;
  readonly copy: boolean;
  readonly paste: boolean;
  readonly duplicate: boolean;
  readonly remove: boolean;
  readonly selectAll: boolean;
  readonly boxTool: boolean;
  readonly history: boolean;
  readonly clipboard: boolean;
  readonly selection: boolean;
}

export function hudVisibility(state: HudState): HudVisibility {
  const edit = state.editable && !state.runMode;
  const nodeSelected = state.selectedCount > 0;
  const undo = edit && state.canUndo;
  const redo = edit && state.canRedo;
  const copy = edit && nodeSelected;
  const paste = edit && state.canPaste;
  const duplicate = edit && nodeSelected;
  const remove = edit && state.hasSelection;
  const selectAll = edit && state.nodeCount > 0 && state.selectedCount < state.nodeCount;
  return {
    undo,
    redo,
    copy,
    paste,
    duplicate,
    remove,
    selectAll,
    boxTool: edit,
    history: undo || redo,
    clipboard: copy || paste || duplicate || remove,
    selection: edit,
  };
}
