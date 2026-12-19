import { Button } from "@ui-sdk/react/button";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@ui-sdk/react/menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { Icon, IconTip } from "../../../shell/ui/primitives";
import type { RunAvailability } from "../parts/run-state";
import type { PanelStatus } from "../parts/status-badge";
import { RunButton, runButtonView } from "../view/run-button";
import { RunControl, type RunControlProps } from "../view/start-dialog";

export interface RunActionsProps {
  readonly status: PanelStatus | null;
  readonly actions: RunAvailability;
  readonly busy: boolean;
  readonly notify: "ask" | "on" | "blocked";
  readonly runAgain: RunControlProps;
  readonly onCancel: () => void;
  readonly onResume: () => void;
  readonly onEdit: () => void;
  readonly onResults: () => void;
  readonly onNotify: () => void;
}

export function RunActions(props: RunActionsProps) {
  const { status, actions, busy } = props;
  const view = runButtonView({
    runMode: true,
    status,
    busy,
    resume: actions.resume,
    needsSave: false,
    blocked: null,
    starting: false,
  });
  const click =
    view.kind === "cancel"
      ? props.onCancel
      : view.kind === "resume"
        ? props.onResume
        : props.onEdit;
  return (
    <>
      <IconTip icon="list" label="Results" onClick={props.onResults} />
      {props.notify === "ask" ? (
        <IconTip icon="bell" label="Notify me when a run waits or ends" onClick={props.onNotify} />
      ) : null}
      <RunControl
        {...props.runAgain}
        trigger={({ click: again, blocked }) => (
          <Menu onAction={() => again()}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <MenuTrigger
                    render={<Button data-variant="ghost" data-icon="" aria-label="More actions" />}
                  />
                }
              >
                <Icon name="more" />
              </TooltipTrigger>
              <TooltipContent side="bottom">More actions</TooltipContent>
            </Tooltip>
            <MenuContent>
              <MenuItem value="again" disabled={blocked !== null} title={blocked ?? undefined}>
                Run again
              </MenuItem>
            </MenuContent>
          </Menu>
        )}
      />
      <RunButton view={view} starting={false} onClick={click} />
    </>
  );
}
