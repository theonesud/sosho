import {
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from "@ui-sdk/react/menu";
import type { ContextTarget, Point } from "../../../shell/canvas/scene";
import type { NodeType } from "../model/schema/workflow";
import { NODE_TYPE_LABELS } from "../model/workflow-ops";
import { contextEntries } from "../parts/context-menu";
import type { EditApi } from "../parts/editing";
import { NODE_TYPE_ORDER } from "./hud-parts";
import { useMenuController } from "./use-menu-controller";

export interface CanvasMenuState {
  readonly x: number;
  readonly y: number;
  readonly target: ContextTarget;
}

interface Props {
  readonly menu: CanvasMenuState | null;
  readonly edit: EditApi;
  readonly onAdd: (type: NodeType) => void;
  readonly place: (x: number, y: number) => Point | undefined;
  readonly onClose: () => void;
}

const NEW_PREFIX = "new:";

function run(value: string, edit: EditApi, onAdd: (type: NodeType) => void, at: Point | undefined) {
  const type = NODE_TYPE_ORDER.find((entry) => `${NEW_PREFIX}${entry}` === value);
  if (type) return onAdd(type);
  const actions: Readonly<Record<string, () => void>> = {
    copy: () => void edit.copy(),
    paste: () => edit.paste(at),
    duplicate: () => edit.duplicate(at),
    delete: edit.deleteSelected,
    "delete-wire": edit.deleteSelected,
    "select-all": edit.selectAll,
    tidy: edit.tidy,
  };
  actions[value]?.();
}

export function CanvasMenu({ menu, edit, onAdd, place, onClose }: Props) {
  const controller = useMenuController(menu, onClose);
  const entries = menu
    ? contextEntries(menu.target, {
        canPaste: edit.canPaste,
        canDelete: edit.canDelete,
        selectedCount: edit.selectedCount,
        nodeCount: edit.nodeCount,
        canTidy: edit.canTidy,
      })
    : [];
  return (
    <Menu
      controller={controller}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      onAction={(value) => run(value, edit, onAdd, menu ? place(menu.x, menu.y) : undefined)}
    >
      <MenuContent side="bottom" align="start" collisionPadding={8} finalFocus="none">
        {entries.map((entry) => {
          if (entry.kind === "separator") return <MenuSeparator key={entry.id} />;
          if (entry.kind === "new-node") {
            return (
              <MenuSub key="new-node">
                <MenuSubTrigger>New node</MenuSubTrigger>
                <MenuSubContent>
                  {NODE_TYPE_ORDER.map((type) => (
                    <MenuItem key={type} value={`${NEW_PREFIX}${type}`}>
                      {NODE_TYPE_LABELS[type]}
                    </MenuItem>
                  ))}
                </MenuSubContent>
              </MenuSub>
            );
          }
          return (
            <MenuItem
              key={entry.command}
              value={entry.command}
              disabled={entry.disabled}
              shortcut={entry.shortcut}
              data-destructive={entry.destructive ? "" : undefined}
            >
              {entry.label}
            </MenuItem>
          );
        })}
      </MenuContent>
    </Menu>
  );
}
