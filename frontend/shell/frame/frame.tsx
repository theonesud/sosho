import type { ComponentType, ReactNode } from "react";
import { ToastHost } from "../lib/toast";
import type { SidebarTab } from "../package";
import { Sidebar } from "../sidebar/sidebar";
import { usePanelCollapsed } from "../sidebar/use-panel-collapsed";

interface FrameProps {
  readonly tabs: readonly SidebarTab[];
  readonly Footer: ComponentType | null;
  readonly children: ReactNode;
}

export function Frame({ tabs, Footer, children }: FrameProps) {
  const [collapsed, setCollapsed] = usePanelCollapsed();
  return (
    <div className="workspace" data-panel={collapsed ? "collapsed" : "open"}>
      <Sidebar tabs={tabs} collapsed={collapsed} onCollapsedChange={setCollapsed} Footer={Footer} />
      <main className="workspace-canvas">
        {children}
        <ToastHost />
      </main>
    </div>
  );
}
