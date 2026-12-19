import type { ComponentType, ReactNode } from "react";
import { useEscapeHandler } from "../layers/use-layers";
import type { SidebarTab } from "../package";
import { Sidebar } from "../sidebar/sidebar";
import { usePanelCollapsed } from "../sidebar/use-panel-collapsed";
import { ToastHost } from "../ui/toast-host";
import { useRoute } from "./router";

interface FrameProps {
  readonly tabs: readonly SidebarTab[];
  readonly Footer: ComponentType | null;
  readonly children: ReactNode;
}

export function Frame({ tabs, Footer, children }: FrameProps) {
  const [collapsed, setCollapsed] = usePanelCollapsed();
  const route = useRoute();
  useEscapeHandler();
  return (
    <div className="workspace" data-panel={collapsed ? "collapsed" : "open"}>
      <Sidebar
        tabs={tabs}
        route={route}
        collapsed={collapsed}
        onCollapsedChange={setCollapsed}
        Footer={Footer}
      />
      <main className="workspace-canvas">
        {children}
        <ToastHost />
      </main>
    </div>
  );
}
