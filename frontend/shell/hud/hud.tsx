import { Separator } from "@ui-sdk/react/separator";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { type ReactNode, useState } from "react";
import { Hint, Icon } from "../ui/primitives";
import { InlineRename } from "./inline-rename";

interface HudProps {
  readonly label: string;
  readonly name: string;
  readonly version: number | null;
  readonly dirty: boolean;
  readonly readOnlyName: boolean;
  readonly onRename: (name: string) => Promise<string | null>;
  readonly lead: ReactNode;
  readonly tools: ReactNode;
  readonly actions: ReactNode;
}

export function Hud(props: HudProps) {
  return (
    <div className="hud-wrap">
      <div className="hud" role="toolbar" aria-label={props.label}>
        <NameField
          label={props.label}
          name={props.name}
          disabled={props.readOnlyName}
          onRename={props.onRename}
        />
        {props.version === null ? null : (
          <Hint
            label="Opened version"
            render={
              <span
                className="hud-version"
                role="note"
                aria-label={`Opened version ${props.version}`}
              />
            }
          >
            v{props.version}
          </Hint>
        )}
        {props.dirty ? (
          <Hint
            label="Unsaved changes"
            render={<span className="hud-dirty" role="img" aria-label="Unsaved changes" />}
          />
        ) : null}
        <Separator orientation="vertical" />
        {props.lead}
        {props.tools}
        {props.actions}
      </div>
    </div>
  );
}

interface NameFieldProps {
  readonly label: string;
  readonly name: string;
  readonly disabled: boolean;
  readonly onRename: (name: string) => Promise<string | null>;
}

function NameField({ label, name, disabled, onRename }: NameFieldProps) {
  const [editing, setEditing] = useState(false);

  if (editing) {
    return (
      <InlineRename
        name={name}
        label={`${label} name`}
        variant="hud"
        onRename={onRename}
        onClose={() => setEditing(false)}
      />
    );
  }
  const open = () => setEditing(true);
  return (
    <div className="hud-name" data-disabled={disabled ? "" : undefined}>
      <Tooltip>
        <TooltipTrigger
          render={
            <button
              type="button"
              className="hud-name-view"
              aria-disabled={disabled}
              onClick={disabled ? undefined : open}
            />
          }
        >
          <span className="hud-name-text">{name}</span>
        </TooltipTrigger>
        <TooltipContent side="bottom">{name}</TooltipContent>
      </Tooltip>
      {disabled ? null : (
        <button type="button" className="hud-name-pencil" aria-label="Edit name" onClick={open}>
          <Icon name="pencil" size={14} />
        </button>
      )}
    </div>
  );
}
