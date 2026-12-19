import { Button } from "@ui-sdk/react/button";
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from "@ui-sdk/react/dialog";
import { Input } from "@ui-sdk/react/input";
import { useState, useSyncExternalStore } from "react";
import { isMacPlatform, keyParts } from "../lib/keys";
import { SwitchField } from "../ui/controls";
import { readProfileName, saveProfileName, subscribeProfile } from "./profile";
import { activePage, mergePages } from "./settings-model";
import { isMuted, setMuted } from "./sound";
import type { SettingsPage } from "./types";
import "../styles/settings.css";

export interface ShortcutRow {
  readonly action: string;
  readonly keys: readonly string[];
}

export function useProfileName(): string {
  return useSyncExternalStore(subscribeProfile, () => readProfileName());
}

function ProfileNameField() {
  const stored = useProfileName();
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null) saveProfileName(draft);
    setDraft(null);
  };
  return (
    <div className="st-row">
      <span className="st-label">Profile name</span>
      <Input
        className="st-input"
        aria-label="Profile name"
        value={draft ?? stored}
        maxLength={40}
        onChange={(change) => setDraft(change.currentTarget.value)}
        onBlur={commit}
        onKeyDown={({ key }) => {
          if (key === "Enter") commit();
          if (key === "Escape") setDraft(null);
        }}
      />
    </div>
  );
}

function SoundField() {
  const [muted, setMutedState] = useState(() => isMuted());
  return (
    <div className="st-row">
      <span className="st-label">Sound</span>
      <SwitchField
        label="Sound"
        checked={!muted}
        onChange={(on) => {
          setMuted(!on);
          setMutedState(!on);
        }}
      />
    </div>
  );
}

export function GeneralPage() {
  return (
    <div className="st-page">
      <ProfileNameField />
      <SoundField />
    </div>
  );
}

export function ShortcutsPage({ rows }: { readonly rows: readonly ShortcutRow[] }) {
  const mac = isMacPlatform();
  return (
    <ul className="st-page st-shortcuts">
      {rows.map((row) => (
        <li key={row.action} className="st-row">
          <span className="st-label">{row.action}</span>
          <span className="st-keys">
            {row.keys.map((keys, at) => (
              <span key={keys} className="st-combo">
                {at > 0 ? <span aria-hidden="true">,</span> : null}
                {keyParts(keys, mac).map((part) => (
                  <kbd key={part}>{part}</kbd>
                ))}
              </span>
            ))}
          </span>
        </li>
      ))}
    </ul>
  );
}

interface SettingsDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly current: string;
  readonly onPageChange: (page: string) => void;
  readonly pages?: readonly SettingsPage[];
  readonly shortcuts?: readonly ShortcutRow[];
}

const NoPage = () => null;

export function SettingsDialog({
  open,
  onOpenChange,
  current,
  onPageChange,
  pages = [],
  shortcuts,
}: SettingsDialogProps) {
  const all = mergePages(
    { id: "general", label: "General", Page: GeneralPage },
    pages,
    shortcuts ? { id: "shortcuts", label: "Shortcuts", Page: NoPage } : null,
  );
  const page = activePage(all, current);
  const Page = page?.Page;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogBackdrop />
      <DialogContent className="st-dialog">
        <DialogTitle>Settings</DialogTitle>
        <div className="st-body">
          <nav className="st-nav" aria-label="Settings pages">
            {all.map((item) => (
              <Button
                key={item.id}
                data-variant="ghost"
                aria-current={item.id === page?.id ? "page" : undefined}
                onClick={() => onPageChange(item.id)}
              >
                {item.label}
              </Button>
            ))}
          </nav>
          <section className="st-content" aria-label={page?.label}>
            {page?.id === "shortcuts" && shortcuts ? (
              <ShortcutsPage rows={shortcuts} />
            ) : Page ? (
              <Page />
            ) : null}
          </section>
        </div>
        <div className="dialog-actions">
          <DialogClose>Close</DialogClose>
        </div>
      </DialogContent>
    </Dialog>
  );
}
