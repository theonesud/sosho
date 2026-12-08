import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon, IconTip, Reveal } from "../../../shell/ui/primitives";
import { KINDS } from "../model/kinds";
import type { NodeType } from "../model/schema/workflow";

interface AddProps {
  readonly types: readonly NodeType[];
  readonly onAdd: (type: NodeType) => void;
}

export function AddNodeMenu({ types, onAdd }: AddProps) {
  return (
    <Menu
      onAction={(value) => {
        const type = types.find((entry) => entry === value);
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
        {types.map((type) => (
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
