import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon, IconTip, Reveal } from "../../../shell/ui/primitives";
import { KINDS, NODE_TYPES } from "../model/kinds";
import type { NodeType } from "../model/schema/workflow";

export function AddNodeMenu({ onAdd }: { readonly onAdd: (type: NodeType) => void }) {
  return (
    <Menu
      onAction={(value) => {
        const type = NODE_TYPES.find((entry) => entry === value);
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
        {NODE_TYPES.map((type) => (
          <MenuItem key={type} value={type}>
            {KINDS[type].label}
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
