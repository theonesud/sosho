import type { ComponentType, ReactNode } from "react";
import type { SidebarTab } from "../package";
import { Sidebar } from "../sidebar/sidebar";
import { usePanelCollapsed } from "../sidebar/use-panel-collapsed";
import { Callout } from "../ui/callout";
import { useShell } from "./shell-context";

interface FrameProps {
  readonly tabs: readonly SidebarTab[];
  readonly Footer: ComponentType | null;
  readonly children: ReactNode;
}

function Notices() {
  const { note, tone, error } = useShell();
  if (note === null && error === null) return null;
  return (
    <div className="hud-notice">
      {note === null ? null : (
        <p className="hud-quiet" role="status" data-tone={tone}>
          {note}
        </p>
      )}
      {error === null ? null : (
        <Callout tone="danger" title="Request failed">
          {error}
        </Callout>
      )}
    </div>
  );
}

export function Frame({ tabs, Footer, children }: FrameProps) {
  const [collapsed, setCollapsed] = usePanelCollapsed();
  return (
    <div className="workspace" data-panel={collapsed ? "collapsed" : "open"}>
      <Sidebar tabs={tabs} collapsed={collapsed} onCollapsedChange={setCollapsed} Footer={Footer} />
      <main className="workspace-canvas">
        {children}
        <Notices />
      </main>
    </div>
  );
}
