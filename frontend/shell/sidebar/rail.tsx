import { BellButton } from "../notify/bell-button";
import type { ShellPackage } from "../package";
import type { ShortcutRow } from "../settings/settings-dialog";
import { openSettings } from "../settings/settings-state";
import type { SettingsPage } from "../settings/types";
import { SettingsButton, UserButton } from "../settings/user-menu";
import { IconTip } from "../ui/primitives";

interface RailProps {
  readonly packages: readonly ShellPackage[];
  readonly activeId: string | null;
  readonly panelOpen: boolean;
  readonly onSection: (id: string) => void;
  readonly onShow: () => void;
  readonly onLeave: () => void;
  readonly settingsPages: readonly SettingsPage[];
  readonly shortcuts: readonly ShortcutRow[];
}

export function Rail({
  packages,
  activeId,
  panelOpen,
  onSection,
  onShow,
  onLeave,
  settingsPages,
  shortcuts,
}: RailProps) {
  return (
    <nav className="rail" aria-label="Sections" onPointerEnter={onShow} onPointerLeave={onLeave}>
      <div className="rail-group">
        {packages.map(({ section, tabs }, at) => {
          const Badge = tabs[0]?.Rail;
          const active = section.id === activeId;
          return (
            <span key={section.id} className="rail-slot">
              <IconTip
                icon={section.icon}
                label={section.label}
                shortcut={`mod+${at + 1}`}
                side="right"
                pressed={active && panelOpen}
                className="rail-item"
                onClick={() => onSection(section.id)}
              />
              {Badge ? <Badge /> : null}
            </span>
          );
        })}
      </div>
      <div className="rail-group">
        <BellButton />
        <SettingsButton pages={settingsPages} shortcuts={shortcuts} />
        <UserButton onOpenSettings={() => openSettings("general")} />
      </div>
    </nav>
  );
}
