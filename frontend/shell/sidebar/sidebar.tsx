import { Tabs, TabsIndicator, TabsList, TabsPanel, TabsTab } from "@ui-sdk/react/tabs";
import { type ComponentType, useEffect, useRef, useState } from "react";
import type { RouteBase, SidebarTab } from "../package";
import { Icon, IconTip } from "../ui/primitives";

interface SidebarProps {
  readonly tabs: readonly SidebarTab[];
  readonly route: RouteBase;
  readonly collapsed: boolean;
  readonly onCollapsedChange: (collapsed: boolean) => void;
  readonly Footer: ComponentType | null;
}

function labelOf(tabs: readonly SidebarTab[]): string {
  return tabs.map((tab, at) => (at === 0 ? tab.label : tab.label.toLowerCase())).join(" and ");
}

function Rail({
  tabs,
  onExpand,
}: {
  readonly tabs: readonly SidebarTab[];
  readonly onExpand: () => void;
}) {
  return (
    <div className="wp-rail">
      <IconTip icon="chevronRight" label="Expand panel" side="right" onClick={onExpand} />
      {tabs.map(({ id, Rail: Extra }) => (Extra ? <Extra key={id} /> : null))}
    </div>
  );
}

function SidebarTabs({
  tabs,
  route,
}: {
  readonly tabs: readonly SidebarTab[];
  readonly route: RouteBase;
}) {
  const [tab, setTab] = useState<string | null>(() => {
    const matched = tabs.find((item) => item.activeFor?.(route));
    return matched?.id ?? tabs[0]?.id ?? null;
  });
  const matchedId = tabs.find((item) => item.activeFor?.(route))?.id ?? null;
  const prevMatched = useRef<string | null>(matchedId);

  useEffect(() => {
    if (matchedId !== null) {
      setTab(matchedId);
    } else if (prevMatched.current !== null) {
      setTab(tabs[0]?.id ?? null);
    }
    prevMatched.current = matchedId;
  }, [matchedId, tabs]);

  return (
    <Tabs className="wp-tabs" value={tab} onValueChange={setTab}>
      <TabsList aria-label="Left panel">
        {tabs.map(({ id, label, Badge }) => (
          <TabsTab key={id} value={id}>
            {label}
            {Badge ? <Badge /> : null}
          </TabsTab>
        ))}
        <TabsIndicator />
      </TabsList>
      {tabs.map(({ id, Pane }) => (
        <TabsPanel key={id} value={id} className="wp-pane">
          <Pane active={tab === id} />
        </TabsPanel>
      ))}
    </Tabs>
  );
}

export function Sidebar({ tabs, route, collapsed, onCollapsedChange, Footer }: SidebarProps) {
  return (
    <aside
      className="workspace-panel"
      aria-label={labelOf(tabs)}
      data-collapsed={collapsed ? "" : undefined}
    >
      <Rail tabs={tabs} onExpand={() => onCollapsedChange(false)} />
      <div className="wp-full" inert={collapsed}>
        <div className="wp-top">
          <a className="brand" href="/">
            <span className="brand-mark" aria-hidden="true">
              <Icon name="workflow" size={13} />
            </span>
            Sosho
          </a>
          <IconTip
            icon="chevronLeft"
            label="Collapse panel"
            side="right"
            onClick={() => onCollapsedChange(true)}
          />
        </div>
        <SidebarTabs tabs={tabs} route={route} />
        {Footer ? <Footer /> : null}
      </div>
    </aside>
  );
}
