import type { ReactNode } from "react";
import { IconTip } from "../ui/primitives";

interface FloatingPanelProps {
  readonly label: string;
  readonly title: ReactNode;
  readonly actions?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function FloatingPanel({ label, title, actions, onClose, children }: FloatingPanelProps) {
  return (
    <aside className="panel float" aria-label={label}>
      <header className="panel-head">
        {title}
        <div className="panel-actions">
          {actions}
          <IconTip icon="x" label="Close panel" onClick={onClose} />
        </div>
      </header>
      <div className="panel-body">{children}</div>
    </aside>
  );
}
