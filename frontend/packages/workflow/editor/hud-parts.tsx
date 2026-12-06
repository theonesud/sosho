import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon, IconTip, Reveal } from "../../../shell/ui/primitives";
import type { NodeType } from "../model/schema/workflow";
import { NODE_TYPE_LABELS } from "../model/workflow-ops";

export const NODE_TYPE_ORDER: readonly NodeType[] = [
  "start",
  "end",
  "agent",
  "function",
  "human",
  "workflow",
];

export function AddNodeMenu({ onAdd }: { readonly onAdd: (type: NodeType) => void }) {
  return (
    <Menu
      onAction={(value) => {
        const type = NODE_TYPE_ORDER.find((entry) => entry === value);
        if (type) onAdd(type);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={<Button data-variant="ghost" data-icon="" aria-label="Add node" />}
            />
          }
        >
          <Icon name="plus" />
        </TooltipTrigger>
        <TooltipContent side="bottom">Add node</TooltipContent>
      </Tooltip>
      <MenuContent>
        {NODE_TYPE_ORDER.map((type) => (
          <MenuItem key={type} value={type}>
            {NODE_TYPE_LABELS[type]}
          </MenuItem>
        ))}
      </MenuContent>
    </Menu>
  );
}

interface SaveProps {
  readonly show: boolean;
  readonly saving: boolean;
  readonly onSave: () => void;
}

export function SaveButton({ show, saving, onSave }: SaveProps) {
  return (
    <Reveal show={show || saving}>
      <IconTip icon="save" label={saving ? "Saving" : "Save"} disabled={saving} onClick={onSave} />
    </Reveal>
  );
}
