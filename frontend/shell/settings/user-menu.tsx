import { Avatar, AvatarFallback } from "@ui-sdk/react/avatar";
import { Button } from "@ui-sdk/react/button";
import {
  Popover,
  PopoverContent,
  PopoverDescription,
  PopoverTitle,
  PopoverTrigger,
} from "@ui-sdk/react/popover";
import { Tooltip, TooltipContent, TooltipTrigger } from "@ui-sdk/react/tooltip";
import { initials } from "./profile";
import { SettingsDialog, type ShortcutRow, useProfileName } from "./settings-dialog";
import { openSettings, settings, useSettings } from "./settings-state";
import type { SettingsPage } from "./types";
import "../styles/settings.css";

export function UserButton({ onOpenSettings }: { readonly onOpenSettings?: () => void }) {
  const name = useProfileName();
  return (
    <Popover>
      <Tooltip>
        <PopoverTrigger
          render={
            <TooltipTrigger
              render={<Button data-variant="ghost" data-icon="" aria-label="User menu" />}
            />
          }
        >
          <Avatar className="st-avatar">
            <AvatarFallback>{initials(name)}</AvatarFallback>
          </Avatar>
        </PopoverTrigger>
        <TooltipContent side="right">{name}</TooltipContent>
      </Tooltip>
      <PopoverContent side="right" className="st-menu">
        <Avatar className="st-avatar" data-size="large">
          <AvatarFallback>{initials(name)}</AvatarFallback>
        </Avatar>
        <PopoverTitle>{name}</PopoverTitle>
        <PopoverDescription>Your profile stays on this machine.</PopoverDescription>
        {onOpenSettings ? (
          <Button data-variant="ghost" onClick={onOpenSettings}>
            Edit in Settings
          </Button>
        ) : null}
      </PopoverContent>
    </Popover>
  );
}

interface SettingsButtonProps {
  readonly pages?: readonly SettingsPage[];
  readonly shortcuts?: readonly ShortcutRow[];
}

export function SettingsButton({ pages, shortcuts }: SettingsButtonProps) {
  const { open, page } = useSettings();
  return (
    <>
      <Tooltip>
        <TooltipTrigger
          render={
            <Button
              data-variant="ghost"
              data-icon=""
              aria-label="Settings"
              onClick={() => openSettings()}
            />
          }
        >
          <svg
            width={16}
            height={16}
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth={1.75}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
          >
            <path d="M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4" />
          </svg>
        </TooltipTrigger>
        <TooltipContent side="right">Settings</TooltipContent>
      </Tooltip>
      <SettingsDialog
        open={open}
        onOpenChange={settings.setOpen}
        current={page}
        onPageChange={settings.setPage}
        {...(pages ? { pages } : {})}
        {...(shortcuts ? { shortcuts } : {})}
      />
    </>
  );
}
