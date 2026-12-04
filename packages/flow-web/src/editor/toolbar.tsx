import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import type { ReactNode } from "react";
import type { NodeType } from "../api/schema";
import type { SaveStatus } from "../state/editor-state";
import { NODE_TYPE_LABELS } from "../state/workflow-ops";
import { Icon, IconTip } from "../ui/icons";

const ORDER: readonly NodeType[] = ["start", "end", "agent", "function", "human", "workflow"];

interface Props {
  readonly name: string;
  readonly dirty: boolean;
  readonly status: SaveStatus;
  readonly onBack: () => void;
  readonly onAdd: (type: NodeType) => void;
  readonly onSave: () => void;
  readonly children?: ReactNode;
}

export function Toolbar({ name, dirty, status, onBack, onAdd, onSave, children }: Props) {
  const saving = status.kind === "saving";
  return (
    <header className="toolbar float">
      <IconTip icon="back" label="All workflows" onClick={onBack} />
      <h1 className="toolbar-name">{name}</h1>
      <span className="toolbar-sep" />
      <Menu
        onAction={(value) => {
          const type = ORDER.find((entry) => entry === value);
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
          {ORDER.map((type) => (
            <MenuItem key={type} value={type}>
              {NODE_TYPE_LABELS[type]}
            </MenuItem>
          ))}
        </MenuContent>
      </Menu>
      <span
        className="reveal"
        data-show={dirty || saving ? "" : undefined}
        inert={!(dirty || saving)}
      >
        <span className="reveal-inner">
          <Button data-variant="primary" disabled={saving} onClick={onSave}>
            <Icon name="save" />
            <span>{saving ? "Saving" : "Save"}</span>
          </Button>
        </span>
      </span>
      {children}
    </header>
  );
}
