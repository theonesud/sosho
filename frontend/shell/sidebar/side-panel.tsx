import type { ShellPackage } from "../package";
import { IconTip } from "../ui/primitives";

interface SidePanelProps {
  readonly pkg: ShellPackage | null;
  readonly open: boolean;
  readonly pinned: boolean;
  readonly onPin: (pinned: boolean) => void;
}

export function SidePanel({ pkg, open, pinned, onPin }: SidePanelProps) {
  const label = pkg?.section.label ?? "Panel";
  return (
    <aside
      className="side-panel"
      aria-label={label}
      data-open={open ? "" : undefined}
      inert={!open}
    >
      <div className="side-panel-head">
        <span className="side-panel-title">{label}</span>
        <IconTip
          icon="pin"
          label={pinned ? "Unpin panel" : "Pin panel open"}
          side="right"
          pressed={pinned}
          onClick={() => onPin(!pinned)}
        />
      </div>
      {pkg?.tabs.map(({ id, Pane }) => (
        <div key={`${pkg.id}:${id}`} className="wp-pane">
          <Pane active={open} />
        </div>
      ))}
    </aside>
  );
}
