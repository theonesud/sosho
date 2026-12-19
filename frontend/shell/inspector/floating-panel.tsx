import type { ReactNode } from "react";
import { IconTip } from "../ui/primitives";
import { useCardSlot } from "./card-context";

interface FloatingPanelProps {
  readonly label: string;
  readonly nodeType?: string;
  readonly badge?: ReactNode;
  readonly title: ReactNode;
  readonly actions?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function FloatingPanel({
  label,
  nodeType,
  badge,
  title,
  actions,
  onClose,
  children,
}: FloatingPanelProps) {
  const slot = useCardSlot();
  return (
    <aside className="panel float" aria-label={label} data-type={nodeType}>
      <header className="panel-head">
        <div className="panel-bar">
          <div className="panel-badge-slot">{badge}</div>
          <div className="panel-actions">
            {actions}
            {slot ? (
              <IconTip
                icon={slot.large ? "collapse" : "expand"}
                label={slot.large ? "Collapse card" : "Expand card"}
                onClick={slot.toggle}
              />
            ) : null}
            <IconTip icon="x" label="Close card" onClick={onClose} />
          </div>
        </div>
        <div className="panel-title-row">{title}</div>
      </header>
      <div className="panel-body">{children}</div>
    </aside>
  );
}
