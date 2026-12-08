import type { ReactNode } from "react";
import { FloatingPanel } from "../../../shell/inspector/floating-panel";
import { Icon } from "../../../shell/ui/primitives";
import { KINDS } from "../model/kinds";
import type { NodeType } from "../model/schema/workflow";

interface Props {
  readonly mode: "edit" | "run";
  readonly type: NodeType;
  readonly status?: ReactNode;
  readonly title: ReactNode;
  readonly actions?: ReactNode;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function PanelShell({ mode, type, status, title, actions, onClose, children }: Props) {
  return (
    <FloatingPanel
      label={mode === "edit" ? "Node settings" : "Node run"}
      nodeType={type}
      onClose={onClose}
      badge={
        <>
          <span className="panel-type-badge">
            <Icon name={KINDS[type].icon} size={14} />
            <span>{KINDS[type].label}</span>
          </span>
          {status}
        </>
      }
      title={title}
      actions={actions}
    >
      {children}
    </FloatingPanel>
  );
}
