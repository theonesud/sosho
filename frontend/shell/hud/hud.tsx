import { Separator } from "@ui-sdk/react/separator";
import { createContext, type ReactNode, useContext } from "react";
import { InlineName } from "../ui/inline-name";
import { Hint } from "../ui/primitives";

export const HudVersionContext = createContext<((version: number) => ReactNode) | null>(null);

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
  const versionMenu = useContext(HudVersionContext);
  return (
    <div className="hud-wrap">
      <div className="hud" role="toolbar" aria-label={props.label}>
        <InlineName
          value={props.name}
          label={`${props.label} name`}
          variant="hud"
          readOnly={props.readOnlyName}
          onCommit={props.onRename}
        />
        {props.version !== null && versionMenu !== null ? versionMenu(props.version) : null}
        {props.version === null || versionMenu !== null ? null : (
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
